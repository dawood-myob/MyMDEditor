import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeEnv, makeTenant, superadmin, type Client, type Env, type Res, type Tenant } from './helpers.js';

let env: Env;
let sa: Client;
let acme: Tenant;
let globex: Tenant;

beforeAll(async () => {
  env = await makeEnv({ API_RATE_LIMIT_PER_MIN: '1000', LOGIN_MAX_PER_MIN: '1000', RATE_LIMIT_PER_MIN: '100000' });
  sa = await superadmin(env);
  acme = await makeTenant(env, sa, 'acme');
  globex = await makeTenant(env, sa, 'globex');
});
afterAll(async () => {
  await env.close();
});

const READ = ['docs:read'];
const WRITE = ['docs:read', 'docs:write'];
const FULL = ['docs:read', 'docs:write', 'docs:delete'];

async function newClient(t: Tenant, scopes: string[] = FULL, name = 'Test client') {
  const r = await t.admin.post('/api/api-clients', { name, scopes });
  expect(r.status).toBe(201);
  return { pk: r.json.client.id as string, clientId: r.json.client.clientId as string, secret: r.json.clientSecret as string };
}

async function rawToken(c: { clientId: string; secret: string }, extra: Record<string, string> = {}): Promise<Res> {
  const res = await env.app.inject({
    method: 'POST',
    url: '/api/v1/oauth/token',
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify({ grant_type: 'client_credentials', client_id: c.clientId, client_secret: c.secret, ...extra }),
  });
  return { status: res.statusCode, json: safeJson(res.body), text: res.body, body: res.rawPayload, headers: res.headers };
}

