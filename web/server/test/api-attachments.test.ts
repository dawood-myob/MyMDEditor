import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { downloadFile } from '../src/modules/api/download.js';
import type { UpstreamResponse } from '../src/modules/ai/net.js';
import { makeEnv, makeTenant, superadmin, type Client, type Env, type Tenant } from './helpers.js';

// 1x1 transparent PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const MB = 1024 * 1024;

/** The site that `url` uploads are downloaded from. */
class FileSite {
  url = '';
  hits: string[] = [];
  private server = http.createServer((req, res) => {
    const path = req.url ?? '/';
    this.hits.push(path);
    const hop = /^\/hop\/(\d+)$/.exec(path);
    if (hop) return void res.writeHead(302, { location: hop[1] === '0' ? '/owl.png' : `/hop/${Number(hop[1]) - 1}` }).end();
    if (path === '/owl.png') return void res.writeHead(200, { 'content-type': 'image/png' }).end(PNG);
    if (path === '/declared-big') return void res.writeHead(200, { 'content-length': String(5 * MB) }).write('x');
    if (path === '/streamed-big') {
      res.writeHead(200);
      const more = (): void => {
        if (!res.destroyed) res.write(Buffer.alloc(256 * 1024), () => setImmediate(more));
      };
      return more();
    }
    if (path === '/cut-off') {
      res.writeHead(200, { 'content-length': '1000' });
      return void res.write('half', () => setTimeout(() => res.destroy(), 20));
    }
    if (path === '/gzip') return void res.writeHead(200, { 'content-encoding': 'gzip' }).end('zz');
    if (path === '/slow') return;
    res.writeHead(404).end();
  });
  async start(): Promise<void> {
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((r) => this.server.close(r));
  }
}

const site = new FileSite();
let env: Env;
let guarded: Env;
let acme: Tenant;
let globex: Tenant;
let guardedToken: string;

async function tokenFor(e: Env, admin: Client, scopes = ['docs:read', 'docs:write']): Promise<string> {
  const c = await admin.post('/api/api-clients', { name: 'Uploader', scopes });
  const r = await e.app.inject({
    method: 'POST',
    url: '/api/v1/oauth/token',
    payload: { grant_type: 'client_credentials', client_id: c.json.client.clientId, client_secret: c.json.clientSecret },
  });
  return r.json().access_token as string;
}

beforeAll(async () => {
  await site.start();
  const vars = { MAX_ATTACHMENT_MB: '1', API_RATE_LIMIT_PER_MIN: '1000', LOGIN_MAX_PER_MIN: '1000' };
  env = await makeEnv({ ...vars, AI_WEB_ALLOW_PRIVATE: 'true' });
  const sa = await superadmin(env);
  acme = await makeTenant(env, sa, 'acme');
  globex = await makeTenant(env, sa, 'globex');
  guarded = await makeEnv(vars);
  const t = await makeTenant(guarded, await superadmin(guarded), 'acme');
  guardedToken = await tokenFor(guarded, t.admin);
});
afterAll(async () => {
  await env.close();
  await guarded.close();
  await site.stop();
});

type Part = { name: string; value: string } | { name: string; filename: string; data: Buffer };

const bearer = (token: string | null): Record<string, string> => (token ? { authorization: ['Bearer', token].join(' ') } : {});

async function upload(token: string | null, parts: Part[], on: Env = env) {
  const boundary = `----t${randomUUID()}`;
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const file = 'filename' in p;
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"${file ? `; filename="${p.filename}"\r\nContent-Type: image/png` : ''}\r\n\r\n`));
    chunks.push(file ? p.data : Buffer.from(p.value), Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  const r = await on.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: { ...bearer(token), 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat(chunks) });
  return { status: r.statusCode, json: r.json(), headers: r.headers };
}
const file = (filename = 'owl.png', data: Buffer = PNG): Part => ({ name: 'file', filename, data });

