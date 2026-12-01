import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { errors } from '../lib/errors.js';
import { parse } from '../lib/schema.js';
import { validatePassword } from '../lib/names.js';
import { USER_SELECT, toUser, type UserRow } from '../lib/models.js';
import { hashPassword, verifyPassword } from './password.js';
import { authenticate } from './credentials.js';
import { clearSessionCookie, requireAuth, setSessionCookie } from './guard.js';

const loginSchema = z.object({
  company: z.string().max(100).optional().nullable(),
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(500),
});

const changeSchema = z.object({
  currentPassword: z.string().min(1).max(500),
  newPassword: z.string(),
});

export function authRoutes(ctx: AppContext) {
  return async (app: FastifyInstance): Promise<void> => {
    const { db, config, throttle, sessions } = ctx;

    app.post('/api/auth/login', async (req, reply) => {
      const body = parse(loginSchema, req.body);
      const row = await authenticate(ctx, req.ip, body.company, body.username, body.password);
      const token = sessions.create(row.id, req.ip, req.headers['user-agent']);
      setSessionCookie(ctx, reply, token);
      return { user: toUser(row) };
    });

    app.post('/api/auth/logout', async (req, reply) => {
      if (req.auth) {
        sessions.revoke(req.auth.sessionId);
        ctx.disconnect.session(req.auth.sessionId);
      }
      clearSessionCookie(ctx, reply);
      return reply.code(204).send();
    });

    app.get('/api/auth/me', async (req) => {
      const auth = requireAuth(req, { allowPasswordChange: true });
      return { user: auth.user };
    });

    app.post('/api/auth/change-password', async (req, reply) => {
      const auth = requireAuth(req, { allowPasswordChange: true });
      const body = parse(changeSchema, req.body);
      const newPassword = validatePassword(body.newPassword, 'newPassword');
      const lockKey = auth.user.id;
      const lockedFor = throttle.lockedSeconds(req.ip, 'change-password', lockKey);
      if (lockedFor) throw errors.accountLocked(lockedFor);
      const row = db.get<UserRow>(`${USER_SELECT} WHERE u.id = ?`, auth.user.id)!;
      if (!(await verifyPassword(body.currentPassword, row.password_hash))) {
        throttle.fail(req.ip, 'change-password', lockKey);
        throw errors.validation('Current password is incorrect', { field: 'currentPassword' });
      }
      if (body.currentPassword === newPassword) throw errors.validation('New password must differ from the current one', { field: 'newPassword' });
      throttle.success(req.ip, 'change-password', lockKey);
      const hash = await hashPassword(newPassword, config.scryptN);
      db.tx(() => {
        db.run('UPDATE users SET password_hash = ?, must_change_password = 0, failed_logins = 0, locked_until = NULL WHERE id = ?', hash, auth.user.id);
        sessions.revokeUser(auth.user.id, auth.sessionId);
      });
      ctx.disconnect.user(auth.user.id, auth.sessionId);
      return reply.code(204).send();
    });
  };
}
