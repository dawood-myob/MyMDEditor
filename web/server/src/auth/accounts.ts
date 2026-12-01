import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import type { Db } from '../db/connection.js';
import { errors } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { parse, zId } from '../lib/schema.js';
import { USER_SELECT, toUser, type UserRow } from '../lib/models.js';
import { authenticate } from './credentials.js';
import { requireAuth, requirePermission, setSessionCookie } from './guard.js';

/**
 * Linked accounts let one person who has a separate account in several companies move between them
 * without signing in again. Each account keeps its own password, role and company; a session is still
 * bound to exactly one account, so tenant isolation is unchanged. A link is only ever created by someone
 * who proves they own both accounts.
 */

export interface LinkedAccount {
  userId: string;
  companyId: string;
  companySlug: string;
  companyName: string;
  username: string;
  displayName: string;
  role: UserRow['role'];
  current: boolean;
  available: boolean;
}

const linkSchema = z.object({
  company: z.string().trim().min(1).max(100),
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(500),
});
const switchSchema = z.object({ userId: zId });
const idParam = z.object({ userId: zId });

function groupRows(db: Db, userId: string): UserRow[] {
  const me = db.get<{ link_group: string | null }>('SELECT link_group FROM users WHERE id = ?', userId);
  if (!me?.link_group) return [];
  return db.all<UserRow>(`${USER_SELECT} WHERE u.link_group = ? ORDER BY c.name COLLATE NOCASE`, me.link_group);
}

const isAvailable = (r: UserRow): boolean => !r.disabled && !r.company_disabled && !r.must_change_password;

export function listAccounts(db: Db, userId: string): LinkedAccount[] {
  const rows = groupRows(db, userId);
  const list = rows.length > 1 ? rows : db.all<UserRow>(`${USER_SELECT} WHERE u.id = ?`, userId);
  return list
    .filter((r) => r.company_id)
    .map((r) => ({
      userId: r.id,
      companyId: r.company_id!,
      companySlug: r.company_slug!,
      companyName: r.company_name!,
      username: r.username,
      displayName: r.display_name,
      role: r.role,
      current: r.id === userId,
      available: r.id === userId || isAvailable(r),
    }));
}

/** Removes one account from its group; a group left with a single account is dissolved. */
export function unlinkUser(db: Db, userId: string): void {
  const row = db.get<{ link_group: string | null }>('SELECT link_group FROM users WHERE id = ?', userId);
  if (!row?.link_group) return;
  db.run('UPDATE users SET link_group = NULL WHERE id = ?', userId);
  const left = db.all<{ id: string }>('SELECT id FROM users WHERE link_group = ?', row.link_group);
  if (left.length <= 1) db.run('UPDATE users SET link_group = NULL WHERE link_group = ?', row.link_group);
}

/** Puts the given accounts, and everything already linked to them, into one group. One account per company. */
export function linkUsers(db: Db, userIds: string[]): void {
  db.tx(() => {
    const groups = new Set<string>();
    for (const id of userIds) {
      const row = db.get<{ link_group: string | null; company_id: string | null }>('SELECT link_group, company_id FROM users WHERE id = ?', id);
      if (!row) throw errors.notFound('User not found');
      if (!row.company_id) throw errors.forbidden('Platform administrators cannot be linked');
      if (row.link_group) groups.add(row.link_group);
    }
    const members = new Map<string, string>();
    const addMember = (id: string, companyId: string): void => void members.set(id, companyId);
    for (const id of userIds) {
      addMember(id, db.get<{ company_id: string }>('SELECT company_id FROM users WHERE id = ?', id)!.company_id);
    }
    for (const g of groups) {
      for (const m of db.all<{ id: string; company_id: string }>('SELECT id, company_id FROM users WHERE link_group = ?', g)) {
        addMember(m.id, m.company_id);
      }
    }
    const companies = new Set<string>();
    for (const companyId of members.values()) {
      if (companies.has(companyId)) throw errors.conflict('A person can only have one linked account per company');
      companies.add(companyId);
    }
    const group = [...groups][0] ?? newId();
    for (const id of members.keys()) db.run('UPDATE users SET link_group = ? WHERE id = ?', group, id);
  });
}

const platformLinkSchema = z.object({ userIds: z.array(zId).min(2).max(20) });