const count = (companyId: string): number => env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM attachments WHERE company_id = ?', companyId)!.n;
const documentOf = (id: string) => env.ctx.db.get<{ d: string | null }>('SELECT document_id AS d FROM attachments WHERE id = ?', id)!.d;

async function createDocument(token: string, path: string, content = 'text'): Promise<string> {
  const r = await env.app.inject({ method: 'POST', url: '/api/v1/documents', headers: bearer(token), payload: { path, content } });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().document.id as string;
}

async function mcp(token: string | null, body: unknown, on: Env = env) {
  const r = await on.app.inject({ method: 'POST', url: '/mcp', headers: { ...bearer(token), 'content-type': 'application/json' }, payload: JSON.stringify(body) });
  return { status: r.statusCode, json: r.json() };
}
async function call(token: string, name: string, args: unknown, on: Env = env) {
  const r = await mcp(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, on);
  expect(r.status).toBe(200);
  const text = r.json.result.content[0].text as string;
  return { isError: r.json.result.isError === true, text, json: r.json.result.isError ? null : JSON.parse(text) };
}

describe('POST /api/v1/attachments', () => {
  it('stores a PNG and answers with everything needed to show it', async () => {
    const token = await tokenFor(env, acme.admin);
    const r = await upload(token, [file()]);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const url = `/api/attachments/${r.json.id}`;
    expect(r.json).toEqual({ id: expect.any(String), fileName: 'owl.png', contentType: 'image/png', sizeBytes: PNG.length, url, markdown: `![owl.png](${url})` });
    expect(r.headers['x-ratelimit-limit']).toBe('1000');
    expect(documentOf(r.json.id)).toBeNull();
    const row = env.ctx.db.get<{ created_by_name: string }>('SELECT created_by_name FROM attachments WHERE id = ?', r.json.id)!;
    expect(row.created_by_name).toContain('Uploader');
    const audit = env.ctx.db.get<{ status: number }>("SELECT status FROM api_audit WHERE company_id = ? AND action = 'POST /attachments' ORDER BY id DESC", acme.id);
    expect(audit?.status).toBe(201);
  });

  it('lets signed-in people of the company open the file, and nobody else', async () => {
    const token = await tokenFor(env, acme.admin);
    const { json } = await upload(token, [file()]);
    const got = await acme.viewer.get(json.url);
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toBe('image/png');
    expect(got.body.equals(PNG)).toBe(true);
    expect((await globex.viewer.get(json.url)).status).toBe(404);
    expect((await env.app.inject({ url: json.url })).statusCode).toBe(401);
    expect((await env.app.inject({ url: json.url, headers: bearer(token) })).statusCode).toBe(401);
    const listed = await acme.admin.get('/api/admin/attachments');
    expect(listed.json.attachments.some((i: { id: string }) => i.id === json.id)).toBe(true);
  });

  it('records the document, whichever part comes first', async () => {
    const token = await tokenFor(env, acme.admin);
    const id = await createDocument(token, 'Uploads/With files', 'before');
    const field = { name: 'documentId', value: id };
    for (const parts of [[field, file()], [file(), field]]) {
      const r = await upload(token, parts);
      expect(r.status).toBe(201);
      expect(documentOf(r.json.id)).toBe(id);
    }
    const doc = await env.app.inject({ url: `/api/v1/documents/${id}`, headers: bearer(token) });
    expect(doc.json().document.content).toBe('before');
  });

  it('keeps the file when its document is deleted', async () => {
    const token = await tokenFor(env, acme.admin, ['docs:read', 'docs:write', 'docs:delete']);
    const id = await createDocument(token, 'Uploads/Short lived');
    const r = await upload(token, [file(), { name: 'documentId', value: id }]);
    expect((await env.app.inject({ method: 'DELETE', url: `/api/v1/documents/${id}`, headers: bearer(token) })).statusCode).toBe(204);
    expect(documentOf(r.json.id)).toBeNull();
    expect((await acme.viewer.get(r.json.url)).status).toBe(200);
  });

  it('refuses a document of another company, an unknown one and a malformed id, and stores nothing', async () => {
    const id = await createDocument(await tokenFor(env, acme.admin), 'Uploads/Acme only');
    const other = await tokenFor(env, globex.admin);
    const before = count(globex.id) + count(acme.id);
    const r = await upload(other, [file(), { name: 'documentId', value: id }]);
    expect(r.status).toBe(404);
    expect(r.json.error.code).toBe('not_found');
    expect((await upload(other, [file(), { name: 'documentId', value: randomUUID() }])).status).toBe(404);
    for (const parts of [[file(), { name: 'documentId', value: 'nope' }], [{ name: 'documentId', value: 'nope' }, file()]]) {
      const bad = await upload(other, parts);
      expect(bad.status).toBe(400);
      expect(bad.json.error.code).toBe('validation');
    }
    expect(count(globex.id) + count(acme.id)).toBe(before);
  });

  it('refuses a file over the size limit', async () => {
    const r = await upload(await tokenFor(env, acme.admin), [file('big.png', Buffer.concat([PNG, Buffer.alloc(MB)]))]);
    expect(r.status).toBe(413);
    expect(r.json.error).toMatchObject({ code: 'payload_too_large', message: 'Attachment exceeds 1 MB limit' });
  });

  it('counts towards the storage limit of the company', async () => {
    env.ctx.db.run('UPDATE companies SET attachment_quota_bytes = 10 WHERE id = ?', globex.id);
    const r = await upload(await tokenFor(env, globex.admin), [file()]);
    env.ctx.db.run('UPDATE companies SET attachment_quota_bytes = NULL WHERE id = ?', globex.id);
    expect(r.status).toBe(413);
    expect(r.json.error.details.quota).toBe('attachment_storage');
  });

  it('never treats SVG or HTML as a picture, whatever the name says, exactly like the editor upload', async () => {
    const token = await tokenFor(env, acme.admin);
    for (const [name, data] of [['fake.png', SVG], ['page.html', Buffer.from('<html><script>1</script></html>')]] as const) {
      const r = await upload(token, [file(name, data)]);
      const editor = await acme.editor.upload('/api/attachments', [{ name, data }], 'file');
      expect(r.status).toBe(editor.status);
      expect(r.json.contentType).toBe(editor.json.attachment.mime);
      expect(r.json.contentType).toBe('application/octet-stream');
      expect(r.json.markdown).toBe(`[${name}](${r.json.url})`);
      expect(String((await acme.viewer.get(r.json.url)).headers['content-disposition'])).toMatch(/^attachment;/);
    }
  });

  it('cleans the name and keeps the markdown valid', async () => {
    const r = await upload(await tokenFor(env, acme.admin), [file('../a [draft].png')]);
    expect(r.json.fileName).toBe('a [draft].png');
    expect(r.json.markdown).toBe(`![a draft.png](${r.json.url})`);
  });

  it('explains a missing file, an empty file, two files and a body that is not multipart', async () => {
    const token = await tokenFor(env, acme.admin);
    const before = count(acme.id);
    for (const parts of [[{ name: 'note', value: 'x' }], [{ name: 'picture', filename: 'a.png', data: PNG }], [file('a.png', Buffer.alloc(0))], [file(), file('two.png')]]) {
      const r = await upload(token, parts);
      expect(r.status, JSON.stringify(r.json)).toBe(400);
      expect(r.json).toEqual({ error: expect.objectContaining({ code: 'validation', message: expect.any(String) }) });
    }
    const json = await env.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: bearer(token), payload: { file: 'x' } });
    expect(json.statusCode).toBe(400);
    expect(json.json().error.code).toBe('validation');
    expect(count(acme.id)).toBe(before);
  });

  it('needs a valid token with write access; a session cookie is not enough', async () => {
    const none = await upload(null, [file()]);
    expect(none.status).toBe(401);
    expect(none.json.error.code).toBe('unauthorized');
    const bad = await upload('cxa_at_bogus000000000000000000', [file()]);
    expect(bad.status).toBe(401);
    expect(bad.json.error.code).toBe('invalid_token');
    const readOnly = await upload(await tokenFor(env, acme.admin, ['docs:read']), [file()]);
    expect(readOnly.status).toBe(403);
    expect(readOnly.json.error.code).toBe('insufficient_scope');
    expect((await acme.editor.upload('/api/v1/attachments', [{ name: 'a.png', data: PNG }], 'file')).status).toBe(401);
  });

  it('shares the per-client rate limit', async () => {
    const e = await makeEnv({ API_RATE_LIMIT_PER_MIN: '2' });
    try {
      const t = await makeTenant(e, await superadmin(e), 'acme');
      const token = await tokenFor(e, t.admin);
      expect((await upload(token, [file()], e)).status).toBe(201);
      expect((await upload(token, [file()], e)).status).toBe(201);
      const r = await upload(token, [file()], e);
      expect(r.status).toBe(429);
      expect(r.json.error.code).toBe('rate_limited');
    } finally {
      await e.close();
    }
  });

  it('takes files larger than the JSON body limit when the attachment limit allows it', async () => {
    const e = await makeEnv({ MAX_DOC_MB: '1', MAX_ATTACHMENT_MB: '6' });
    try {
      const t = await makeTenant(e, await superadmin(e), 'acme');
      const token = await tokenFor(e, t.admin);
      const big = Buffer.concat([PNG, Buffer.alloc(5 * MB)]);
      expect(e.app.initialConfig.bodyLimit).toBeLessThan(big.length);
      expect((await upload(token, [file('big.png', big)], e)).json.sizeBytes).toBe(big.length);
      const viaMcp = await call(token, 'upload_attachment', { fileName: 'big.png', dataBase64: big.toString('base64') }, e);
      expect(viaMcp.json.sizeBytes).toBe(big.length);
      // without a token a large body is turned away before it is read
      const anonymous = await mcp(null, { jsonrpc: '2.0', id: 1, method: 'ping', pad: 'x'.repeat(5 * MB) }, e);
      expect(anonymous.status).toBe(401);
    } finally {
      await e.close();
    }
  });

  it('leaves the CSRF check of the editor upload in place', async () => {
    const r = await acme.editor.request('POST', '/api/attachments', undefined, { csrf: false, raw: 'x', headers: { 'content-type': 'multipart/form-data; boundary=x' } });
    expect(r.status).toBe(403);
    const ok = await acme.editor.upload('/api/attachments', [{ name: 'shot.png', data: PNG }], 'file');
    expect(ok.status).toBe(201);
    expect(Object.keys(ok.json.attachment).sort()).toEqual(['createdAt', 'id', 'kind', 'mime', 'name', 'size', 'url']);
  });

  it('is described in the OpenAPI file', async () => {
    const spec = (await env.app.inject({ url: '/api/v1/openapi.json' })).json();
    const op = spec.paths['/api/v1/attachments'].post;
    expect(op.tags).toEqual(['Attachments']);
    expect(spec.tags.map((t: { name: string }) => t.name)).toContain('Attachments');
    expect(Object.keys(op.responses).sort()).toEqual(['201', '400', '401', '403', '404', '413', '429']);
    expect(op.requestBody.content['multipart/form-data'].schema.$ref).toBe('#/components/schemas/AttachmentUpload');
    expect(spec.components.schemas.AttachmentUpload.required).toEqual(['file']);
    const { json } = await upload(await tokenFor(env, acme.admin), [file()]);
    expect(Object.keys(json).sort()).toEqual([...spec.components.schemas.Attachment.required].sort());
  });
});

