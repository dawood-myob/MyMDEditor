import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { kindOf, sniffMediaMime } from '../src/modules/attachments/service.js';
import { parseRange } from '../src/modules/attachments/routes.js';
import { makeEnv, makeTenant, superadmin, type Client, type Env, type Tenant } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const KB = 1024;

/** An mp3-looking file (ID3 header) whose bytes are a known pattern, so ranges can be verified. */
function mp3(size: number): Buffer {
  const b = Buffer.alloc(size);
  for (let i = 0; i < size; i++) b[i] = i % 251;
  b.write('ID3', 0, 'latin1');
  return b;
}

const ftyp = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp'), Buffer.from(brand), Buffer.alloc(12)]);

let env: Env;
let sa: Client;

beforeAll(async () => {
  env = await makeEnv({ MAX_ATTACHMENT_MB: '1', MAX_ATTACHMENT_STORAGE_MB: '2', CHROMIUM_PATH: '' });
  sa = await superadmin(env);
});
afterAll(() => env.close());

const upload = (c: Client, name: string, data: Buffer | string) => c.upload('/api/attachments', [{ name, data }], 'file');
const companyOf = async (id: string) => (await sa.get('/api/platform/companies')).json.companies.find((c: { id: string }) => c.id === id);

describe('media detection', () => {
  it('recognises audio and video from their bytes', () => {
    expect(sniffMediaMime(mp3(64))).toBe('audio/mpeg');
    expect(sniffMediaMime(Buffer.from([0xff, 0xfb, 0x90, 0x00, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('audio/mpeg');
    expect(sniffMediaMime(Buffer.from('RIFF\u0000\u0000\u0000\u0000WAVEfmt '))).toBe('audio/wav');
    expect(sniffMediaMime(Buffer.from('OggS\u0000\u0002\u0000\u0000\u0000\u0000\u0000\u0000'))).toBe('audio/ogg');
    expect(sniffMediaMime(Buffer.from('fLaC\u0000\u0000\u0000\u0022\u0000\u0000\u0000\u0000'))).toBe('audio/flac');
    expect(sniffMediaMime(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('video/webm');
    expect(sniffMediaMime(ftyp('isom'))).toBe('video/mp4');
    expect(sniffMediaMime(ftyp('M4A '))).toBe('audio/mp4');
  });

  it('never treats images, markup or short files as media', () => {
    expect(sniffMediaMime(PNG)).toBeNull();
    expect(sniffMediaMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(sniffMediaMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(sniffMediaMime(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(sniffMediaMime(Buffer.from('ID3'))).toBeNull();
    expect(sniffMediaMime(ftyp('heic'))).toBeNull();
  });

  it('derives the kind from the stored type', () => {
    expect(kindOf({ kind: 'image', mime: 'image/png' })).toBe('image');
    expect(kindOf({ kind: 'file', mime: 'audio/mpeg' })).toBe('audio');
    expect(kindOf({ kind: 'file', mime: 'video/mp4' })).toBe('video');
    expect(kindOf({ kind: 'file', mime: 'application/octet-stream' })).toBe('file');
  });
});

describe('parseRange', () => {
  it('reads single byte ranges', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=900-', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=0-5000', 1000)).toEqual({ start: 0, end: 999 });
    expect(parseRange('bytes=-5000', 1000)).toEqual({ start: 0, end: 999 });
  });

  it('flags impossible ranges and ignores unsupported ones', () => {
    expect(parseRange('bytes=1000-', 1000)).toBe('unsatisfiable');
    expect(parseRange('bytes=50-10', 1000)).toBe('unsatisfiable');
    expect(parseRange('bytes=-0', 1000)).toBe('unsatisfiable');
    expect(parseRange(undefined, 1000)).toBeNull();
    expect(parseRange('bytes=0-1,5-9', 1000)).toBeNull();
    expect(parseRange('items=0-1', 1000)).toBeNull();
    expect(parseRange('bytes=-', 1000)).toBeNull();
  });
});

describe('audio and video attachments', () => {
  let T: Tenant;
  beforeAll(async () => {
    T = await makeTenant(env, sa, 'media');
  });

  it('plays inline with range support and stays sandboxed', async () => {
    const data = mp3(1000);
    const up = await upload(T.editor, 'song.mp3', data);
    expect(up.status, up.text).toBe(201);
    expect(up.json.attachment.kind).toBe('audio');
    expect(up.json.attachment.mime).toBe('audio/mpeg');

    const full = await T.viewer.get(up.json.attachment.url);
    expect(full.status).toBe(200);
    expect(full.headers['accept-ranges']).toBe('bytes');
    expect(String(full.headers['content-disposition'])).toMatch(/^inline;/);
    expect(String(full.headers['content-security-policy'])).toContain('sandbox');
    expect(full.headers['x-content-type-options']).toBe('nosniff');
    expect(full.body.equals(data)).toBe(true);

    const part = await T.viewer.request('GET', up.json.attachment.url, undefined, { headers: { range: 'bytes=100-199' } });
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 100-199/1000');
    expect(Number(part.headers['content-length'])).toBe(100);
    expect(part.body.equals(data.subarray(100, 200))).toBe(true);

    const tail = await T.viewer.request('GET', up.json.attachment.url, undefined, { headers: { range: 'bytes=-10' } });
    expect(tail.status).toBe(206);
    expect(tail.body.equals(data.subarray(990))).toBe(true);

    const bad = await T.viewer.request('GET', up.json.attachment.url, undefined, { headers: { range: 'bytes=5000-' } });
    expect(bad.status).toBe(416);
    expect(bad.headers['content-range']).toBe('bytes */1000');
  });

  it('classifies mp4 as video and keeps other types download-only without range handling', async () => {
    const video = await upload(T.editor, 'clip.mp4', ftyp('isom'));
    expect(video.json.attachment.kind).toBe('video');
    expect(video.json.attachment.mime).toBe('video/mp4');

    const bin = Buffer.alloc(500, 7);
    const file = await upload(T.editor, 'data.bin', bin);
    expect(file.json.attachment.kind).toBe('file');
    const got = await T.editor.request('GET', file.json.attachment.url, undefined, { headers: { range: 'bytes=0-9' } });
    expect(got.status).toBe(200);
    expect(got.body.length).toBe(500);
    expect(String(got.headers['content-disposition'])).toMatch(/^attachment;/);
  });

  it('does not let a media file pose as something executable', async () => {
    // a script that merely starts with an ID3 tag is still served as audio bytes under a sandboxed CSP, never as html
    const sneaky = await upload(T.editor, 'x.html', Buffer.concat([Buffer.from('ID3'), Buffer.from('<script>alert(1)</script>')]));
    const got = await T.editor.get(sneaky.json.attachment.url);
    expect(got.headers['content-type']).toBe('audio/mpeg');
    expect(got.headers['x-content-type-options']).toBe('nosniff');
    expect(String(got.headers['content-security-policy'])).toContain("default-src 'none'");
  });
});

describe('admin: monitor and delete files', () => {
  let T: Tenant;
  let other: Tenant;
  const ids: string[] = [];

  beforeAll(async () => {
    T = await makeTenant(env, sa, 'files');
    other = await makeTenant(env, sa, 'files-other');
    for (const [name, data] of [
      ['alpha.png', PNG],
      ['beta.bin', Buffer.alloc(300 * KB, 1)],
      ['gamma_report.bin', Buffer.alloc(100 * KB, 2)],
    ] as const) {
      const r = await upload(T.editor, name, data);
      expect(r.status, r.text).toBe(201);
      ids.push(r.json.attachment.id);
    }
  });

  it('lists files with usage, who uploaded them and how many documents use them', async () => {
    await T.editor.post('/api/documents', { folderId: null, name: 'uses-alpha.md', content: `![a](/api/attachments/${ids[0]}/alpha.png)` });
    const r = await T.admin.get('/api/admin/attachments');
    expect(r.status, r.text).toBe(200);
    expect(r.json.total).toBe(3);
    expect(r.json.usage).toMatchObject({ usedBytes: PNG.length + 400 * KB, quotaBytes: 2 * 1024 * KB, quotaCustom: false, fileCount: 3, maxFileBytes: 1024 * KB });
    const alpha = r.json.attachments.find((a: { id: string }) => a.id === ids[0]);
    expect(alpha).toMatchObject({ name: 'alpha.png', kind: 'image', size: PNG.length, createdByName: expect.any(String), references: 1 });
    expect(r.json.attachments.find((a: { id: string }) => a.id === ids[1]).references).toBe(0);
    expect(r.json.attachments[0].url).toMatch(/^\/api\/attachments\//);
  });

  it('sorts, searches and pages', async () => {
    const bySize = (await T.admin.get('/api/admin/attachments?sort=size')).json.attachments.map((a: { name: string }) => a.name);
    expect(bySize).toEqual(['beta.bin', 'gamma_report.bin', 'alpha.png']);
    const byName = (await T.admin.get('/api/admin/attachments?sort=name')).json.attachments.map((a: { name: string }) => a.name);
    expect(byName).toEqual(['alpha.png', 'beta.bin', 'gamma_report.bin']);

    const search = (await T.admin.get('/api/admin/attachments?search=report')).json;
    expect(search.total).toBe(1);
    expect(search.attachments[0].name).toBe('gamma_report.bin');
    // LIKE wildcards in the search text are literal
    expect((await T.admin.get('/api/admin/attachments?search=%25')).json.total).toBe(0);
    expect((await T.admin.get('/api/admin/attachments?search=_')).json.total).toBe(1); // only gamma_report has an underscore

    const page = (await T.admin.get('/api/admin/attachments?sort=name&limit=1&offset=1')).json;
    expect(page.total).toBe(3);
    expect(page.attachments.map((a: { name: string }) => a.name)).toEqual(['beta.bin']);
    expect((await T.admin.get('/api/admin/attachments?limit=0')).status).toBe(400);
    expect((await T.admin.get('/api/admin/attachments?limit=1000')).status).toBe(400);
    expect((await T.admin.get('/api/admin/attachments?sort=bogus')).status).toBe(400);
  });

  it('is only for the company administrator, and only for that company', async () => {
    expect((await T.editor.get('/api/admin/attachments')).status).toBe(403);
    expect((await T.viewer.get('/api/admin/attachments')).status).toBe(403);
    expect((await sa.get('/api/admin/attachments')).status).toBe(403);
    expect((await T.editor.del(`/api/admin/attachments/${ids[1]}`)).status).toBe(403);
    expect((await sa.del(`/api/admin/attachments/${ids[1]}`)).status).toBe(403);

    expect((await other.admin.get('/api/admin/attachments')).json.total).toBe(0);
    expect((await other.admin.del(`/api/admin/attachments/${ids[1]}`)).status).toBe(404);
    expect((await T.admin.get('/api/admin/attachments')).json.total).toBe(3);
    expect((await T.admin.del('/api/admin/attachments/not-a-uuid')).status).toBe(404);
    expect((await T.admin.request('DELETE', `/api/admin/attachments/${ids[1]}`, undefined, { csrf: false })).status).toBe(403);
  });

  it('deleting a file removes it from disk, frees the space and makes its link return 404', async () => {
    const file = path.join(env.ctx.mirror.companyDir(T.id), 'attachments', ids[1]!);
    expect(fs.existsSync(file)).toBe(true);
    const before = (await T.admin.get('/api/admin/attachments')).json.usage.usedBytes;

    expect((await T.admin.del(`/api/admin/attachments/${ids[1]}`)).status).toBe(204);
    expect(fs.existsSync(file)).toBe(false);
    expect((await T.editor.get(`/api/attachments/${ids[1]}`)).status).toBe(404);
    const after = (await T.admin.get('/api/admin/attachments')).json;
    expect(after.usage.usedBytes).toBe(before - 300 * KB);
    expect(after.total).toBe(2);
    expect((await T.admin.del(`/api/admin/attachments/${ids[1]}`)).status).toBe(404);
  });
});

describe('per-company storage limit', () => {
  let T: Tenant;
  beforeAll(async () => {
    T = await makeTenant(env, sa, 'quota');
  });

  it('starts at the server default', async () => {
    const c = await companyOf(T.id);
    expect(c).toMatchObject({ attachmentUsedBytes: 0, attachmentQuotaBytes: 2 * 1024 * KB, attachmentQuotaCustom: false });
  });

  it('can be lowered and raised by the platform administrator and blocks uploads at the limit', async () => {
    expect((await sa.patch(`/api/platform/companies/${T.id}`, { attachmentQuotaMb: 1 })).json.company).toMatchObject({ attachmentQuotaBytes: 1024 * KB, attachmentQuotaCustom: true });
    const a = await upload(T.editor, 'one.bin', Buffer.alloc(600 * KB, 1));
    expect(a.status, a.text).toBe(201);
    const blocked = await upload(T.editor, 'two.bin', Buffer.alloc(600 * KB, 2));
    expect(blocked.status).toBe(413);
    expect(blocked.json.error.details.quota).toBe('attachment_storage');
    expect(blocked.json.error.message).toMatch(/administrator/i);
    expect((await companyOf(T.id)).attachmentUsedBytes).toBe(600 * KB);

    // raising the limit lets the same upload through
    await sa.patch(`/api/platform/companies/${T.id}`, { attachmentQuotaMb: 5 });
    expect((await upload(T.editor, 'two.bin', Buffer.alloc(600 * KB, 2))).status).toBe(201);
  });

  it('allows a limit below current usage: uploads stop until files are deleted', async () => {
    await sa.patch(`/api/platform/companies/${T.id}`, { attachmentQuotaMb: 1 });
    const list = (await T.admin.get('/api/admin/attachments')).json;
    expect(list.usage.usedBytes).toBeGreaterThan(list.usage.quotaBytes);
    expect((await upload(T.editor, 'three.bin', Buffer.alloc(10, 3))).status).toBe(413);

    await T.admin.del(`/api/admin/attachments/${list.attachments[0].id}`);
    expect((await upload(T.editor, 'three.bin', Buffer.alloc(10, 3))).status).toBe(201);
  });

  it('can be 0 (no uploads) and can go back to the default with null', async () => {
    await sa.patch(`/api/platform/companies/${T.id}`, { attachmentQuotaMb: 0 });
    expect((await upload(T.editor, 'x.bin', Buffer.alloc(10, 3))).status).toBe(413);
    const reset = (await sa.patch(`/api/platform/companies/${T.id}`, { attachmentQuotaMb: null })).json.company;
    expect(reset).toMatchObject({ attachmentQuotaBytes: 2 * 1024 * KB, attachmentQuotaCustom: false });
    expect((await upload(T.editor, 'x.bin', Buffer.alloc(10, 3))).status).toBe(201);
  });

  it('rejects invalid values and other roles, and leaves other settings untouched by a quota change', async () => {
    for (const bad of [-1, 'lots', 1e12, {}, true]) {
      expect((await sa.patch(`/api/platform/companies/${T.id}`, { attachmentQuotaMb: bad })).status, String(bad)).toBe(400);
    }

    expect((await T.admin.patch(`/api/platform/companies/${T.id}`, { attachmentQuotaMb: 999 })).status).toBe(403);
    expect((await companyOf(T.id)).attachmentQuotaCustom).toBe(false);

    const before = await companyOf(T.id);
    const after = (await sa.patch(`/api/platform/companies/${T.id}`, { attachmentQuotaMb: 3 })).json.company;
    expect(after).toMatchObject({ name: before.name, disabled: before.disabled, sharedAiAllowed: before.sharedAiAllowed });
    expect(after.attachmentQuotaBytes).toBe(3 * 1024 * KB);
  });

  it('applies to each company independently', async () => {
    const T2 = await makeTenant(env, sa, 'quota-2');
    await sa.patch(`/api/platform/companies/${T.id}`, { attachmentQuotaMb: 0 });
    expect((await companyOf(T2.id)).attachmentQuotaCustom).toBe(false);
    expect((await upload(T2.editor, 'ok.bin', Buffer.alloc(10, 1))).status).toBe(201);
  });
});
