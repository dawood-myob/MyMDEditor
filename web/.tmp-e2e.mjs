const base = 'http://localhost:8080';
class C {
  cookie = '';
  async req(method, url, body) {
    const r = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', 'x-requested-with': 'mdhub', ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.getSetCookie?.() ?? [];
    if (sc.length) this.cookie = sc.map((s) => s.split(';')[0]).join('; ');
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : {} };
  }
}
const ok = (label, cond) => { console.log((cond ? 'PASS' : 'FAIL') + '  ' + label); if (!cond) process.exitCode = 1; };

const root = new C();
ok('platform login', (await root.req('POST', '/api/auth/login', { username: 'admin', password: 'Admin-Pass-1234' })).status === 200);
const created = await root.req('POST', '/api/platform/companies', { name: 'E2E Globex', slug: 'e2eglobex', adminUsername: 'globex-admin', adminPassword: 'Demo-Pass-1234' });
ok('second company ready', [201, 409].includes(created.status));
const list = (await root.req('GET', '/api/platform/accounts')).json.users;
const a = list.find((u) => u.companySlug === 'acme' && u.username === 'editor');
const g = list.find((u) => u.companySlug === 'e2eglobex' && u.username === 'globex-admin');
ok('platform lists accounts', !!a && !!g);
ok('admin links without passwords', (await root.req('POST', '/api/platform/accounts/link', { userIds: [a.userId, g.userId] })).status === 200);

const me = new C();
ok('editor login (acme)', (await me.req('POST', '/api/auth/login', { company: 'acme', username: 'editor', password: 'Demo-Pass-1234' })).status === 200);
const accts = (await me.req('GET', '/api/auth/accounts')).json.accounts;
ok('sees both companies', accts.map((x) => x.companySlug).sort().join() === 'acme,e2eglobex');
const doc = await me.req('POST', '/api/documents', { name: 'acme-only.md', content: 'x', folderId: null });
const docId = doc.json.document?.id ?? doc.json.id;
const sw = await me.req('POST', '/api/auth/accounts/switch', { userId: g.userId });
ok('switch to globex', sw.status === 200 && sw.json.user.companySlug === 'e2eglobex');
ok('acme doc hidden from globex', (await me.req('GET', `/api/documents/${docId}`)).status === 404);
const back = accts.find((x) => x.companySlug === 'acme');
ok('switch back to acme', (await me.req('POST', '/api/auth/accounts/switch', { userId: back.userId })).status === 200);
ok('acme doc visible again', (await me.req('GET', `/api/documents/${docId}`)).status === 200);
await me.req('DELETE', `/api/documents/${docId}`);
// cleanup
await root.req('DELETE', `/api/platform/companies/${g.companyId}?confirm=e2eglobex`);
ok('cleanup', true);
