import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanAttachmentName, sniffImageMime } from '../src/modules/attachments/service.js';
import { frameSources } from '../src/app.js';
import { makeEnv, makeTenant, superadmin, type Env, type Tenant } from './helpers.js';

// 1x1 transparent PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

let env: Env;
let A: Tenant;
let B: Tenant;

beforeAll(async () => {
  env = await makeEnv({ MAX_ATTACHMENT_MB: '1', MAX_ATTACHMENT_STORAGE_MB: '2', CHROMIUM_PATH: '' });
  const sa = await superadmin(env);
  A = await makeTenant(env, sa, 'att-a');
  B = await makeTenant(env, sa, 'att-b');
});
afterAll(() => env.close());

describe('attachment helpers', () => {
  it('sniffs raster images from their bytes', () => {
    expect(sniffImageMime(PNG)).toBe('image/png');
    expect(sniffImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('image/jpeg');
    expect(sniffImageMime(Buffer.from('GIF89a......'))).toBe('image/gif');
    expect(sniffImageMime(Buffer.from('RIFF....WEBPVP8 '))).toBe('image/webp');
    expect(sniffImageMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(sniffImageMime(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
  });

  it('cleans file names', () => {
    expect(cleanAttachmentName('..\\..\\evil/../a<b>.png')).toBe('a_b_.png');
    expect(cleanAttachmentName('   ')).toBe('file');
    expect(cleanAttachmentName('x'.repeat(400)).length).toBe(150);
  });

  it('builds a CSP frame-src from the allow-list', () => {
    expect(frameSources(['www.youtube.com', '*.example.com'])).toEqual(['https://www.youtube.com', 'https://*.example.com']);
    expect(frameSources(['*'])).toEqual(['https:']);
    expect(frameSources(["bad host;script-src *"])).toEqual(["'none'"]);
  });
});

describe('attachments API', () => {
  it('uploads an image, serves it inline with hardened headers and keeps the bytes on disk', async () => {
    const up = await A.editor.upload('/api/attachments', [{ name: 'shot (1).png', data: PNG }], 'file');
    expect(up.status, up.text).toBe(201);
    const a = up.json.attachment;
    expect(a.kind).toBe('image');
    expect(a.mime).toBe('image/png');
    expect(a.url).toBe(`/api/attachments/${a.id}/shot%20%281%29.png`);

    const got = await A.viewer.get(a.url);
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toBe('image/png');
    expect(String(got.headers['content-disposition'])).toMatch(/^inline;/);
    expect(got.headers['x-content-type-options']).toBe('nosniff');
    expect(String(got.headers['content-security-policy'])).toContain('sandbox');
    expect(String(got.headers['cache-control'])).toContain('private');
    expect(got.body.equals(PNG)).toBe(true);

    const onDisk = path.join(env.ctx.mirror.companyDir(A.id), 'attachments', a.id);
    expect(fs.existsSync(onDisk)).toBe(true);
    // attachments live next to, not inside, the mirrored workspace
    expect(env.ctx.mirror.reconcileCompany(A.id).removed).toBe(0);
    expect(fs.existsSync(onDisk)).toBe(true);
  });

  it('serves non-images only as a download, whatever the upload claimed', async () => {
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    const up = await A.editor.upload('/api/attachments', [{ name: 'page.html', data: html }], 'file');
    expect(up.status).toBe(201);
    expect(up.json.attachment.kind).toBe('file');
    const got = await A.editor.get(up.json.attachment.url);
    expect(got.headers['content-type']).toBe('application/octet-stream');
    expect(String(got.headers['content-disposition'])).toMatch(/^attachment;/);

    const svg = await A.editor.upload('/api/attachments', [{ name: 'x.svg', data: '<svg xmlns="http://www.w3.org/2000/svg"/>' }], 'file');
    expect(svg.json.attachment.kind).toBe('file');
    expect(String((await A.editor.get(svg.json.attachment.url)).headers['content-disposition'])).toMatch(/^attachment;/);
  });

  it('is company-scoped, login-only and write-only for uploads', async () => {
    const up = await A.editor.upload('/api/attachments', [{ name: 'p.png', data: PNG }], 'file');
    const id = up.json.attachment.id;
    expect((await B.editor.get(`/api/attachments/${id}`)).status).toBe(404);
    const anon = await new (A.editor.constructor as new (e: Env) => typeof A.editor)(env).get(`/api/attachments/${id}`);
    expect(anon.status).toBe(401);
    expect((await A.viewer.upload('/api/attachments', [{ name: 'p.png', data: PNG }], 'file')).status).toBe(403);
    expect((await A.editor.get('/api/attachments/not-a-uuid')).status).toBe(404);
  });

  it('enforces the CSRF header, an empty-file check and the size and storage limits', async () => {
    const noCsrf = await A.editor.request('POST', '/api/attachments', undefined, { csrf: false });
    expect(noCsrf.status).toBe(403);
    expect((await A.editor.upload('/api/attachments', [{ name: 'e.png', data: '' }], 'file')).status).toBe(400);
    const tooBig = await A.editor.upload('/api/attachments', [{ name: 'big.bin', data: Buffer.alloc(1024 * 1024 + 10) }], 'file');
    expect(tooBig.status).toBe(413);

    // storage cap is 2 MB per company
    const chunk = Buffer.alloc(900 * 1024, 1);
    await B.editor.upload('/api/attachments', [{ name: 'c1.bin', data: chunk }], 'file');
    await B.editor.upload('/api/attachments', [{ name: 'c2.bin', data: chunk }], 'file');
    const over = await B.editor.upload('/api/attachments', [{ name: 'c3.bin', data: chunk }], 'file');
    expect(over.status).toBe(413);
    expect(over.json.error.details.quota).toBe('attachment_storage');
  });

  it('inlines attachment images into HTML exports', async () => {
    const up = await A.editor.upload('/api/attachments', [{ name: 'exp.png', data: PNG }], 'file');
    const doc = (await A.editor.post('/api/documents', { folderId: null, name: 'with-image.md', content: `![shot](${up.json.attachment.url})\n\n![other](/api/attachments/${A.id})` })).json.document;
    const html = (await A.editor.get(`/api/documents/${doc.id}/export?format=html`)).text;
    expect(html).toContain('src="data:image/png;base64,');
    expect(html).not.toContain(`/api/attachments/${up.json.attachment.id}`);
  });
});

describe('embed CSP', () => {
  it('allows only the configured hosts to be framed', async () => {
    const r = await A.editor.get('/api/health');
    const csp = String(r.headers['content-security-policy']);
    expect(csp).toContain('frame-src https://www.youtube.com');
    expect(csp).not.toMatch(/frame-src[^;]*https:(;|$)/);
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
