import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, PASSWORD, makeEnv, makeTenant, superadmin, type Env, type Tenant } from './helpers.js';

describe('linked accounts (one person, several companies)', () => {
  let env: Env;
  let sa: Client;
  let A: Tenant;
  let B: Tenant;
  let C: Tenant;

  beforeAll(async () => {
    env = await makeEnv();
    sa = await superadmin(env);
    A = await makeTenant(env, sa, 'lka');
    B = await makeTenant(env, sa, 'lkb');
    C = await makeTenant(env, sa, 'lkc');
  });
  afterAll(() => env.close());

  const link = (c: Client, company: string, username = 'editor', password = PASSWORD) => c.post('/api/auth/accounts/link', { company, username, password });

  it('lists only the current account before anything is linked', async () => {
    const r = await A.editor.get('/api/auth/accounts');
    expect(r.status).toBe(200);
    expect(r.json.accounts).toHaveLength(1);
    expect(r.json.accounts[0]).toMatchObject({ companySlug: 'lka', current: true });
    expect((await new Client(env).get('/api/auth/accounts')).status).toBe(401);
  });

  it('requires valid credentials for the other account', async () => {
    const wrong = await link(A.editor, 'lkb', 'editor', 'Wrong-Pass-12345');
    expect(wrong.status).toBe(401);
    expect((await link(A.editor, 'lkb', 'nobody')).status).toBe(401);
    expect((await link(A.editor, 'nocompany')).status).toBe(401);
    expect((await A.editor.get('/api/auth/accounts')).json.accounts).toHaveLength(1);
  });

  it('rejects linking to yourself, to the same company, or from a platform admin', async () => {
    expect((await link(A.editor, 'lka', 'editor')).status).toBe(409);
    expect((await link(A.editor, 'lka', 'viewer')).status).toBe(409);
    expect((await link(sa, 'lkb')).status).toBe(403);
  });

  it('links two accounts and shows both from either side', async () => {
    const r = await link(A.editor, 'lkb');
    expect(r.status).toBe(200);
    expect(r.json.accounts.map((a: any) => a.companySlug).sort()).toEqual(['lka', 'lkb']);
    expect(r.json.accounts.find((a: any) => a.current).companySlug).toBe('lka');
    expect(r.text).not.toContain('password');

    const other = new Client(env);
    expect((await other.login('lkb', 'editor')).status).toBe(200);
    const list = (await other.get('/api/auth/accounts')).json.accounts;
    expect(list.map((a: any) => a.companySlug).sort()).toEqual(['lka', 'lkb']);
    expect(list.find((a: any) => a.current).companySlug).toBe('lkb');
  });

  it('switches company without a password and keeps tenants isolated', async () => {
    const docA = await A.editor.post('/api/documents', { name: 'OnlyInA.md', content: 'a', folderId: null });
    expect(docA.status).toBe(201);
    const idA = docA.json.document?.id ?? docA.json.id;

    const list = (await A.editor.get('/api/auth/accounts')).json.accounts;
    const target = list.find((a: any) => a.companySlug === 'lkb');
    const oldCookie = A.editor.cookie;
    const sw = await A.editor.post('/api/auth/accounts/switch', { userId: target.userId });
    expect(sw.status).toBe(200);
    expect(sw.json.user.companySlug).toBe('lkb');
    expect(A.editor.cookie).not.toBe(oldCookie);

    expect((await A.editor.get('/api/auth/me')).json.user.companySlug).toBe('lkb');
    expect((await A.editor.get(`/api/documents/${idA}`)).status).toBe(404);

    const stale = new Client(env);
    stale.cookie = oldCookie;
    expect((await stale.get('/api/auth/me')).status).toBe(401);

    const back = (await A.editor.get('/api/auth/accounts')).json.accounts.find((a: any) => a.companySlug === 'lka');
    expect((await A.editor.post('/api/auth/accounts/switch', { userId: back.userId })).json.user.companySlug).toBe('lka');
    expect((await A.editor.get(`/api/documents/${idA}`)).status).toBe(200);
  });

  it('refuses to switch to accounts that are not linked', async () => {
    const c = new Client(env);
    await c.login('lkc', 'viewer');
    const others = (await B.viewer.get('/api/auth/me')).json.user.id;
    expect((await A.viewer.post('/api/auth/accounts/switch', { userId: others })).status).toBe(404);
    expect((await A.viewer.post('/api/auth/accounts/switch', { userId: 'not-an-id' })).status).toBe(400);
  });

  it('links a third company into the same group and refuses duplicates', async () => {
    expect((await link(A.editor, 'lkc')).json.accounts).toHaveLength(3);
    const viaC = new Client(env);
    await viaC.login('lkc', 'editor');
    expect((await viaC.get('/api/auth/accounts')).json.accounts).toHaveLength(3);
    expect((await link(A.editor, 'lkc', 'viewer')).status).toBe(409);
  });

  it('does not link an account that still needs its first password change', async () => {
    const created = await sa.post(`/api/companies/${A.id}/users`, { username: 'fresh', password: PASSWORD, role: 'editor' });
    expect(created.status).toBe(201);
    const r = await link(B.viewer, 'lka', 'fresh');
    expect(r.status).toBe(409);
  });

  it('requires the CSRF header', async () => {
    const r = await A.editor.request('POST', '/api/auth/accounts/switch', { userId: 'x' }, { csrf: false });
    expect(r.status).toBe(403);
  });

  it('unlinks an account', async () => {
    const list = (await A.editor.get('/api/auth/accounts')).json.accounts;
    const c = list.find((a: any) => a.companySlug === 'lkc');
    expect((await A.editor.del(`/api/auth/accounts/${c.userId}`)).status).toBe(204);
    expect((await A.editor.get('/api/auth/accounts')).json.accounts.map((a: any) => a.companySlug).sort()).toEqual(['lka', 'lkb']);
    expect((await A.editor.post('/api/auth/accounts/switch', { userId: c.userId })).status).toBe(404);
    expect((await A.editor.del(`/api/auth/accounts/${c.userId}`)).status).toBe(404);
  });

  it('cuts an account off when its company admin resets the password', async () => {
    const list = (await A.editor.get('/api/auth/accounts')).json.accounts;
    const b = list.find((a: any) => a.companySlug === 'lkb');
    expect((await B.admin.patch(`/api/companies/${B.id}/users/${b.userId}`, { password: 'Reset-Pass-12345' })).status).toBe(200);
    const after = (await A.editor.get('/api/auth/accounts')).json.accounts;
    expect(after).toHaveLength(1);
    expect((await A.editor.post('/api/auth/accounts/switch', { userId: b.userId })).status).toBe(404);
  });

  it('cuts an account off when it is disabled or deleted', async () => {
    const x = await link(A.viewer, 'lkb', 'viewer');
    expect(x.status).toBe(200);
    const bViewer = x.json.accounts.find((a: any) => a.companySlug === 'lkb');
    expect((await B.admin.patch(`/api/companies/${B.id}/users/${bViewer.userId}`, { disabled: true })).status).toBe(200);
    expect((await A.viewer.get('/api/auth/accounts')).json.accounts).toHaveLength(1);

    const y = await link(A.viewer, 'lkc', 'viewer');
    expect(y.status).toBe(200);
    const cViewer = y.json.accounts.find((a: any) => a.companySlug === 'lkc');
    expect((await C.admin.del(`/api/companies/${C.id}/users/${cViewer.userId}`)).status).toBe(204);
    expect((await A.viewer.get('/api/auth/accounts')).json.accounts).toHaveLength(1);
  });

  describe('platform administrator linking (no passwords)', () => {
    let D: Tenant;
    let E: Tenant;
    const find = (users: any[], slug: string, username: string) => users.find((u) => u.companySlug === slug && u.username === username);

    beforeAll(async () => {
      D = await makeTenant(env, sa, 'lkd');
      E = await makeTenant(env, sa, 'lke');
    });

    it('is only available to platform administrators', async () => {
      expect((await D.editor.get('/api/platform/accounts')).status).toBe(403);
      expect((await D.editor.post('/api/platform/accounts/link', { userIds: ['a', 'b'] })).status).toBe(403);
      expect((await new Client(env).get('/api/platform/accounts')).status).toBe(401);
    });

    it('lists company users without secrets', async () => {
      const r = await sa.get('/api/platform/accounts');
      expect(r.status).toBe(200);
      expect(find(r.json.users, 'lkd', 'editor')).toMatchObject({ companyName: expect.any(String), role: 'editor', linkGroup: null });
      expect(r.text).not.toMatch(/password|hash/i);
    });

    it('links accounts across companies and the person can switch', async () => {
      const users = (await sa.get('/api/platform/accounts')).json.users;
      const d = find(users, 'lkd', 'editor');
      const e = find(users, 'lke', 'editor');
      expect((await sa.post('/api/platform/accounts/link', { userIds: [d.userId, e.userId] })).status).toBe(200);
      const list = (await D.editor.get('/api/auth/accounts')).json.accounts;
      expect(list.map((a: any) => a.companySlug).sort()).toEqual(['lkd', 'lke']);
      const sw = await D.editor.post('/api/auth/accounts/switch', { userId: e.userId });
      expect(sw.status).toBe(200);
      expect(sw.json.user.companySlug).toBe('lke');
    });

    it('rejects two accounts in one company, a single account and unknown users', async () => {
      const users = (await sa.get('/api/platform/accounts')).json.users;
      const a = find(users, 'lkd', 'viewer');
      const b = find(users, 'lkd', 'editor');
      expect((await sa.post('/api/platform/accounts/link', { userIds: [a.userId, b.userId] })).status).toBe(409);
      expect((await sa.post('/api/platform/accounts/link', { userIds: [a.userId] })).status).toBe(400);
      expect((await sa.post('/api/platform/accounts/link', { userIds: [a.userId, '00000000-0000-0000-0000-000000000000'] })).status).toBeGreaterThanOrEqual(400);
    });

    it('unlinks an account', async () => {
      const users = (await sa.get('/api/platform/accounts')).json.users;
      const e = find(users, 'lke', 'editor');
      expect((await sa.del(`/api/platform/accounts/${e.userId}`)).status).toBe(204);
      expect((await D.editor.get('/api/auth/accounts')).json.accounts).toHaveLength(1);
    });
  });
});
