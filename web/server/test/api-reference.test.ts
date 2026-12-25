import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildReference, ENDPOINT_EXAMPLES, TOOL_EXAMPLES } from '../src/modules/api/reference.js';
import { makeEnv, makeTenant, superadmin, type Env } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const reference = buildReference(loadConfig({}));
const endpoints = reference.rest.flatMap((g) => g.endpoints);

let env: Env;
let client: { id: string; secret: string };

beforeAll(async () => {
  env = await makeEnv({ API_RATE_LIMIT_PER_MIN: '1000', LOGIN_MAX_PER_MIN: '1000' });
  const t = await makeTenant(env, await superadmin(env), 'acme');
  const c = await t.admin.post('/api/api-clients', { name: 'Docs', scopes: ['docs:read', 'docs:write', 'docs:delete'] });
  client = { id: c.json.client.clientId, secret: c.json.clientSecret };
});
afterAll(() => env.close());

async function newToken(): Promise<string> {
  const r = await env.app.inject({ method: 'POST', url: '/api/v1/oauth/token', payload: { grant_type: 'client_credentials', client_id: client.id, client_secret: client.secret } });
  return r.json().access_token as string;
}

/** The documents and folders the examples talk about, fresh for each one. */
async function fixture() {
  env.ctx.db.run('DELETE FROM documents');
  env.ctx.db.run('DELETE FROM folders');
  const headers = { authorization: ['Bearer', await newToken()].join(' ') };
  const post = async (url: string, payload: object) => (await env.app.inject({ method: 'POST', url, headers, payload })).json();
  const { document } = await post('/api/v1/documents', { path: 'Handbook/Onboarding', content: '# Onboarding\n\n## Day one\nWelcome\n' });
  const { version } = await post(`/api/v1/documents/${document.id}/versions`, { label: 'x' });
  const { folder } = await post('/api/v1/folders', { path: 'Archive' });
  await post('/api/v1/folders', { path: 'Teams' });
  return { headers, document, version, folder };
}

describe('API reference for the How to use page', () => {
  it('is up to date (run "npm run docs:api" in web/server when this fails)', () => {
    const file = new URL('../../client/src/site/api-reference.json', import.meta.url);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(reference);
  });

  it('covers every registered /api/v1 route', () => {
    const source = fs.readFileSync(new URL('../src/modules/api/v1.ts', import.meta.url), 'utf8');
    const routes = [...source.matchAll(/app\.(get|post|put|patch|delete)\('(\/api\/v1\/[^']+)'/g)]
      .map((m) => `${m[1]!.toUpperCase()} ${m[2]!.replace(/:(\w+)/g, '{$1}')}`)
      .filter((r) => r !== 'GET /api/v1/openapi.json');
    expect(routes.length).toBeGreaterThan(20);
    expect(endpoints.map((e) => `${e.method} ${e.path}`).sort()).toEqual(routes.sort());
    expect(Object.keys(ENDPOINT_EXAMPLES).sort()).toEqual(routes);
  });

  it.each(endpoints.map((e) => [`${e.method} ${e.path}`, e] as const))('has a working example for %s', async (key, e) => {
    const { headers, document, version, folder } = await fixture();
    const ex = ENDPOINT_EXAMPLES[key]!;
    const url = e.path.replace('{id}', e.path.includes('/folders/') ? folder.id : document.id).replace('{versionId}', version.id) + (ex.query ? `?${ex.query}` : '');
    const extra: Record<string, string> = ex.ifMatch ? { 'if-match': `"${document.etag}"` } : {};
    let payload: string | object | undefined = ex.body;
    if (key === 'POST /api/v1/attachments') {
      extra['content-type'] = 'multipart/form-data; boundary=x';
      payload = Buffer.concat([Buffer.from('--x\r\nContent-Disposition: form-data; name="file"; filename="owl.png"\r\n\r\n'), PNG, Buffer.from('\r\n--x--\r\n')]);
    } else if (ex.form) {
      extra['content-type'] = 'application/x-www-form-urlencoded';
      payload = ex.form.join('&').replace('$CLIENT_ID', client.id).replace('$CLIENT_SECRET', client.secret);
    }
    const r = await env.app.inject({ method: e.method as 'GET', url, headers: { ...(e.path.endsWith('/token') ? {} : headers), ...extra }, ...(payload ? { payload } : {}) });
    expect(r.statusCode, r.body).toBeGreaterThanOrEqual(200);
    expect(r.statusCode, r.body).toBeLessThan(300);
    expect(e.curl).toContain(`{base}${e.path.split('{')[0]}`);
  });

  it.each(Object.entries(TOOL_EXAMPLES))('has a working example for the tool %s', async (name, args) => {
    const { headers } = await fixture();
    // the example address is not downloaded in a test run
    const used = name === 'upload_attachment' ? { fileName: args.fileName, dataBase64: PNG.toString('base64') } : args;
    const r = await env.app.inject({ method: 'POST', url: '/mcp', headers, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: used } } });
    expect(r.json().result?.isError, r.body).toBeUndefined();
    expect(r.json().result.content.length).toBeGreaterThan(0);
  });
});
