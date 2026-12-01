import { writeFileSync } from 'node:fs';
const base = 'http://localhost:8080';
let cookie = '';
async function req(method, url, body) {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'mdhub', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie?.() ?? [];
  if (sc.length) cookie = sc.map((s) => s.split(';')[0]).join('; ');
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : {} };
}
const out = [];
try {
  out.push('login ' + (await req('POST', '/api/auth/login', { company: 'acme', username: 'acme-admin', password: 'Demo-Pass-1234' })).status);
  const t = await req('POST', '/api/ai/providers/claude/test', { apiKey: 'sk-ant-dummy-key-for-tls-check-0000', model: 'claude-sonnet-4-5' });
  out.push('claude test -> ' + t.status + ' ' + JSON.stringify(t.json));
} catch (e) { out.push('ERROR ' + e); }
writeFileSync('tls-check.out', out.join('\n'));