export function platformAccountRoutes(ctx: AppContext) {
  return async (app: FastifyInstance): Promise<void> => {
    const { db } = ctx;

    app.get('/api/platform/accounts', async (req) => {
      requirePermission(req, 'platform.manage');
      const rows = db.all<UserRow>(`${USER_SELECT} WHERE u.company_id IS NOT NULL ORDER BY c.name COLLATE NOCASE, u.username COLLATE NOCASE`);
      return {
        users: rows.map((r) => ({
          userId: r.id,
          companyId: r.company_id!,
          companySlug: r.company_slug!,
          companyName: r.company_name!,
          username: r.username,
          displayName: r.display_name,
          role: r.role,
          disabled: !!r.disabled,
          linkGroup: r.link_group,
        })),
      };
    });

    app.post('/api/platform/accounts/link', async (req) => {
      requirePermission(req, 'platform.manage');
      const { userIds } = parse(platformLinkSchema, req.body);
      linkUsers(db, [...new Set(userIds)]);
      return { ok: true };
    });

    app.delete('/api/platform/accounts/:userId', async (req, reply) => {
      requirePermission(req, 'platform.manage');
      const { userId } = parse(idParam, req.params);
      db.tx(() => unlinkUser(db, userId));
      return reply.code(204).send();
    });
  };
}

export function accountRoutes(ctx: AppContext) {
  return async (app: FastifyInstance): Promise<void> => {
    const { db, sessions } = ctx;

    app.get('/api/auth/accounts', async (req) => {
      const auth = requireAuth(req);
      return { accounts: listAccounts(db, auth.user.id) };
    });

    app.post('/api/auth/accounts/link', async (req) => {
      const auth = requireAuth(req);
      if (!auth.user.companyId) throw errors.forbidden('Platform administrators have no company accounts to link');
      const body = parse(linkSchema, req.body);
      const target = await authenticate(ctx, req.ip, body.company, body.username, body.password);
      if (target.id === auth.user.id) throw errors.conflict('That is the account you are already signed in with');
      if (!target.company_id) throw errors.forbidden('Platform administrators cannot be linked');
      if (target.must_change_password) throw errors.conflict('Sign in to that account once and set a new password before linking it');

      db.tx(() => {
        const mine = db.get<{ link_group: string | null }>('SELECT link_group FROM users WHERE id = ?', auth.user.id)!.link_group;
        const theirs = target.link_group;
        const group = mine ?? theirs ?? newId();
        const members = db.all<{ id: string; company_id: string }>(
          'SELECT id, company_id FROM users WHERE id IN (?, ?) OR (link_group IS NOT NULL AND link_group IN (?, ?))',
          auth.user.id,
          target.id,
          mine ?? '',
          theirs ?? '',
        );
        const companies = new Set<string>();
        for (const m of members) {
          if (companies.has(m.company_id)) throw errors.conflict('You already have a linked account in that company');
          companies.add(m.company_id);
        }
        for (const m of members) db.run('UPDATE users SET link_group = ? WHERE id = ?', group, m.id);
      });
      return { accounts: listAccounts(db, auth.user.id) };
    });

    app.post('/api/auth/accounts/switch', async (req, reply) => {
      const auth = requireAuth(req);
      const { userId } = parse(switchSchema, req.body);
      if (userId === auth.user.id) return { user: auth.user };
      const mine = db.get<{ link_group: string | null }>('SELECT link_group FROM users WHERE id = ?', auth.user.id);
      const row = mine?.link_group ? db.get<UserRow>(`${USER_SELECT} WHERE u.id = ? AND u.link_group = ?`, userId, mine.link_group) : undefined;
      if (!row) throw errors.notFound('Linked account not found');
      if (!isAvailable(row)) throw errors.conflict('That account is not available. It may be disabled or needs a new password.');
      const token = sessions.create(row.id, req.ip, req.headers['user-agent']);
      sessions.revoke(auth.sessionId);
      ctx.disconnect.session(auth.sessionId);
      setSessionCookie(ctx, reply, token);
      return { user: toUser(row) };
    });

    app.delete('/api/auth/accounts/:userId', async (req, reply) => {
      const auth = requireAuth(req);
      const { userId } = parse(idParam, req.params);
      const mine = db.get<{ link_group: string | null }>('SELECT link_group FROM users WHERE id = ?', auth.user.id);
      const inGroup = mine?.link_group ? db.get('SELECT 1 AS x FROM users WHERE id = ? AND link_group = ?', userId, mine.link_group) : undefined;
      if (!inGroup) throw errors.notFound('Linked account not found');
      db.tx(() => unlinkUser(db, userId));
      return reply.code(204).send();
    });
  };
}
