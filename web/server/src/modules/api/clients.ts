import crypto from 'node:crypto';
import type { Db } from '../../db/connection.js';
import type { Config } from '../../config.js';
import { errors } from '../../lib/errors.js';
import { newId, nowIso } from '../../lib/ids.js';
import { normaliseScopes, parseStoredScopes, isScope, type Scope } from './scopes.js';

export class OAuthError extends Error {
  constructor(
    readonly status: number,
    readonly oauth: 'invalid_request' | 'invalid_client' | 'invalid_grant' | 'unsupported_grant_type' | 'invalid_scope',
    readonly description: string,
  ) {
    super(description);
  }
}

export interface ApiClient {
  id: string;
  clientId: string;
  name: string;
  description: string;
  scopes: Scope[];
  disabled: boolean;
  expiresAt: string | null;
  expired: boolean;
  secretHint: string;
  createdByName: string | null;
  createdAt: string;
  secretRotatedAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  activeTokens: number;
}

export interface ApiAuth {
  tokenId: string;
  clientPk: string;
  clientId: string;
  clientName: string;
  companyId: string;
  companySlug: string;
  companyName: string;
  scopes: ReadonlySet<Scope>;
  expiresAt: string;
  absoluteExpiresAt: string;
}

export interface IssuedToken {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  scope: string;
  absoluteExpiresAt: string;
}

export interface AuditEntry {
  id: number;
  clientName: string;
  channel: string;
  action: string;
  target: string | null;
  status: number;
  ip: string | null;
  createdAt: string;
}

interface ClientRow {
  id: string;
  client_id: string;
  company_id: string;
  name: string;
  description: string;
  secret_hash: string;
  secret_hint: string;
  scopes: string;
  disabled: number;
  expires_at: string | null;
  created_by_name: string | null;
  created_at: string;
  secret_rotated_at: string | null;
  last_used_at: string | null;
  last_used_ip: string | null;
  active_tokens?: number;
}

const sha256 = (v: string): string => crypto.createHash('sha256').update(v).digest('hex');
const DUMMY_HASH = sha256('cortexa-dummy-secret');
const MAX_TOKENS_PER_CLIENT = 200;
const TOUCH_MS = 5_000;
const CLIENT_TOUCH_MS = 60_000;

export const TOKEN_PREFIX = 'cxa_at_';
export const CLIENT_ID_PREFIX = 'cxa_c_';
const SECRET_PREFIX = 'cxa_s_';

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

export class ApiClientService {
  constructor(
    private db: Db,
    private config: Config,
  ) {}

  get idleSeconds(): number {
    return Math.floor(this.config.api.tokenIdleMinutes * 60);
  }

  private toClient(r: ClientRow): ApiClient {
    return {
      id: r.id,
      clientId: r.client_id,
      name: r.name,
      description: r.description,
      scopes: parseStoredScopes(r.scopes),
      disabled: !!r.disabled,
      expiresAt: r.expires_at,
      expired: !!r.expires_at && Date.parse(r.expires_at) <= Date.now(),
      secretHint: r.secret_hint,
      createdByName: r.created_by_name,
      createdAt: r.created_at,
      secretRotatedAt: r.secret_rotated_at,
      lastUsedAt: r.last_used_at,
      lastUsedIp: r.last_used_ip,
      activeTokens: r.active_tokens ?? 0,
    };
  }

  private requireRow(companyId: string, id: string): ClientRow {
    const r = this.db.get<ClientRow>('SELECT * FROM api_clients WHERE id = ? AND company_id = ?', id, companyId);
    if (!r) throw errors.notFound('API client not found');
    return r;
  }

  private newSecret(): { secret: string; hash: string; hint: string } {
    const secret = SECRET_PREFIX + crypto.randomBytes(32).toString('base64url');
    return { secret, hash: sha256(secret), hint: secret.slice(-4) };
  }

  private validateName(raw: unknown): string {
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (name.length < 1 || name.length > 80) throw errors.validation('Name must be 1-80 characters', { field: 'name' });
    return name;
  }

  private validateDescription(raw: unknown): string {
    if (raw === undefined || raw === null) return '';
    if (typeof raw !== 'string' || raw.length > 300) throw errors.validation('Description must be at most 300 characters', { field: 'description' });
    return raw.trim();
  }