describe('MCP upload_attachment', () => {
  it('is listed with write access only, next to the unchanged tools', async () => {
    const list = async (scopes: string[]) => (await mcp(await tokenFor(env, acme.admin, scopes), { jsonrpc: '2.0', id: 1, method: 'tools/list' })).json.result.tools as { name: string; description: string; inputSchema: { required: string[] }; annotations: { openWorldHint: boolean } }[];
    const tools = await list(['docs:read', 'docs:write', 'docs:delete']);
    expect(tools.map((t) => t.name)).toEqual([
      'search_documents', 'list_documents', 'list_folders', 'read_document', 'get_outline', 'read_section', 'list_versions', 'create_document',
      'append_to_document', 'replace_section', 'update_document', 'create_folder', 'move_document', 'delete_document', 'upload_attachment',
    ]);
    const tool = tools.at(-1)!;
    expect(tool.inputSchema.required).toEqual(['fileName']);
    expect(tool.description).toMatch(/markdown.*append_to_document or create_document/);
    expect(tools.filter((t) => t.annotations.openWorldHint).map((t) => t.name)).toEqual(['upload_attachment']);
    expect((await list(['docs:read'])).map((t) => t.name)).not.toContain('upload_attachment');
    const denied = await call(await tokenFor(env, acme.admin, ['docs:read']), 'upload_attachment', { fileName: 'a.png', dataBase64: PNG.toString('base64') });
    expect(denied.text).toContain('insufficient_scope');
  });

  it('stores base64 data and the markdown goes into a document unchanged', async () => {
    const token = await tokenFor(env, acme.admin);
    const up = await call(token, 'upload_attachment', { fileName: 'owl.png', dataBase64: PNG.toString('base64') });
    expect(up.isError, up.text).toBe(false);
    const url = `/api/attachments/${up.json.id}`;
    expect(up.json).toEqual({ id: up.json.id, fileName: 'owl.png', contentType: 'image/png', sizeBytes: PNG.length, url, markdown: `![owl.png](${url})` });
    const got = await acme.viewer.get(url);
    expect(got.body.equals(PNG)).toBe(true);

    const doc = await call(token, 'create_document', { path: 'Uploads/From an agent', content: `# Owl\n\n${up.json.markdown}\n` });
    await call(token, 'append_to_document', { id: doc.json.id, content: up.json.markdown });
    const saved = await env.app.inject({ url: `/api/v1/documents/${doc.json.id}`, headers: bearer(token) });
    expect(saved.json().document.content.split(up.json.markdown)).toHaveLength(3);
    const listed = await acme.admin.get('/api/admin/attachments');
    expect(listed.json.attachments.find((i: { id: string }) => i.id === up.json.id).references).toBe(1);
  });

  it('downloads from a url, following up to three redirects', async () => {
    const token = await tokenFor(env, acme.admin);
    const id = await createDocument(token, 'Uploads/By url');
    for (const path of ['/owl.png', '/hop/2']) {
      const r = await call(token, 'upload_attachment', { fileName: 'owl.png', url: site.url + path, documentId: id });
      expect(r.isError, r.text).toBe(false);
      expect(r.json).toMatchObject({ contentType: 'image/png', sizeBytes: PNG.length });
      expect(documentOf(r.json.id)).toBe(id);
    }
    const far = await call(token, 'upload_attachment', { fileName: 'owl.png', url: `${site.url}/hop/3` });
    expect(far.text).toContain('redirected more than 3 times');
  });

  it('refuses both sources, neither, bad base64 and unsuitable documents', async () => {
    const token = await tokenFor(env, acme.admin);
    const data = PNG.toString('base64');
    const before = count(acme.id);
    const hits = site.hits.length;
    for (const args of [{ dataBase64: data, url: `${site.url}/owl.png` }, {}]) {
      const r = await call(token, 'upload_attachment', { fileName: 'owl.png', ...args });
      expect(r.isError).toBe(true);
      expect(r.text).toContain('exactly one of dataBase64 or url');
    }
    for (const dataBase64 of [`data:image/png;base64,${data}`, 'not base64!', 'abcde', '', '==']) {
      expect((await call(token, 'upload_attachment', { fileName: 'owl.png', dataBase64 })).text, dataBase64).toMatch(/^validation/);
    }
    expect((await call(token, 'upload_attachment', { dataBase64: data })).isError).toBe(true);
    const foreign = await createDocument(await tokenFor(env, globex.admin), 'Uploads/Globex only');
    expect((await call(token, 'upload_attachment', { fileName: 'owl.png', url: `${site.url}/owl.png`, documentId: foreign })).text).toMatch(/^not_found/);
    expect((await call(token, 'upload_attachment', { fileName: 'owl.png', dataBase64: Buffer.alloc(MB + 1).toString('base64') })).text).toMatch(/^payload_too_large/);
    expect(count(acme.id)).toBe(before);
    expect(site.hits.length).toBe(hits);
  });

  it('reports downloads that are too large, cut off, compressed, missing or slow, and stores nothing', async () => {
    const token = await tokenFor(env, acme.admin);
    const before = count(acme.id);
    const text = async (path: string) => (await call(token, 'upload_attachment', { fileName: 'x.bin', url: site.url + path })).text;
    expect(await text('/declared-big')).toMatch(/^payload_too_large/);
    expect(await text('/streamed-big')).toMatch(/^payload_too_large/);
    expect(await text('/cut-off')).toMatch(/^download_failed/);
    expect(await text('/gzip')).toMatch(/^download_failed/);
    expect(await text('/nothing')).toContain('HTTP 404');
    await expect(downloadFile(`${site.url}/slow`, { maxBytes: MB, allowPrivate: true, timeoutMs: 80 })).rejects.toMatchObject({ code: 'download_failed', message: 'The site took too long to answer' });
    expect(count(acme.id)).toBe(before);
  });

  it('refuses private, loopback and link-local addresses and plain http', async () => {
    const hits = site.hits.length;
    for (const url of [
      'https://127.0.0.1/a.png', 'https://10.0.0.5/a.png', 'https://192.168.1.1/a.png', 'https://172.16.0.1/a.png', 'https://169.254.169.254/latest/meta-data',
      'https://[::1]/a.png', 'https://[fe80::1]/a.png', 'https://[fd00::1]/a.png', 'https://[::ffff:127.0.0.1]/a.png', 'https://2130706433/a.png',
      'https://localhost/a.png', 'https://db.internal/a.png', 'https://user:pw@example.com/a.png', 'https://example.com:22/a.png',
      'http://example.com/a.png', 'file:///etc/passwd', `${site.url}/owl.png`, 'not a url',
    ]) {
      const r = await call(guardedToken, 'upload_attachment', { fileName: 'a.png', url }, guarded);
      expect(r.isError, url).toBe(true);
      expect(r.text, url).toMatch(/^validation/);
    }
    expect(site.hits.length).toBe(hits);
  });

  it('checks every redirect again', async () => {
    const seen: string[] = [];
    const redirectTo = (location: string) => (url: URL): Promise<UpstreamResponse> => {
      seen.push(url.href);
      return Promise.resolve({ status: 302, headers: { location }, body: (async function* () {})() });
    };
    for (const location of ['https://169.254.169.254/latest', 'http://example.com/a.png', 'https://localhost/a.png']) {
      await expect(downloadFile('https://example.com/a.png', { maxBytes: MB, allowPrivate: false, request: redirectTo(location) })).rejects.toMatchObject({ status: 400, code: 'validation' });
    }
    expect(seen).toEqual(Array(3).fill('https://example.com/a.png'));
    const blocked = () => Promise.reject(Object.assign(new Error('x'), { code: 'EMDHUBBLOCKED' }));
    await expect(downloadFile('https://rebind.example.com/a.png', { maxBytes: MB, allowPrivate: false, request: blocked })).rejects.toMatchObject({ status: 400, message: expect.stringContaining('private or local') });
  });

  it('keeps the order of a batch', async () => {
    const token = await tokenFor(env, acme.admin);
    const r = await mcp(token, [
      { jsonrpc: '2.0', id: 'a', method: 'tools/call', params: { name: 'upload_attachment', arguments: { fileName: 'owl.png', url: `${site.url}/owl.png` } } },
      { jsonrpc: '2.0', id: 'b', method: 'ping' },
    ]);
    expect(r.json.map((x: { id: string }) => x.id)).toEqual(['a', 'b']);
  });
});