function safeJson(s: string): any {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

async function tokenFor(t: Tenant, scopes: string[] = FULL): Promise<string> {
  const c = await newClient(t, scopes);
  const r = await rawToken(c);
  expect(r.status).toBe(200);
  return r.json.access_token as string;
}

async function api(token: string | null, method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res> {
  const h: Record<string, string> = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  let payload: string | undefined;
  if (body !== undefined) {
    payload = JSON.stringify(body);
    h['content-type'] = 'application/json';
  }
  const res = await env.app.inject({ method: method as 'GET', url, headers: h, payload });
  return { status: res.statusCode, json: safeJson(res.body), text: res.body, body: res.rawPayload, headers: res.headers };
}

const day = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const tokenRow = (clientPk: string) => env.ctx.db.get<{ id: string; expires_at: string; last_used_at: string }>('SELECT id, expires_at, last_used_at FROM api_tokens WHERE client_pk = ?', clientPk)!;

describe('API client administration', () => {
  it('lets company admins create a client and shows the secret exactly once', async () => {
    const r = await acme.admin.post('/api/api-clients', { name: 'CI bot', description: 'pipeline', scopes: WRITE });
    expect(r.status).toBe(201);
    expect(r.json.clientSecret).toMatch(/^cxa_s_/);
    expect(r.json.client.clientId).toMatch(/^cxa_c_/);
    expect(r.json.client.scopes).toEqual(['docs:read', 'docs:write']);
    expect(JSON.stringify(r.json.client)).not.toContain(r.json.clientSecret);
    const list = await acme.admin.get('/api/api-clients');
    expect(list.status).toBe(200);
    expect(list.text).not.toContain(r.json.clientSecret);
    const c = list.json.clients.find((x: any) => x.id === r.json.client.id);
    expect(c.secretHint).toBe(r.json.clientSecret.slice(-4));
    expect(list.json.settings.tokenIdleMinutes).toBe(30);
    const stored = env.ctx.db.get<{ secret_hash: string }>('SELECT secret_hash FROM api_clients WHERE id = ?', r.json.client.id)!;
    expect(stored.secret_hash).not.toBe(r.json.clientSecret);
  });

  it('write and delete scopes imply read', async () => {
    const r = await acme.admin.post('/api/api-clients', { name: 'Deleter', scopes: ['docs:delete'] });
    expect(r.json.client.scopes).toEqual(['docs:read', 'docs:write', 'docs:delete'].filter((s) => r.json.client.scopes.includes(s)));
    expect(r.json.client.scopes).toContain('docs:read');
  });

  it('rejects editors, viewers and anonymous callers', async () => {
    expect((await acme.editor.get('/api/api-clients')).status).toBe(403);
    expect((await acme.viewer.post('/api/api-clients', { name: 'x', scopes: READ })).status).toBe(403);
    const anon = await env.app.inject({ method: 'GET', url: '/api/api-clients' });
    expect(anon.statusCode).toBe(401);
  });

  it('validates input', async () => {
    expect((await acme.admin.post('/api/api-clients', { name: '', scopes: READ })).status).toBe(400);
    expect((await acme.admin.post('/api/api-clients', { name: 'ok', scopes: [] })).status).toBe(400);
    expect((await acme.admin.post('/api/api-clients', { name: 'ok', scopes: ['admin:all'] })).status).toBe(400);
  });

  it('keeps clients private to their company', async () => {
    const c = await newClient(acme, READ, 'Acme only');
    const other = await globex.admin.get('/api/api-clients');
    expect(other.json.clients.some((x: any) => x.id === c.pk)).toBe(false);
    expect((await globex.admin.patch(`/api/api-clients/${c.pk}`, { disabled: true })).status).toBe(404);
    expect((await globex.admin.post(`/api/api-clients/${c.pk}/rotate`)).status).toBe(404);
    expect((await globex.admin.del(`/api/api-clients/${c.pk}`)).status).toBe(404);
  });

  it('rotating invalidates the old secret and its tokens', async () => {
    const c = await newClient(acme, READ);
    const t = (await rawToken(c)).json.access_token;
    const rot = await acme.admin.post(`/api/api-clients/${c.pk}/rotate`);
    expect(rot.status).toBe(200);
    expect((await rawToken(c)).status).toBe(401);
    expect((await api(t, 'GET', '/api/v1/me')).status).toBe(401);
    const fresh = await rawToken({ clientId: c.clientId, secret: rot.json.clientSecret });
    expect(fresh.status).toBe(200);
  });

  it('revoking tokens, disabling and deleting a client all cut access', async () => {
    const c = await newClient(acme, READ);
    const t1 = (await rawToken(c)).json.access_token;
    const rev = await acme.admin.post(`/api/api-clients/${c.pk}/revoke-tokens`);
    expect(rev.json.revoked).toBe(1);
    expect((await api(t1, 'GET', '/api/v1/me')).status).toBe(401);

    const t2 = (await rawToken(c)).json.access_token;
    await acme.admin.patch(`/api/api-clients/${c.pk}`, { disabled: true });
    expect((await api(t2, 'GET', '/api/v1/me')).status).toBe(401);
    expect((await rawToken(c)).status).toBe(401);
    await acme.admin.patch(`/api/api-clients/${c.pk}`, { disabled: false });
    const t3 = (await rawToken(c)).json.access_token;
    expect((await api(t3, 'GET', '/api/v1/me')).status).toBe(200);

    expect((await acme.admin.del(`/api/api-clients/${c.pk}`)).status).toBe(204);
    expect((await api(t3, 'GET', '/api/v1/me')).status).toBe(401);
    expect(env.ctx.db.get('SELECT 1 FROM api_tokens WHERE client_pk = ?', c.pk)).toBeUndefined();
  });

  it('stops tokens when a client expires or its company is disabled', async () => {
    const c = await newClient(acme, READ);
    const t = (await rawToken(c)).json.access_token;
    env.ctx.db.run('UPDATE api_clients SET expires_at = ? WHERE id = ?', iso(Date.now() - 1000), c.pk);
    expect((await api(t, 'GET', '/api/v1/me')).status).toBe(401);
    expect((await rawToken(c)).status).toBe(401);
    env.ctx.db.run('UPDATE api_clients SET expires_at = NULL WHERE id = ?', c.pk);
    const t2 = (await rawToken(c)).json.access_token;
    env.ctx.db.run('UPDATE companies SET disabled = 1 WHERE id = ?', acme.id);
    expect((await api(t2, 'GET', '/api/v1/me')).status).toBe(401);
    expect((await rawToken(c)).status).toBe(401);
    env.ctx.db.run('UPDATE companies SET disabled = 0 WHERE id = ?', acme.id);
    expect((await api(t2, 'GET', '/api/v1/me')).status).toBe(200);
  });
});

describe('OAuth token endpoint', () => {
  it('issues a 30 minute bearer token for JSON, form and Basic credentials', async () => {
    const c = await newClient(acme, WRITE);
    const j = await rawToken(c);
    expect(j.status).toBe(200);
    expect(j.json.token_type).toBe('Bearer');
    expect(j.json.access_token).toMatch(/^cxa_at_/);
    expect(j.json.expires_in).toBeGreaterThan(29 * 60);
    expect(j.json.expires_in).toBeLessThanOrEqual(30 * 60);
    expect(j.json.scope).toBe('docs:read docs:write');
    expect(j.headers['cache-control']).toContain('no-store');

    const form = await env.app.inject({
      method: 'POST',
      url: '/api/v1/oauth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ grant_type: 'client_credentials', client_id: c.clientId, client_secret: c.secret }).toString(),
    });
    expect(form.statusCode).toBe(200);

    const basic = await env.app.inject({
      method: 'POST',
      url: '/api/v1/oauth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${Buffer.from(`${c.clientId}:${c.secret}`).toString('base64')}` },
      payload: 'grant_type=client_credentials',
    });
    expect(basic.statusCode).toBe(200);
  });

  it('never stores the token in clear text', async () => {
    const c = await newClient(acme, READ);
    const t = (await rawToken(c)).json.access_token as string;
    const rows = env.ctx.db.all<{ id: string }>('SELECT id FROM api_tokens WHERE client_pk = ?', c.pk);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).not.toBe(t);
    expect(rows[0]!.id).toMatch(/^[0-9a-f]{64}$/);
  });

  it('answers with OAuth style errors', async () => {
    const c = await newClient(acme, READ);
    const bad = await rawToken({ clientId: c.clientId, secret: 'cxa_s_wrong' });
    expect(bad.status).toBe(401);
    expect(bad.json.error).toBe('invalid_client');
    expect((await rawToken({ clientId: 'cxa_c_unknown', secret: c.secret })).status).toBe(401);
    expect((await rawToken(c, { grant_type: 'password' })).json.error).toBe('unsupported_grant_type');
    expect((await rawToken(c, { client_secret: '' })).json.error).toBe('invalid_request');
    const noBody = await api(null, 'POST', '/api/v1/oauth/token', {});
    expect(noBody.status).toBe(400);
  });

  it('can narrow the scope but never widen it', async () => {
    const c = await newClient(acme, FULL);
    const narrow = await rawToken(c, { scope: 'docs:read' });
    expect(narrow.json.scope).toBe('docs:read');
    const ro = await newClient(acme, READ);
    const wide = await rawToken(ro, { scope: 'docs:write' });
    expect(wide.status).toBe(400);
    expect(wide.json.error).toBe('invalid_scope');
    expect((await rawToken(ro, { scope: 'bogus' })).json.error).toBe('invalid_scope');
  });

  it('expires a token after 30 idle minutes but slides while in use', async () => {
    const c = await newClient(acme, READ);
    const t = (await rawToken(c)).json.access_token as string;
    expect((await api(t, 'GET', '/api/v1/me')).status).toBe(200);

    // 20 minutes of silence: still valid, and using it pushes expiry out again
    env.ctx.db.run('UPDATE api_tokens SET last_used_at = ?, expires_at = ? WHERE client_pk = ?', iso(Date.now() - 20 * 60_000), iso(Date.now() + 10 * 60_000), c.pk);
    const me = await api(t, 'GET', '/api/v1/me');
    expect(me.status).toBe(200);
    const slid = Date.parse(tokenRow(c.pk).expires_at) - Date.now();
    expect(slid).toBeGreaterThan(29 * 60_000);
    expect(slid).toBeLessThanOrEqual(30 * 60_000);

    // idle past the limit
    env.ctx.db.run('UPDATE api_tokens SET expires_at = ? WHERE client_pk = ?', iso(Date.now() - 1000), c.pk);
    const gone = await api(t, 'GET', '/api/v1/me');
    expect(gone.status).toBe(401);
    expect(gone.json.error.code).toBe('invalid_token');
    expect(String(gone.headers['www-authenticate'])).toContain('invalid_token');
  });

  it('never slides past the absolute cap', async () => {
    const c = await newClient(acme, READ);
    const t = (await rawToken(c)).json.access_token as string;
    const cap = Date.now() + 5 * 60_000;
    env.ctx.db.run('UPDATE api_tokens SET last_used_at = ?, absolute_expires_at = ? WHERE client_pk = ?', iso(Date.now() - 60_000), iso(cap), c.pk);
    expect((await api(t, 'GET', '/api/v1/me')).status).toBe(200);
    expect(Date.parse(tokenRow(c.pk).expires_at)).toBeLessThanOrEqual(cap);
    env.ctx.db.run('UPDATE api_tokens SET absolute_expires_at = ? WHERE client_pk = ?', iso(Date.now() - 1000), c.pk);
    expect((await api(t, 'GET', '/api/v1/me')).status).toBe(401);
  });

  it('supports revoking a token', async () => {
    const c = await newClient(acme, READ);
    const t = (await rawToken(c)).json.access_token as string;
    expect((await api(t, 'POST', '/api/v1/oauth/revoke')).status).toBe(204);
    expect((await api(t, 'GET', '/api/v1/me')).status).toBe(401);
  });
});

describe('REST v1 authentication', () => {
  it('requires a bearer token and challenges otherwise', async () => {
    const r = await api(null, 'GET', '/api/v1/tree');
    expect(r.status).toBe(401);
    expect(String(r.headers['www-authenticate'])).toMatch(/^Bearer/);
    expect((await api('cxa_at_notarealtoken0000000000', 'GET', '/api/v1/tree')).status).toBe(401);
    expect((await api(null, 'GET', '/api/v1/does-not-exist')).status).toBe(401);
  });

  it('does not accept browser sessions, and bearer tokens do not work on session routes', async () => {
    const viaCookie = await env.app.inject({ method: 'GET', url: '/api/v1/tree', headers: { cookie: acme.admin.cookie } });
    expect(viaCookie.statusCode).toBe(401);
    const t = await tokenFor(acme, FULL);
    expect((await api(t, 'GET', '/api/tree')).status).toBe(401);
    expect((await api(t, 'GET', '/api/api-clients')).status).toBe(401);
  });

  it('serves a public OpenAPI document', async () => {
    const r = await api(null, 'GET', '/api/v1/openapi.json');
    expect(r.status).toBe(200);
    expect(r.json.openapi).toMatch(/^3\./);
    expect(Object.keys(r.json.paths)).toEqual(expect.arrayContaining(['/api/v1/oauth/token', '/api/v1/documents', '/api/v1/documents/{id}/content']));
  });

  it('describes the caller', async () => {
    const t = await tokenFor(acme, READ);
    const r = await api(t, 'GET', '/api/v1/me');
    expect(r.json.company.slug).toBe('acme');
    expect(r.json.scopes).toEqual(['docs:read']);
    expect(r.json.token.idleMinutes).toBe(30);
  });

  it('returns 404 JSON for unknown v1 routes', async () => {
    const t = await tokenFor(acme, READ);
    const r = await api(t, 'GET', '/api/v1/nope');
    expect(r.status).toBe(404);
    expect(r.json.error.code).toBe('not_found');
  });
});

describe('REST v1 documents', () => {
  it('creates, reads, lists and finds documents by path', async () => {
    const t = await tokenFor(acme, FULL);
    const created = await api(t, 'POST', '/api/v1/documents', { path: 'Handbook/Onboarding', content: '# Onboarding\nWelcome aboard\n' });
    expect(created.status).toBe(201);
    const doc = created.json.document;
    expect(doc.path).toBe('Handbook/Onboarding.md');
    expect(doc.etag).toMatch(/^[0-9a-f]{32}$/);
    expect(created.headers.etag).toBe(`"${doc.etag}"`);

    const byId = await api(t, 'GET', `/api/v1/documents/${doc.id}`);
    expect(byId.json.document.content).toBe('# Onboarding\nWelcome aboard\n');
    const byPath = await api(t, 'GET', '/api/v1/documents/by-path?path=handbook/onboarding');
    expect(byPath.json.document.id).toBe(doc.id);
    expect((await api(t, 'GET', '/api/v1/documents/by-path?path=Handbook/Missing')).status).toBe(404);

    const list = await api(t, 'GET', '/api/v1/documents?limit=5');
    expect(list.json.documents.some((d: any) => d.id === doc.id)).toBe(true);
    expect(list.json.total).toBeGreaterThanOrEqual(1);
    const tree = await api(t, 'GET', '/api/v1/tree');
    expect(tree.json.folders.some((f: any) => f.name === 'Handbook')).toBe(true);
  });

  it('rejects duplicates and invalid creation requests', async () => {
    const t = await tokenFor(acme, FULL);
    expect((await api(t, 'POST', '/api/v1/documents', { path: 'Dup/One', content: 'a' })).status).toBe(201);
    expect((await api(t, 'POST', '/api/v1/documents', { path: 'Dup/One', content: 'b' })).status).toBe(409);
    expect((await api(t, 'POST', '/api/v1/documents', { content: 'no name' })).status).toBe(400);
    expect((await api(t, 'POST', '/api/v1/documents', { path: '../../etc/passwd', content: 'x' })).status).toBeGreaterThanOrEqual(400);
  });

  it('requires If-Match for full rewrites and detects conflicts', async () => {
    const t = await tokenFor(acme, FULL);
    const d = (await api(t, 'POST', '/api/v1/documents', { path: 'Etag/Doc', content: 'v1' })).json.document;
    const noHeader = await api(t, 'PUT', `/api/v1/documents/${d.id}/content`, { content: 'v2' });
    expect(noHeader.status).toBe(428);

    const stale = await api(t, 'PUT', `/api/v1/documents/${d.id}/content`, { content: 'v2' }, { 'if-match': '"00000000000000000000000000000000"' });
    expect(stale.status).toBe(412);
    expect(stale.json.error.details.currentEtag).toBe(d.etag);

    const ok = await api(t, 'PUT', `/api/v1/documents/${d.id}/content`, { content: 'v2' }, { 'if-match': `"${d.etag}"` });
    expect(ok.status).toBe(200);
    expect(ok.json.document.content).toBe('v2');
    expect(ok.json.document.etag).not.toBe(d.etag);

    const again = await api(t, 'PUT', `/api/v1/documents/${d.id}/content`, { content: 'v3' }, { 'if-match': `"${d.etag}"` });
    expect(again.status).toBe(412);
    const force = await api(t, 'PUT', `/api/v1/documents/${d.id}/content`, { content: 'v3' }, { 'if-match': '*' });
    expect(force.status).toBe(200);

    const versions = await api(t, 'GET', `/api/v1/documents/${d.id}/versions`);
    expect(versions.json.versions.length).toBeGreaterThanOrEqual(2);
  });

  it('appends without needing an ETag and targets sections', async () => {
    const t = await tokenFor(acme, FULL);
    const d = (await api(t, 'POST', '/api/v1/documents', { path: 'Notes/Log', content: '# Log\n\n## Today\nstarted\n\n## Later\nnothing\n' })).json.document;
    const a = await api(t, 'POST', `/api/v1/documents/${d.id}/append`, { content: '- item one' });
    expect(a.json.document.content.endsWith('- item one\n')).toBe(true);
    const s = await api(t, 'POST', `/api/v1/documents/${d.id}/append`, { content: 'more today', heading: 'Today' });
    const text = s.json.document.content as string;
    expect(text.indexOf('more today')).toBeGreaterThan(text.indexOf('## Today'));
    expect(text.indexOf('more today')).toBeLessThan(text.indexOf('## Later'));
    expect((await api(t, 'POST', `/api/v1/documents/${d.id}/append`, { content: 'x', heading: 'Missing' })).status).toBe(404);
  });

  it('exposes the outline and reads and replaces single sections', async () => {
    const t = await tokenFor(acme, FULL);
    const d = (await api(t, 'POST', '/api/v1/documents', { path: 'Notes/Sections', content: '# Top\n\n## One\n1\n\n## Two\n2\n' })).json.document;
    const o = await api(t, 'GET', `/api/v1/documents/${d.id}/outline`);
    expect(o.json.outline.map((i: any) => i.title)).toEqual(['Top', 'One', 'Two']);
    const s = await api(t, 'GET', `/api/v1/documents/${d.id}/section?heading=One`);
    expect(s.json.section.text).toBe('## One\n1');
    const put = await api(t, 'PUT', `/api/v1/documents/${d.id}/section`, { heading: 'One', content: 'replaced' });
    expect(put.status).toBe(200);
    expect(put.json.document.content).toContain('## One\n\nreplaced\n');
    expect(put.json.document.content).toContain('## Two\n2');
    const stale = await api(t, 'PUT', `/api/v1/documents/${d.id}/section`, { heading: 'Two', content: 'x' }, { 'if-match': '"deadbeef"' });
    expect(stale.status).toBe(412);
  });

  it('renames, moves and deletes', async () => {
    const t = await tokenFor(acme, FULL);
    const f = await api(t, 'POST', '/api/v1/folders', { path: 'Archive/2026' });
    expect(f.status).toBe(201);
    const d = (await api(t, 'POST', '/api/v1/documents', { path: 'Move/Me', content: 'x' })).json.document;
    const moved = await api(t, 'PATCH', `/api/v1/documents/${d.id}`, { name: 'Moved', folderId: f.json.folder.id });
    expect(moved.status).toBe(200);
    expect(moved.json.document.path).toBe('Archive/2026/Moved.md');
    expect((await api(t, 'DELETE', `/api/v1/documents/${d.id}`)).status).toBe(204);
    expect((await api(t, 'GET', `/api/v1/documents/${d.id}`)).status).toBe(404);
    expect((await api(t, 'DELETE', `/api/v1/folders/${f.json.folder.id}`)).status).toBe(204);
  });

  it('searches', async () => {
    const t = await tokenFor(acme, FULL);
    await api(t, 'POST', '/api/v1/documents', { path: 'Search/Doc', content: 'The quokka is a small marsupial' });
    const r = await api(t, 'GET', '/api/v1/search?q=quokka');
    expect(r.status).toBe(200);
    expect(r.json.results.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(r.json.results)).toContain('quokka');
  });

  it('keeps and restores versions', async () => {
    const t = await tokenFor(acme, FULL);
    const d = (await api(t, 'POST', '/api/v1/documents', { path: 'Ver/Doc', content: 'original' })).json.document;
    const snap = await api(t, 'POST', `/api/v1/documents/${d.id}/versions`, { label: 'baseline' });
    expect(snap.status).toBe(201);
    await api(t, 'PUT', `/api/v1/documents/${d.id}/content`, { content: 'changed' }, { 'if-match': '*' });
    const one = await api(t, 'GET', `/api/v1/documents/${d.id}/versions/${snap.json.version.id}`);
    expect(one.json.version.content).toBe('original');
    const restored = await api(t, 'POST', `/api/v1/documents/${d.id}/versions/${snap.json.version.id}/restore`);
    expect(restored.json.document.content).toBe('original');
  });
});

describe('REST v1 scopes and tenant isolation', () => {
  it('enforces scopes', async () => {
    const full = await tokenFor(acme, FULL);
    const d = (await api(full, 'POST', '/api/v1/documents', { path: 'Scope/Doc', content: 'x' })).json.document;

    const ro = await tokenFor(acme, READ);
    expect((await api(ro, 'GET', `/api/v1/documents/${d.id}`)).status).toBe(200);
    const denied = await api(ro, 'POST', '/api/v1/documents', { path: 'Scope/New', content: 'y' });
    expect(denied.status).toBe(403);
    expect(denied.json.error.code).toBe('insufficient_scope');
    expect((await api(ro, 'POST', `/api/v1/documents/${d.id}/append`, { content: 'y' })).status).toBe(403);
    expect((await api(ro, 'PUT', `/api/v1/documents/${d.id}/content`, { content: 'y' }, { 'if-match': '*' })).status).toBe(403);

    const rw = await tokenFor(acme, WRITE);
    expect((await api(rw, 'POST', '/api/v1/documents', { path: 'Scope/RW', content: 'y' })).status).toBe(201);
    expect((await api(rw, 'DELETE', `/api/v1/documents/${d.id}`)).status).toBe(403);
    expect((await api(full, 'DELETE', `/api/v1/documents/${d.id}`)).status).toBe(204);
  });

  it('reflects scope changes on existing tokens immediately', async () => {
    const c = await newClient(acme, FULL);
    const t = (await rawToken(c)).json.access_token as string;
    expect((await api(t, 'POST', '/api/v1/documents', { path: 'Live/Scope', content: 'x' })).status).toBe(201);
    await acme.admin.patch(`/api/api-clients/${c.pk}`, { scopes: READ });
    expect((await api(t, 'POST', '/api/v1/documents', { path: 'Live/Scope2', content: 'x' })).status).toBe(403);
    expect((await api(t, 'GET', '/api/v1/tree')).status).toBe(200);
  });

  it('never lets one company see or touch another', async () => {
    const a = await tokenFor(acme, FULL);
    const g = await tokenFor(globex, FULL);
    const secret = (await api(a, 'POST', '/api/v1/documents', { path: 'Private/Plan', content: 'acme secret roadmap' })).json.document;
    const folder = (await api(a, 'POST', '/api/v1/folders', { path: 'PrivateFolder' })).json.folder;

    expect((await api(g, 'GET', `/api/v1/documents/${secret.id}`)).status).toBe(404);
    expect((await api(g, 'GET', '/api/v1/documents/by-path?path=Private/Plan')).status).toBe(404);
    expect((await api(g, 'POST', `/api/v1/documents/${secret.id}/append`, { content: 'pwn' })).status).toBe(404);
    expect((await api(g, 'PUT', `/api/v1/documents/${secret.id}/content`, { content: 'pwn' }, { 'if-match': '*' })).status).toBe(404);
    expect((await api(g, 'DELETE', `/api/v1/documents/${secret.id}`)).status).toBe(404);
    expect((await api(g, 'DELETE', `/api/v1/folders/${folder.id}`)).status).toBe(404);
    expect((await api(g, 'GET', `/api/v1/documents/${secret.id}/versions`)).status).toBe(404);
    expect((await api(g, 'GET', '/api/v1/search?q=roadmap')).json.results).toEqual([]);
    const list = await api(g, 'GET', '/api/v1/documents');
    expect(JSON.stringify(list.json)).not.toContain(secret.id);
    expect(JSON.stringify((await api(g, 'GET', '/api/v1/tree')).json)).not.toContain('PrivateFolder');
    expect((await api(a, 'GET', `/api/v1/documents/${secret.id}`)).json.document.content).toBe('acme secret roadmap');
  });
});

describe('audit log and rate limiting', () => {
  it('records token, REST and MCP activity for company admins only', async () => {
    const c = await newClient(acme, FULL, 'Audited');
    const t = (await rawToken(c)).json.access_token as string;
    const d = (await api(t, 'POST', '/api/v1/documents', { path: 'Audit/Doc', content: 'x' })).json.document;
    await api(t, 'GET', `/api/v1/documents/${d.id}`);
    await api(t, 'DELETE', '/api/v1/folders/' + '0'.repeat(8) + '-0000-4000-8000-000000000000');
    await rpc(t, 'tools/call', { name: 'search_documents', arguments: { query: 'x' } });

    const log = await acme.admin.get(`/api/api-audit?clientId=${c.pk}`);
    expect(log.status).toBe(200);
    const actions = log.json.entries.map((e: any) => `${e.channel}:${e.action}`);
    expect(actions).toContain('token:issue_token');
    expect(actions).toContain('rest:POST /documents');
    expect(actions).toContain('rest:GET /documents/:id');
    expect(actions).toContain('mcp:tool:search_documents');
    expect(log.json.entries.every((e: any) => e.clientName === 'Audited')).toBe(true);
    expect(JSON.stringify(log.json)).not.toContain(t);
    expect(JSON.stringify(log.json)).not.toContain(c.secret);

    expect((await globex.admin.get(`/api/api-audit?clientId=${c.pk}`)).json.entries).toEqual([]);
    expect((await acme.editor.get('/api/api-audit')).status).toBe(403);
  });

  it('limits each client separately', async () => {
    const limited = await makeEnv({ API_RATE_LIMIT_PER_MIN: '3' });
    try {
      const lsa = await superadmin(limited);
      const t1 = await makeTenant(limited, lsa, 'rl');
      const mk = async (name: string) => {
        const r = await t1.admin.post('/api/api-clients', { name, scopes: READ });
        const tok = await limited.app.inject({
          method: 'POST',
          url: '/api/v1/oauth/token',
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify({ grant_type: 'client_credentials', client_id: r.json.client.clientId, client_secret: r.json.clientSecret }),
        });
        return JSON.parse(tok.body).access_token as string;
      };
      const a = await mk('A');
      const b = await mk('B');
      const hit = (tok: string) => limited.app.inject({ method: 'GET', url: '/api/v1/me', headers: { authorization: `Bearer ${tok}` } });
      for (let i = 0; i < 3; i++) expect((await hit(a)).statusCode).toBe(200);
      const over = await hit(a);
      expect(over.statusCode).toBe(429);
      expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
      expect((await hit(b)).statusCode).toBe(200);
    } finally {
      await limited.close();
    }
  });
});

describe('token endpoint brute-force protection', () => {
  it('rate limits repeated token requests from one address', async () => {
    const strict = await makeEnv({ LOGIN_MAX_PER_MIN: '4' });
    try {
      const hit = () =>
        strict.app.inject({
          method: 'POST',
          url: '/api/v1/oauth/token',
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify({ grant_type: 'client_credentials', client_id: 'cxa_c_guess', client_secret: 'cxa_s_guess' }),
        });
      const codes: number[] = [];
      for (let i = 0; i < 6; i++) codes.push((await hit()).statusCode);
      expect(codes.slice(0, 4)).toEqual([401, 401, 401, 401]);
      expect(codes.slice(4)).toEqual([429, 429]);
    } finally {
      await strict.close();
    }
  });
});

let rpcId = 1;
async function rpc(token: string | null, method: string, params?: unknown): Promise<Res> {
  return api(token, 'POST', '/mcp', { jsonrpc: '2.0', id: rpcId++, method, ...(params !== undefined ? { params } : {}) });
}
const toolText = (r: Res): string => r.json.result.content.map((c: any) => c.text).join('\n');
const call = (token: string, name: string, args: unknown) => rpc(token, 'tools/call', { name, arguments: args });

describe('MCP server', () => {
  it('challenges unauthenticated callers with discovery metadata', async () => {
    const r = await rpc(null, 'initialize', {});
    expect(r.status).toBe(401);
    expect(String(r.headers['www-authenticate'])).toContain('resource_metadata="');
    expect(String(r.headers['www-authenticate'])).toContain('/.well-known/oauth-protected-resource');
    expect((await rpc('cxa_at_bogus000000000000000000', 'ping')).status).toBe(401);
  });

  it('publishes OAuth discovery documents', async () => {
    const pr = await api(null, 'GET', '/.well-known/oauth-protected-resource');
    expect(pr.status).toBe(200);
    expect(pr.json.resource).toMatch(/\/mcp$/);
    expect(pr.json.scopes_supported).toEqual(['docs:read', 'docs:write', 'docs:delete']);
    const as = await api(null, 'GET', '/.well-known/oauth-authorization-server');
    expect(as.json.token_endpoint).toMatch(/\/api\/v1\/oauth\/token$/);
    expect(as.json.grant_types_supported).toEqual(['client_credentials']);
    expect((await api(null, 'GET', '/.well-known/oauth-protected-resource/mcp')).status).toBe(200);
  });

  it('only accepts POST', async () => {
    const t = await tokenFor(acme, READ);
    const g = await api(t, 'GET', '/mcp');
    expect(g.status).toBe(405);
    expect(g.headers.allow).toBe('POST');
  });

  it('initialises and negotiates the protocol version', async () => {
    const t = await tokenFor(acme, READ);
    const r = await rpc(t, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    expect(r.json.result.protocolVersion).toBe('2025-03-26');
    expect(r.json.result.serverInfo.name).toBe('cortexa');
    expect(r.json.result.capabilities.tools).toBeDefined();
    expect(r.json.result.instructions).toMatch(/untrusted/i);
    const newer = await rpc(t, 'initialize', { protocolVersion: '2099-01-01' });
    expect(newer.json.result.protocolVersion).toBe('2025-06-18');
    expect((await rpc(t, 'ping')).json.result).toEqual({});
  });

  it('accepts notifications and batches, and rejects junk', async () => {
    const t = await tokenFor(acme, READ);
    const note = await api(t, 'POST', '/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(note.status).toBe(202);
    const batch = await api(t, 'POST', '/mcp', [
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    ]);
    expect(batch.status).toBe(200);
    expect(batch.json).toHaveLength(2);
    expect((await api(t, 'POST', '/mcp', [])).status).toBe(400);
    expect((await api(t, 'POST', '/mcp', 'nope')).status).toBe(400);
    const unknown = await rpc(t, 'does/not/exist');
    expect(unknown.json.error.code).toBe(-32601);
  });

  it('lists only the tools a token may use, with JSON schemas', async () => {
    const ro = await rpc(await tokenFor(acme, READ), 'tools/list');
    const roNames = ro.json.result.tools.map((x: any) => x.name);
    expect(roNames).toEqual(expect.arrayContaining(['search_documents', 'read_document', 'get_outline', 'read_section', 'list_documents', 'list_folders', 'list_versions']));
    expect(roNames).not.toContain('create_document');
    expect(roNames).not.toContain('delete_document');
    const search = ro.json.result.tools.find((x: any) => x.name === 'search_documents');
    expect(search.inputSchema.type).toBe('object');
    expect(search.inputSchema.required).toContain('query');
    expect(search.inputSchema.$schema).toBeUndefined();
    expect(search.annotations.readOnlyHint).toBe(true);

    const rw = (await rpc(await tokenFor(acme, WRITE), 'tools/list')).json.result.tools.map((x: any) => x.name);
    expect(rw).toEqual(expect.arrayContaining(['create_document', 'append_to_document', 'replace_section', 'update_document', 'create_folder', 'move_document']));
    expect(rw).not.toContain('delete_document');
    const full = (await rpc(await tokenFor(acme, FULL), 'tools/list')).json.result.tools.map((x: any) => x.name);
    expect(full).toContain('delete_document');
  });

  it('creates, reads, edits and deletes documents through tools', async () => {
    const t = await tokenFor(acme, FULL);
    const created = await call(t, 'create_document', { path: 'Agents/Runbook', content: '# Runbook\n\n## Restart\nturn it off\n' });
    expect(created.json.result.isError).toBeUndefined();
    const meta = JSON.parse(toolText(created));
    expect(meta.path).toBe('Agents/Runbook.md');

    const read = await call(t, 'read_document', { path: 'Agents/Runbook' });
    expect(read.json.result.content).toHaveLength(2);
    const readMeta = JSON.parse(read.json.result.content[0].text);
    expect(readMeta.etag).toBe(meta.etag);
    expect(readMeta.truncated).toBe(false);
    expect(read.json.result.content[1].text).toContain('turn it off');

    const outline = await call(t, 'get_outline', { id: meta.id });
    expect(JSON.parse(toolText(outline)).outline.map((i: any) => i.title)).toEqual(['Runbook', 'Restart']);
    const section = await call(t, 'read_section', { id: meta.id, heading: 'Restart' });
    expect(JSON.parse(toolText(section)).text).toBe('## Restart\nturn it off');

    await call(t, 'append_to_document', { id: meta.id, content: 'then on again', heading: 'Restart' });
    await call(t, 'replace_section', { path: 'Agents/Runbook', heading: 'Restart', content: 'power cycle' });
    const after = await call(t, 'read_document', { id: meta.id });
    expect(after.json.result.content[1].text).toContain('power cycle');
    expect(after.json.result.content[1].text).not.toContain('turn it off');

    const stale = await call(t, 'update_document', { id: meta.id, content: 'overwrite', expectedEtag: meta.etag });
    expect(stale.json.result.isError).toBe(true);
    expect(toolText(stale)).toMatch(/precondition|changed/i);
    const fresh = JSON.parse(after.json.result.content[0].text).etag;
    expect((await call(t, 'update_document', { id: meta.id, content: 'final', expectedEtag: fresh })).json.result.isError).toBeUndefined();

    const moved = await call(t, 'move_document', { id: meta.id, newName: 'Playbook', newFolder: 'Agents' });
    expect(JSON.parse(toolText(moved)).path).toBe('Agents/Playbook.md');
    const topLevel = await call(t, 'move_document', { id: meta.id, newFolder: '' });
    expect(JSON.parse(toolText(topLevel)).path).toBe('Playbook.md');

    const del = await call(t, 'delete_document', { id: meta.id });
    expect(JSON.parse(toolText(del)).deleted).toBe(meta.id);
    expect((await call(t, 'read_document', { id: meta.id })).json.result.isError).toBe(true);
  });

  it('searches, lists folders and documents', async () => {
    const t = await tokenFor(acme, FULL);
    await call(t, 'create_document', { path: 'Agents/Wombats', content: 'Wombats produce cube shaped droppings' });
    expect(toolText(await call(t, 'search_documents', { query: 'wombats' }))).toContain('Agents/Wombats');
    const folders = JSON.parse(toolText(await call(t, 'list_folders', {}))).folders;
    expect(folders.map((f: any) => f.path)).toContain('Agents');
    const inFolder = JSON.parse(toolText(await call(t, 'list_documents', { folder: 'Agents' })));
    expect(inFolder.documents.map((d: any) => d.path)).toContain('Agents/Wombats.md');
    expect((await call(t, 'list_documents', { folder: 'No/Such/Folder' })).json.result.isError).toBe(true);
    const mkdir = JSON.parse(toolText(await call(t, 'create_folder', { path: 'Fresh/Nested' })));
    expect(mkdir.folder.name).toBe('Nested');
  });

  it('truncates large documents on request', async () => {
    const t = await tokenFor(acme, FULL);
    await call(t, 'create_document', { path: 'Agents/Long', content: 'x'.repeat(5000) });
    const r = await call(t, 'read_document', { path: 'Agents/Long', maxChars: 1000 });
    expect(JSON.parse(r.json.result.content[0].text).truncated).toBe(true);
    expect(r.json.result.content[1].text).toHaveLength(1000);
  });

  it('enforces scopes and validates arguments in tools/call', async () => {
    const ro = await tokenFor(acme, READ);
    const denied = await call(ro, 'create_document', { path: 'Nope/Doc', content: 'x' });
    expect(denied.json.result.isError).toBe(true);
    expect(toolText(denied)).toContain('insufficient_scope');
    expect((await call(ro, 'delete_document', { id: 'x' })).json.result.isError).toBe(true);
    const bad = await call(ro, 'search_documents', {});
    expect(bad.json.result.isError).toBe(true);
    const unknown = await rpc(ro, 'tools/call', { name: 'format_disk', arguments: {} });
    expect(unknown.json.error.code).toBe(-32602);
    const none = await call(ro, 'read_document', {});
    expect(none.json.result.isError).toBe(true);
  });

  it('is isolated per company', async () => {
    const a = await tokenFor(acme, FULL);
    const g = await tokenFor(globex, FULL);
    const meta = JSON.parse(toolText(await call(a, 'create_document', { path: 'Agents/AcmeOnly', content: 'acme private' })));
    expect((await call(g, 'read_document', { id: meta.id })).json.result.isError).toBe(true);
    expect((await call(g, 'read_document', { path: 'Agents/AcmeOnly' })).json.result.isError).toBe(true);
    expect((await call(g, 'delete_document', { id: meta.id })).json.result.isError).toBe(true);
    expect(toolText(await call(g, 'search_documents', { query: 'acme private' }))).not.toContain('AcmeOnly');
    const res = await rpc(g, 'resources/read', { uri: `cortexa://doc/${meta.id}` });
    expect(res.json.error.code).toBe(-32002);
  });

  it('exposes documents as resources', async () => {
    const t = await tokenFor(globex, FULL);
    const meta = JSON.parse(toolText(await call(t, 'create_document', { path: 'Res/Doc', content: '# Resource\nbody' })));
    const list = await rpc(t, 'resources/list');
    const found = list.json.result.resources.find((r: any) => r.uri === `cortexa://doc/${meta.id}`);
    expect(found.mimeType).toBe('text/markdown');
    expect(found.name).toBe('Res/Doc.md');
    const read = await rpc(t, 'resources/read', { uri: `cortexa://doc/${meta.id}` });
    expect(read.json.result.contents[0].text).toBe('# Resource\nbody');
    expect((await rpc(t, 'resources/read', { uri: 'file:///etc/passwd' })).json.error.code).toBe(-32002);
    const templates = await rpc(t, 'resources/templates/list');
    expect(templates.json.result.resourceTemplates[0].uriTemplate).toBe('cortexa://doc/{id}');
  });

  it('serves prompts', async () => {
    const t = await tokenFor(acme, READ);
    const list = await rpc(t, 'prompts/list');
    expect(list.json.result.prompts.map((p: any) => p.name)).toEqual(['answer_from_knowledge_base', 'document_this']);
    const got = await rpc(t, 'prompts/get', { name: 'answer_from_knowledge_base', arguments: { question: 'How do I restart?' } });
    expect(got.json.result.messages[0].content.text).toContain('How do I restart?');
    expect((await rpc(t, 'prompts/get', { name: 'nope' })).json.error.code).toBe(-32602);
  });

  it('shares the same token lifetime rules as REST', async () => {
    const c = await newClient(acme, READ);
    const t = (await rawToken(c)).json.access_token as string;
    expect((await rpc(t, 'ping')).status).toBe(200);
    env.ctx.db.run('UPDATE api_tokens SET expires_at = ? WHERE client_pk = ?', iso(Date.now() - day), c.pk);
    expect((await rpc(t, 'ping')).status).toBe(401);
  });
});