  private expiryFromDays(days: unknown): string | null {
    if (days === undefined || days === null) return null;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 730) {
      throw errors.validation('Expiry must be between 1 and 730 days', { field: 'expiresInDays' });
    }
    return new Date(Date.now() + days * 86_400_000).toISOString();
  }

  list(companyId: string): ApiClient[] {
    const now = nowIso();
    return this.db
      .all<ClientRow>(
        `SELECT c.*, (SELECT COUNT(*) FROM api_tokens t WHERE t.client_pk = c.id AND t.expires_at > ? AND t.absolute_expires_at > ?) AS active_tokens
           FROM api_clients c WHERE c.company_id = ? ORDER BY c.created_at DESC`,
        now,
        now,
        companyId,
      )
      .map((r) => this.toClient(r));
  }

  get(companyId: string, id: string): ApiClient {
    return this.toClient(this.requireRow(companyId, id));
  }

  create(
    companyId: string,
    createdByName: string,
    input: { name: unknown; description?: unknown; scopes: unknown; expiresInDays?: unknown },
  ): { client: ApiClient; clientSecret: string } {
    const name = this.validateName(input.name);
    const description = this.validateDescription(input.description);
    const scopes = normaliseScopes(input.scopes);
    const expiresAt = this.expiryFromDays(input.expiresInDays);
    const count = this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM api_clients WHERE company_id = ?', companyId)!.n;
    if (count >= this.config.api.maxClientsPerCompany) throw errors.tooLarge('API client quota exceeded', { quota: 'api_clients' });
    const s = this.newSecret();
    const id = newId();
    const clientId = CLIENT_ID_PREFIX + crypto.randomBytes(10).toString('hex');
    this.db.run(
      `INSERT INTO api_clients (id, client_id, company_id, name, description, secret_hash, secret_hint, scopes, expires_at, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      clientId,
      companyId,
      name,
      description,
      s.hash,
      s.hint,
      JSON.stringify(scopes),
      expiresAt,
      createdByName,
      nowIso(),
    );
    return { client: this.get(companyId, id), clientSecret: s.secret };
  }

  update(
    companyId: string,
    id: string,
    patch: { name?: unknown; description?: unknown; scopes?: unknown; disabled?: boolean; expiresInDays?: unknown },
  ): ApiClient {
    const cur = this.requireRow(companyId, id);
    const name = patch.name !== undefined ? this.validateName(patch.name) : cur.name;
    const description = patch.description !== undefined ? this.validateDescription(patch.description) : cur.description;
    const scopes = patch.scopes !== undefined ? JSON.stringify(normaliseScopes(patch.scopes)) : cur.scopes;
    const disabled = patch.disabled !== undefined ? (patch.disabled ? 1 : 0) : cur.disabled;
    const expiresAt = patch.expiresInDays !== undefined ? this.expiryFromDays(patch.expiresInDays) : cur.expires_at;
    this.db.tx(() => {
      this.db.run('UPDATE api_clients SET name = ?, description = ?, scopes = ?, disabled = ?, expires_at = ? WHERE id = ?', name, description, scopes, disabled, expiresAt, id);
      if (disabled && !cur.disabled) this.db.run('DELETE FROM api_tokens WHERE client_pk = ?', id);
    });
    return this.get(companyId, id);
  }

  /** Issues a new secret; the old one and every token issued with it stop working immediately. */
  rotate(companyId: string, id: string): { client: ApiClient; clientSecret: string } {
    this.requireRow(companyId, id);
    const s = this.newSecret();
    this.db.tx(() => {
      this.db.run('UPDATE api_clients SET secret_hash = ?, secret_hint = ?, secret_rotated_at = ? WHERE id = ?', s.hash, s.hint, nowIso(), id);
      this.db.run('DELETE FROM api_tokens WHERE client_pk = ?', id);
    });
    return { client: this.get(companyId, id), clientSecret: s.secret };
  }

  revokeTokens(companyId: string, id: string): number {
    this.requireRow(companyId, id);
    return this.db.run('DELETE FROM api_tokens WHERE client_pk = ?', id).changes;
  }

  remove(companyId: string, id: string): void {
    this.requireRow(companyId, id);
    this.db.run('DELETE FROM api_clients WHERE id = ?', id);
  }

  /** OAuth2 client_credentials: verifies the secret and mints an opaque token that expires after the idle window. */
  issueToken(input: { clientId: string | undefined; clientSecret: string | undefined; scope?: string | undefined }, ip: string | undefined): IssuedToken {
    const cid = (input.clientId ?? '').trim();
    const secret = input.clientSecret ?? '';
    if (!cid || !secret) throw new OAuthError(400, 'invalid_request', 'client_id and client_secret are required');
    const row = this.db.get<ClientRow & { company_disabled: number }>(
      `SELECT c.*, co.disabled AS company_disabled FROM api_clients c JOIN companies co ON co.id = c.company_id WHERE c.client_id = ?`,
      cid.slice(0, 80),
    );
    const ok = safeEqualHex(sha256(secret.slice(0, 300)), row ? row.secret_hash : DUMMY_HASH) && !!row;
    if (!ok || !row) throw new OAuthError(401, 'invalid_client', 'Client authentication failed');
    if (row.disabled || row.company_disabled || (row.expires_at && Date.parse(row.expires_at) <= Date.now())) {
      throw new OAuthError(401, 'invalid_client', 'This client is disabled or has expired');
    }
    const clientScopes = parseStoredScopes(row.scopes);
    let granted = clientScopes;
    if (input.scope !== undefined && input.scope.trim() !== '') {
      const asked = input.scope.trim().split(/[\s,]+/).filter(Boolean);
      if (asked.some((s) => !isScope(s) || !clientScopes.includes(s))) throw new OAuthError(400, 'invalid_scope', 'Requested scope is not allowed for this client');
      granted = clientScopes.filter((s) => asked.includes(s));
    }
    const now = Date.now();
    const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url');
    const absolute = new Date(now + this.config.api.tokenMaxHours * 3_600_000).toISOString();
    const expires = new Date(Math.min(now + this.idleSeconds * 1000, Date.parse(absolute))).toISOString();
    const ts = new Date(now).toISOString();
    this.db.tx(() => {
      this.db.run('INSERT INTO api_tokens (id, client_pk, scopes, created_at, last_used_at, expires_at, absolute_expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)', sha256(token), row.id, JSON.stringify(granted), ts, ts, expires, absolute);
      this.db.run('UPDATE api_clients SET last_used_at = ?, last_used_ip = ? WHERE id = ?', ts, ip ?? null, row.id);
      this.db.run(
        `DELETE FROM api_tokens WHERE client_pk = ? AND id NOT IN (SELECT id FROM api_tokens WHERE client_pk = ? ORDER BY created_at DESC LIMIT ?)`,
        row.id,
        row.id,
        MAX_TOKENS_PER_CLIENT,
      );
    });
    this.audit({ companyId: row.company_id, clientPk: row.id, clientName: row.name, channel: 'token', action: 'issue_token', target: null, status: 200, ip });
    return { accessToken: token, tokenType: 'Bearer', expiresIn: Math.floor((Date.parse(expires) - now) / 1000), scope: granted.join(' '), absoluteExpiresAt: absolute };
  }

  /** Looks up a bearer token and slides its idle expiry (never past the absolute cap). */
  resolve(token: string | undefined, ip?: string): { status: 'ok'; auth: ApiAuth } | { status: 'invalid' | 'expired' | 'disabled' } {
    if (!token || !token.startsWith(TOKEN_PREFIX) || token.length < 20 || token.length > 200) return { status: 'invalid' };
    const id = sha256(token);
    const r = this.db.get<{
      scopes: string;
      last_used_at: string;
      expires_at: string;
      absolute_expires_at: string;
      client_pk: string;
      client_id: string;
      client_name: string;
      company_id: string;
      client_scopes: string;
      client_disabled: number;
      client_expires_at: string | null;
      client_last_used_at: string | null;
      slug: string;
      company_name: string;
      company_disabled: number;
    }>(
      `SELECT t.scopes, t.last_used_at, t.expires_at, t.absolute_expires_at,
              c.id AS client_pk, c.client_id, c.name AS client_name, c.company_id, c.scopes AS client_scopes,
              c.disabled AS client_disabled, c.expires_at AS client_expires_at, c.last_used_at AS client_last_used_at,
              co.slug, co.name AS company_name, co.disabled AS company_disabled
         FROM api_tokens t JOIN api_clients c ON c.id = t.client_pk JOIN companies co ON co.id = c.company_id
        WHERE t.id = ?`,
      id,
    );
    if (!r) return { status: 'invalid' };
    const now = Date.now();
    if (Date.parse(r.expires_at) <= now || Date.parse(r.absolute_expires_at) <= now) {
      this.db.run('DELETE FROM api_tokens WHERE id = ?', id);
      return { status: 'expired' };
    }
    if (r.client_disabled || r.company_disabled || (r.client_expires_at && Date.parse(r.client_expires_at) <= now)) return { status: 'disabled' };
    let expiresAt = r.expires_at;
    if (now - Date.parse(r.last_used_at) > TOUCH_MS) {
      expiresAt = new Date(Math.min(now + this.idleSeconds * 1000, Date.parse(r.absolute_expires_at))).toISOString();
      this.db.run('UPDATE api_tokens SET last_used_at = ?, expires_at = ? WHERE id = ?', new Date(now).toISOString(), expiresAt, id);
    }
    if (!r.client_last_used_at || now - Date.parse(r.client_last_used_at) > CLIENT_TOUCH_MS) {
      this.db.run('UPDATE api_clients SET last_used_at = ?, last_used_ip = ? WHERE id = ?', new Date(now).toISOString(), ip ?? null, r.client_pk);
    }
    const clientScopes = new Set(parseStoredScopes(r.client_scopes));
    const scopes = new Set(parseStoredScopes(r.scopes).filter((s) => clientScopes.has(s)));
    return {
      status: 'ok',
      auth: {
        tokenId: id,
        clientPk: r.client_pk,
        clientId: r.client_id,
        clientName: r.client_name,
        companyId: r.company_id,
        companySlug: r.slug,
        companyName: r.company_name,
        scopes,
        expiresAt,
        absoluteExpiresAt: r.absolute_expires_at,
      },
    };
  }

  revokeToken(tokenId: string): void {
    this.db.run('DELETE FROM api_tokens WHERE id = ?', tokenId);
  }

  audit(e: { companyId: string; clientPk: string | null; clientName: string; channel: 'rest' | 'mcp' | 'token'; action: string; target: string | null; status: number; ip: string | undefined }): void {
    this.db.run(
      'INSERT INTO api_audit (company_id, client_pk, client_name, channel, action, target, status, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      e.companyId,
      e.clientPk,
      e.clientName,
      e.channel,
      e.action.slice(0, 120),
      e.target ? e.target.slice(0, 200) : null,
      e.status,
      e.ip ?? null,
      nowIso(),
    );
  }

  listAudit(companyId: string, opts: { clientId?: string; limit: number }): AuditEntry[] {
    const rows = opts.clientId
      ? this.db.all<Record<string, unknown>>('SELECT * FROM api_audit WHERE company_id = ? AND client_pk = ? ORDER BY id DESC LIMIT ?', companyId, opts.clientId, opts.limit)
      : this.db.all<Record<string, unknown>>('SELECT * FROM api_audit WHERE company_id = ? ORDER BY id DESC LIMIT ?', companyId, opts.limit);
    return rows.map((r) => ({
      id: Number(r.id),
      clientName: String(r.client_name),
      channel: String(r.channel),
      action: String(r.action),
      target: (r.target as string | null) ?? null,
      status: Number(r.status),
      ip: (r.ip as string | null) ?? null,
      createdAt: String(r.created_at),
    }));
  }

  purge(): void {
    const now = nowIso();
    this.db.run('DELETE FROM api_tokens WHERE expires_at <= ? OR absolute_expires_at <= ?', now, now);
    const cutoff = new Date(Date.now() - this.config.api.auditRetentionDays * 86_400_000).toISOString();
    this.db.run('DELETE FROM api_audit WHERE created_at < ?', cutoff);
  }
}

/** Fixed-window per-client request limiter (in memory; a single Docker host runs one process). */
export class ClientRateLimiter {
  private windows = new Map<string, { start: number; count: number }>();
  constructor(
    private limit: number,
    private windowMs = 60_000,
  ) {}

  hit(key: string): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const now = Date.now();
    let w = this.windows.get(key);
    if (!w || now - w.start >= this.windowMs) {
      w = { start: now, count: 0 };
      this.windows.set(key, w);
      if (this.windows.size > 5000) for (const [k, v] of this.windows) if (now - v.start >= this.windowMs) this.windows.delete(k);
    }
    w.count++;
    const retryAfterSec = Math.max(1, Math.ceil((w.start + this.windowMs - now) / 1000));
    return { allowed: w.count <= this.limit, remaining: Math.max(0, this.limit - w.count), retryAfterSec };
  }
}
