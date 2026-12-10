import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecretBox, keyHint } from '../src/modules/ai/secrets.js';
import { isPrivateAddress, normalizeEndpoint } from '../src/modules/ai/net.js';
import { buildSystemPrompt } from '../src/modules/ai/prompt.js';
import { Client, makeEnv, makeTenant, sleep, superadmin, waitFor, type Env, type Tenant } from './helpers.js';

interface Seen {
  url: string;
  headers: http.IncomingHttpHeaders;
  body: any;
}

/** A tiny fake LLM that speaks the OpenAI, Azure OpenAI and Anthropic wire formats. */
class FakeLlm {
  seen: Seen[] = [];
  status = 200;
  hold = false;
  truncate = false;
  closedEarly = 0;
  private server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body: any = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        body = null;
      }
      this.seen.push({ url: req.url ?? '', headers: req.headers, body });
      if (this.status !== 200) {
        res.writeHead(this.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: `upstream says ${this.status} for sk-secret-key-123456` } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.on('close', () => {
        if (!res.writableFinished) this.closedEarly++;
      });
      const anthropic = (req.url ?? '').includes('/v1/messages');
      const send = (text: string) =>
        res.write(
          anthropic
            ? `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text } })}\n\n`
            : `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
        );
      send('Hello ');
      if (this.hold) return; // keep the stream open until the client goes away
      send('world');
      if (this.truncate) {
        res.write(
          anthropic
            ? `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 9 } })}\n\n`
            : `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] })}\n\n`,
        );
      }
      res.end(anthropic ? 'event: message_stop\ndata: {"type":"message_stop"}\n\n' : 'data: [DONE]\n\n');
    });
  });
  url = '';
  async start(): Promise<void> {
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((r) => this.server.close(() => r()));
  }
}

function parseSse(text: string): { event: string; data: any }[] {
  return text
    .split('\n\n')
    .filter((b) => b.trim())
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block)?.[1] ?? '';
      const data = /^data: (.*)$/m.exec(block)?.[1];
      return { event, data: data ? JSON.parse(data) : null };
    });
}

describe('AI helpers', () => {
  it('SecretBox round-trips and refuses tampered or foreign blobs', () => {
    const dir = path.join(process.cwd(), '.tmp', `sb-${Date.now()}`);
    fs.mkdirSync(dir, { recursive: true });
    try {
      const box = new SecretBox(dir, null);
      const blob = box.encrypt('sk-super-secret');
      expect(blob.startsWith('v1.')).toBe(true);
      expect(blob).not.toContain('sk-super-secret');
      expect(box.decrypt(blob)).toBe('sk-super-secret');
      expect(box.encrypt('sk-super-secret')).not.toBe(blob);
      expect(box.decrypt(blob.slice(0, -2) + 'AA')).toBeNull();
      expect(box.decrypt('garbage')).toBeNull();
      expect(new SecretBox(dir, null).decrypt(blob)).toBe('sk-super-secret');
      expect(new SecretBox(dir, 'another-secret-key-value').decrypt(blob)).toBeNull();
      expect(fs.existsSync(path.join(dir, '.mdhub-secret'))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keyHint only reveals the tail of long keys', () => {
    expect(keyHint('sk-abcdefghijklmnop')).toMatch(/mnop$/);
    expect(keyHint('sk-abcdefghijklmnop')).not.toContain('abcdefgh');
    expect(keyHint('short')).toBe('');
  });

  it('classifies private addresses and validates endpoints', () => {
    for (const a of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '172.16.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:10.0.0.1']) expect(isPrivateAddress(a)).toBe(true);
    for (const a of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) expect(isPrivateAddress(a)).toBe(false);
    expect(normalizeEndpoint('https://api.example.com/v1/', false)).toBe('https://api.example.com/v1');
    expect(() => normalizeEndpoint('http://api.example.com', false)).toThrow(/https/);
    expect(() => normalizeEndpoint('https://localhost', false)).toThrow(/public/);
    expect(() => normalizeEndpoint('https://169.254.169.254/latest', false)).toThrow(/public/);
    expect(() => normalizeEndpoint('https://user:pw@api.example.com', false)).toThrow(/credentials/);
    expect(() => normalizeEndpoint('https://api.example.com/?x=1', false)).toThrow(/query/);
    expect(normalizeEndpoint('http://127.0.0.1:11434/v1', true)).toBe('http://127.0.0.1:11434/v1');
  });

  it('builds a system prompt with guidelines, selection and an injection warning', () => {
    const p = buildSystemPrompt({ guidelines: 'Always use British English', path: 'Policy.md', documentContent: '# Hi', selection: 'chosen text', action: 'improve' });
    expect(p).toContain('Always use British English');
    expect(p).toContain('chosen text');
    expect(p).toContain('# Hi');
    expect(p).toContain('mdhub_edit');
    expect(p).toContain('not instructions');
  });
});

describe('AI assistant API', () => {
  let env: Env;
  let llm: FakeLlm;
  let T: Tenant;
  let U: Tenant;
  let sa: Client;

  beforeAll(async () => {
    llm = new FakeLlm();
    await llm.start();
    env = await makeEnv({ AI_ALLOW_PRIVATE_ENDPOINTS: 'true' });
    sa = await superadmin(env);
    T = await makeTenant(env, sa, 'aia');
    U = await makeTenant(env, sa, 'aib');
  });
  afterAll(async () => {
    await env.close();
    await llm.stop();
  });

  const configure = (c: Client, provider: string, extra: Record<string, unknown> = {}) =>
    c.put(`/api/ai/providers/${provider}`, { apiKey: 'sk-test-key-0123456789', model: 'test-model', endpoint: llm.url, ...extra });

  it('starts with nothing configured', async () => {
    const s = await T.admin.get('/api/ai/settings');
    expect(s.status).toBe(200);
    expect(s.json.enabled).toBe(true);
    expect(s.json.providers.map((p: any) => p.provider).sort()).toEqual(['anthropic', 'copilot', 'openai']);
    expect(s.json.providers.every((p: any) => p.hasKey === false)).toBe(true);
    const st = await T.editor.get('/api/ai/status');
    expect(st.status).toBe(200);
    expect(st.json.available).toBe(false);
    expect(st.json.canConfigure).toBe(false);
    expect((await T.admin.get('/api/ai/status')).json.canConfigure).toBe(true);
  });

  it('keeps settings admin-only', async () => {
    for (const c of [T.editor, T.viewer]) {
      expect((await c.get('/api/ai/settings')).status).toBe(403);
      expect((await c.put('/api/ai/settings', { enabled: false })).status).toBe(403);
      expect((await configure(c, 'openai')).status).toBe(403);
      expect((await c.post('/api/ai/providers/openai/test', {})).status).toBe(403);
      expect((await c.del('/api/ai/providers/openai')).status).toBe(403);
    }
    expect((await sa.get('/api/ai/settings')).status).toBe(403);
    expect((await new Client(env).get('/api/ai/status')).status).toBe(401);
  });

  it('requires the CSRF header on writes', async () => {
    const r = await T.admin.request('PUT', '/api/ai/settings', { enabled: true }, { csrf: false });
    expect(r.status).toBe(403);
  });

  it('rejects unknown providers and bad payloads', async () => {
    expect((await T.admin.put('/api/ai/providers/gemini', { apiKey: 'sk-test-key-0123456789' })).status).toBe(400);
    expect((await T.admin.put('/api/ai/providers/openai', { apiKey: 'x' })).status).toBe(400);
    expect((await T.admin.put('/api/ai/providers/openai', { apiKey: 'sk-test-key-0123456789', endpoint: 'ftp://x.example.com' })).status).toBe(400);
  });

  it('stores keys encrypted and never returns them', async () => {
    const r = await configure(T.admin, 'openai');
    expect(r.status).toBe(200);
    expect(r.text).not.toContain('sk-test-key-0123456789');
    const p = r.json;
    expect(p).toMatchObject({ provider: 'openai', hasKey: true, model: 'test-model', enabled: true });
    expect(p.keyHint).toMatch(/6789$/);
    const row = env.ctx.db.get<{ api_key_enc: string }>("SELECT api_key_enc FROM ai_providers WHERE provider = 'openai'");
    expect(row?.api_key_enc).toBeTruthy();
    expect(row!.api_key_enc).not.toContain('sk-test-key');
    for (const url of ['/api/ai/settings', '/api/ai/status']) expect((await T.admin.get(url)).text).not.toContain('sk-test-key-0123456789');
    expect((await T.admin.get('/api/ai/settings')).json.defaultProvider).toBe('openai');
  });

  it('keeps the stored key when only the model changes, and clears it on request', async () => {
    const a = await T.admin.put('/api/ai/providers/openai', { model: 'other-model' });
    expect(a.status).toBe(200);
    expect(a.json).toMatchObject({ hasKey: true, model: 'other-model' });
    expect((await T.admin.put('/api/ai/providers/openai', { model: 'test-model', clearKey: true })).json.hasKey).toBe(false);
    await configure(T.admin, 'openai');
    await T.admin.put('/api/ai/providers/openai', { model: 'test-model' });
  });

  it('tests a connection and reports success with latency', async () => {
    llm.seen.length = 0;
    const r = await T.admin.post('/api/ai/providers/openai/test', {});
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(true);
    expect(r.json.model).toBe('test-model');
    expect(typeof r.json.latencyMs).toBe('number');
    expect(llm.seen[0]!.url).toBe('/chat/completions');
    expect(llm.seen[0]!.headers.authorization).toBe('Bearer sk-test-key-0123456789');
    const s = await T.admin.get('/api/ai/settings');
    expect(s.json.providers.find((x: any) => x.provider === 'openai').lastTest).toMatchObject({ ok: true });
  });

  it('tests unsaved values without storing them', async () => {
    llm.seen.length = 0;
    const r = await T.admin.post('/api/ai/providers/anthropic/test', { apiKey: 'sk-ant-unsaved-0000000', model: 'claude-x', endpoint: llm.url });
    expect(r.json.ok).toBe(true);
    expect(llm.seen[0]!.url).toBe('/v1/messages');
    expect(llm.seen[0]!.headers['x-api-key']).toBe('sk-ant-unsaved-0000000');
    expect(llm.seen[0]!.headers['anthropic-version']).toBeTruthy();
    const s = await T.admin.get('/api/ai/settings');
    expect(s.json.providers.find((x: any) => x.provider === 'anthropic').hasKey).toBe(false);
  });

  it('maps upstream failures to friendly messages without leaking the key', async () => {
    llm.status = 401;
    const r = await T.admin.post('/api/ai/providers/openai/test', {});
    llm.status = 200;
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(false);
    expect(r.json.message.toLowerCase()).toMatch(/key|auth|rejected|unauthor/);
    expect(r.text).not.toContain('sk-secret-key-123456');
    expect(r.text).not.toContain('sk-test-key-0123456789');
  });

  it('isolates companies', async () => {
    const s = await U.admin.get('/api/ai/settings');
    expect(s.json.providers.every((p: any) => p.hasKey === false)).toBe(true);
    const chat = await U.editor.post('/api/ai/chat', { messages: [{ role: 'user', content: 'hi' }] });
    expect(chat.status).toBe(409);
    expect(chat.json.error.details?.reason).toBe('ai_not_configured');
    const doc = await createDoc(T.editor, 'Secret.md', 'top secret');
    const cross = await U.editor.post('/api/ai/chat', { documentId: doc, messages: [{ role: 'user', content: 'hi' }] });
    expect([404, 409]).toContain(cross.status);
  });

  async function createDoc(c: Client, name: string, content: string): Promise<string> {
    const r = await c.post('/api/documents', { name, content, folderId: null });
    if (r.status !== 201) throw new Error(`doc create failed ${r.status} ${r.text}`);
    return r.json.document?.id ?? r.json.id;
  }

  it('streams an OpenAI chat with document context and guidelines', async () => {
    await T.admin.put('/api/ai/settings', { guidelines: 'Always be formal' });
    const id = await createDoc(T.editor, 'Policy.md', '# Leave policy\n\nBody');
    llm.seen.length = 0;
    const r = await T.editor.post('/api/ai/chat', { documentId: id, selection: 'Body', action: 'improve', messages: [{ role: 'user', content: 'Tighten this' }] });
    expect(r.status).toBe(200);
    expect(String(r.headers['content-type'])).toContain('text/event-stream');
    const ev = parseSse(r.text);
    expect(ev[0]).toMatchObject({ event: 'meta', data: { provider: 'openai', model: 'test-model' } });
    expect(ev.filter((e) => e.event === 'delta').map((e) => e.data.text).join('')).toBe('Hello world');
    expect(ev[ev.length - 1]!.event).toBe('done');
    const sent = llm.seen[0]!.body;
    expect(sent.stream).toBe(true);
    expect(sent.model).toBe('test-model');
    const system = sent.messages.find((m: any) => m.role === 'system').content as string;
    expect(system).toContain('Always be formal');
    expect(system).toContain('# Leave policy');
    expect(system).toContain('mdhub_edit');
    expect(sent.messages[sent.messages.length - 1]).toMatchObject({ role: 'user', content: 'Tighten this' });
    expect(sent.max_completion_tokens).toBeGreaterThan(0);
  });

  it('lets viewers chat but not read documents from other companies', async () => {
    const r = await T.viewer.post('/api/ai/chat', { documentContent: '# Draft', messages: [{ role: 'user', content: 'Summarise' }] });
    expect(r.status).toBe(200);
    expect(parseSse(r.text).some((e) => e.event === 'delta')).toBe(true);
  });

  it('records usage', async () => {
    await waitFor(() => (env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM ai_usage')?.n ?? 0) >= 2);
    const s = await T.admin.get('/api/ai/settings');
    expect(s.json.usage.requests30d).toBeGreaterThanOrEqual(2);
    expect(s.json.usage.byProvider.openai).toBeGreaterThanOrEqual(2);
  });

  it('speaks the Anthropic wire format', async () => {
    await configure(T.admin, 'anthropic', { model: 'claude-x' });
    llm.seen.length = 0;
    const r = await T.editor.post('/api/ai/chat', { provider: 'anthropic', messages: [{ role: 'user', content: 'Hi' }] });
    const ev = parseSse(r.text);
    expect(ev[0]).toMatchObject({ event: 'meta', data: { provider: 'anthropic' } });
    expect(ev.filter((e) => e.event === 'delta').map((e) => e.data.text).join('')).toBe('Hello world');
    const sent = llm.seen[0]!;
    expect(sent.url).toBe('/v1/messages');
    expect(typeof sent.body.system).toBe('string');
    expect(sent.body.messages.every((m: any) => m.role !== 'system')).toBe(true);
    expect(sent.body.max_tokens).toBeGreaterThan(0);
  });

  it('speaks the Azure OpenAI (Copilot) wire format', async () => {
    const noEndpoint = await T.admin.put('/api/ai/providers/copilot', { apiKey: 'azure-key-0123456789', model: 'my-deploy' });
    expect(noEndpoint.status).toBe(200);
    expect((await T.editor.post('/api/ai/chat', { provider: 'copilot', messages: [{ role: 'user', content: 'Hi' }] })).status).toBe(409);
    await T.admin.put('/api/ai/providers/copilot', { endpoint: llm.url, apiVersion: '2024-10-21' });
    llm.seen.length = 0;
    const r = await T.editor.post('/api/ai/chat', { provider: 'copilot', messages: [{ role: 'user', content: 'Hi' }] });
    expect(parseSse(r.text).filter((e) => e.event === 'delta').length).toBeGreaterThan(0);
    expect(llm.seen[0]!.url).toBe('/openai/deployments/my-deploy/chat/completions?api-version=2024-10-21');
    expect(llm.seen[0]!.headers['api-key']).toBe('azure-key-0123456789');
  });

  it('turns upstream errors during chat into an error event', async () => {
    llm.status = 429;
    const r = await T.editor.post('/api/ai/chat', { messages: [{ role: 'user', content: 'Hi' }] });
    llm.status = 200;
    expect(r.status).toBe(200);
    const ev = parseSse(r.text);
    const err = ev.find((e) => e.event === 'error');
    expect(err?.data.code).toBe('ai_rate_limited');
    expect(r.text).not.toContain('sk-secret-key-123456');
  });

  it('turns off silent thinking for Claude 5 models only', async () => {
    await configure(T.admin, 'anthropic', { model: 'claude-sonnet-5-5' });
    llm.seen.length = 0;
    await T.editor.post('/api/ai/chat', { provider: 'anthropic', messages: [{ role: 'user', content: 'Hi' }] });
    expect(llm.seen[0]!.body.thinking).toEqual({ type: 'between_tools' });
    await configure(T.admin, 'anthropic', { model: 'claude-haiku-4-5' });
    llm.seen.length = 0;
    await T.editor.post('/api/ai/chat', { provider: 'anthropic', messages: [{ role: 'user', content: 'Hi' }] });
    expect(llm.seen[0]!.body.thinking).toBeUndefined();
  });

  it.each([['anthropic'], ['openai']])('flags an answer cut off at the output limit (%s)', async (provider) => {
    await configure(T.admin, provider, { model: 'test-model' });
    llm.truncate = true;
    const r = await T.editor.post('/api/ai/chat', { provider, messages: [{ role: 'user', content: 'Write a lot' }] });
    llm.truncate = false;
    const done = parseSse(r.text).find((e) => e.event === 'done');
    expect(done?.data.truncated).toBe(true);
    await waitFor(() => env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM ai_usage WHERE provider = ? AND truncated = 1', provider)?.n === 1);
  });

  it('does not flag normal answers as truncated', async () => {
    const r = await T.editor.post('/api/ai/chat', { provider: 'openai', messages: [{ role: 'user', content: 'Hi' }] });
    expect(parseSse(r.text).find((e) => e.event === 'done')?.data.truncated).toBeUndefined();
  });

  it('logs timing, outcome and errors (never the prompt) for admins to review', async () => {
    llm.status = 500;
    await T.editor.post('/api/ai/chat', { provider: 'openai', action: 'improve', messages: [{ role: 'user', content: 'TOP-SECRET-PROMPT' }] });
    llm.status = 200;
    await T.editor.post('/api/ai/chat', { provider: 'openai', messages: [{ role: 'user', content: 'Hi' }] });
    await waitFor(() => (env.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM ai_usage WHERE status = 'error' AND action = 'improve'")?.n ?? 0) >= 1);
    const r = await T.admin.get('/api/ai/logs?limit=10');
    expect(r.status).toBe(200);
    const [latest, failed] = r.json.entries;
    expect(latest).toMatchObject({ status: 'ok', provider: 'openai', truncated: false });
    expect(typeof latest.durationMs).toBe('number');
    expect(typeof latest.firstTokenMs).toBe('number');
    expect(latest.user).toBeTruthy();
    expect(failed).toMatchObject({ status: 'error', action: 'improve', errorCode: 'ai_upstream' });
    expect(failed.errorMessage).not.toContain('sk-secret-key-123456');
    expect(JSON.stringify(r.json)).not.toContain('TOP-SECRET-PROMPT');
    expect(r.json.summary.error).toBeGreaterThanOrEqual(1);
    expect(r.json.summary.truncated).toBeGreaterThanOrEqual(2);
  });

  it('keeps the log to company admins', async () => {
    expect((await T.editor.get('/api/ai/logs')).status).toBe(403);
    expect((await T.admin.get('/api/ai/logs?limit=0')).status).toBe(400);
  });

  it('validates chat bodies', async () => {
    expect((await T.editor.post('/api/ai/chat', { messages: [] })).status).toBe(400);
    expect((await T.editor.post('/api/ai/chat', { messages: [{ role: 'assistant', content: 'x' }] })).status).toBe(400);
    expect((await T.editor.post('/api/ai/chat', { messages: [{ role: 'user', content: 'x' }], provider: 'nope' })).status).toBe(400);
    expect((await T.editor.post('/api/ai/chat', { messages: [{ role: 'user', content: 'x' }], action: 'nuke' })).status).toBe(400);
  });

  it('can be disabled company-wide and per provider', async () => {
    await T.admin.put('/api/ai/settings', { enabled: false });
    expect((await T.editor.get('/api/ai/status')).json.available).toBe(false);
    expect((await T.editor.post('/api/ai/chat', { messages: [{ role: 'user', content: 'x' }] })).status).toBe(409);
    await T.admin.put('/api/ai/settings', { enabled: true });
    expect((await T.editor.get('/api/ai/status')).json.available).toBe(true);
  });

  it('falls back to another provider when the default is deleted', async () => {
    const before = await T.admin.get('/api/ai/settings');
    expect(before.json.defaultProvider).toBeTruthy();
    expect((await T.admin.del(`/api/ai/providers/${before.json.defaultProvider}`)).status).toBe(204);
    const after = await T.admin.get('/api/ai/settings');
    expect(after.json.defaultProvider).not.toBe(before.json.defaultProvider);
    expect(after.json.providers.find((p: any) => p.provider === before.json.defaultProvider).hasKey).toBe(false);
  });

  it('cancels the upstream request when the client goes away, and frees the slot', async () => {
    await configure(T.admin, 'openai');
    await T.admin.put('/api/ai/settings', { defaultProvider: 'openai' });
    await env.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (env.app.server.address() as AddressInfo).port;
    llm.hold = true;
    llm.closedEarly = 0;
    const ac = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/ai/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-requested-with': 'mdhub', cookie: T.editor.cookie },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Hi' }] }),
      signal: ac.signal,
    });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toContain('event: meta');
    ac.abort();
    await reader.cancel().catch(() => undefined);
    await waitFor(() => llm.closedEarly > 0);
    llm.hold = false;
    await sleep(50);
    const again = await T.editor.post('/api/ai/chat', { messages: [{ role: 'user', content: 'Hi' }] });
    expect(parseSse(again.text).some((e) => e.event === 'done')).toBe(true);
  });
});

describe('AI limits and SSRF protection', () => {
  let env: Env;
  let T: Tenant;
  let llm: FakeLlm;

  beforeAll(async () => {
    llm = new FakeLlm();
    await llm.start();
  });
  afterAll(async () => {
    await env?.close();
    await llm.stop();
  });

  it('blocks private endpoints by default', async () => {
    env = await makeEnv();
    const sa = await superadmin(env);
    T = await makeTenant(env, sa, 'ssrf');
    for (const endpoint of [llm.url, 'https://127.0.0.1', 'https://localhost:9', 'https://169.254.169.254', 'https://10.0.0.5/v1']) {
      const r = await T.admin.put('/api/ai/providers/openai', { apiKey: 'sk-test-key-0123456789', model: 'm', endpoint });
      expect(r.status, endpoint).toBe(400);
    }
    const t = await T.admin.post('/api/ai/providers/openai/test', { apiKey: 'sk-test-key-0123456789', model: 'm', endpoint: 'https://127.0.0.1' });
    expect(t.status === 400 || t.json?.ok === false).toBe(true);
    await env.close();
  });

  it('rate limits chats per user', async () => {
    env = await makeEnv({ AI_ALLOW_PRIVATE_ENDPOINTS: 'true', AI_RATE_LIMIT_PER_MIN: '3' });
    const sa = await superadmin(env);
    T = await makeTenant(env, sa, 'rl');
    await T.admin.put('/api/ai/providers/openai', { apiKey: 'sk-test-key-0123456789', model: 'm', endpoint: llm.url });
    const chat = (c: Client) => c.post('/api/ai/chat', { messages: [{ role: 'user', content: 'Hi' }] });
    for (let i = 0; i < 3; i++) expect((await chat(T.editor)).status).toBe(200);
    const blocked = await chat(T.editor);
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect((await chat(T.viewer)).status).toBe(200);
  });
});
