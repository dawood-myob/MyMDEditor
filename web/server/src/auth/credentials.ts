import type { AppContext } from '../context.js';
import { errors } from '../lib/errors.js';
import { USER_SELECT, type UserRow } from '../lib/models.js';
import { verifyDummy, verifyPassword } from './password.js';

/**
 * Verifies company + username + password with throttling and lockout, and returns the user row.
 * An empty company means the platform administrator. Always fails with the same error for any bad input.
 */
export async function authenticate(ctx: AppContext, ip: string, companyInput: string | null | undefined, username: string, password: string): Promise<UserRow> {
  const { db, config, throttle } = ctx;
  const company = (companyInput ?? '').trim().toLowerCase();
  const usernameKey = username.normalize('NFC').toLowerCase();

  const retry = throttle.hitIp(ip);
  if (retry) throw errors.rateLimited(retry);
  const locked = throttle.lockedSeconds(ip, company, usernameKey);
  if (locked) throw errors.accountLocked(locked);

  const row = company
    ? db.get<UserRow>(`${USER_SELECT} WHERE c.slug = ? AND u.username_key = ?`, company, usernameKey)
    : db.get<UserRow>(`${USER_SELECT} WHERE u.company_id IS NULL AND u.username_key = ?`, usernameKey);
  if (!row) {
    await verifyDummy(password, config.scryptN);
    throttle.fail(ip, company, usernameKey);
    throw errors.invalidCredentials();
  }
  if (row.locked_until && Date.parse(row.locked_until) > Date.now()) {
    throw errors.accountLocked(Math.ceil((Date.parse(row.locked_until) - Date.now()) / 1000));
  }
  if (!(await verifyPassword(password, row.password_hash))) {
    throttle.fail(ip, company, usernameKey);
    const fails = row.failed_logins + 1;
    if (fails >= config.lockoutMaxFailures) {
      db.run('UPDATE users SET failed_logins = 0, locked_until = ? WHERE id = ?', new Date(Date.now() + config.lockoutMinutes * 60_000).toISOString(), row.id);
    } else {
      db.run('UPDATE users SET failed_logins = ? WHERE id = ?', fails, row.id);
    }
    throw errors.invalidCredentials();
  }
  if (row.disabled || row.company_disabled) {
    throttle.fail(ip, company, usernameKey);
    throw errors.invalidCredentials();
  }
  throttle.success(ip, company, usernameKey);
  db.run('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?', row.id);
  return row;
}
