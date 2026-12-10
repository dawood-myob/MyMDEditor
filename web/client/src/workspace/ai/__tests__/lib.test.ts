import { describe, expect, it, vi } from 'vitest';
import { SseParser } from '../sse';
import { AiStreamError, handleSseEvent, streamChat } from '../stream';
import { parseAssistantText } from '../editProtocol';
import { applyChanges, computeChanges, locateText } from '../changeSet';
import { chatKey, loadChat, saveChat, trimHistory, type ChatMessage } from '../chatStore';

function collect(chunks: string[]) {
  const p = new SseParser();
  const out = chunks.flatMap((c) => p.push(c));
  return [...out, ...p.end()];
}

describe('SseParser', () => {
  const stream = 'event: meta\ndata: {"a":1}\n\nevent: delta\ndata: {"text":"hi"}\n\n';

  it('parses whole events', () => {
    expect(collect([stream])).toEqual([
      { event: 'meta', data: '{"a":1}' },
      { event: 'delta', data: '{"text":"hi"}' },
    ]);
  });

  it('is independent of chunk boundaries (every split point, byte by byte)', () => {
    const whole = collect([stream]);
    for (let i = 0; i <= stream.length; i++) {
      expect(collect([stream.slice(0, i), stream.slice(i)])).toEqual(whole);
    }

    expect(collect(stream.split(''))).toEqual(whole);
  });

  it('joins multi-line data, handles CRLF and ignores comments', () => {
    const events = collect([': keep-alive\r\n', 'event: delta\r\ndata: line1\r\ndata: line2\r\n\r\n']);
    expect(events).toEqual([{ event: 'delta', data: 'line1\nline2' }]);
  });

  it('defaults the event name and flushes an unterminated final event', () => {
    expect(collect(['data: x\n\n', 'data: tail'])).toEqual([
      { event: 'message', data: 'x' },
      { event: 'message', data: 'tail' },
    ]);
  });

  it('strips exactly one leading space of a value', () => {
    expect(collect(['data:  two\n\n'])[0].data).toBe(' two');
  });
});

describe('handleSseEvent', () => {
  it('dispatches meta / delta / done and throws on error events', () => {
    const h = { onMeta: vi.fn(), onDelta: vi.fn(), onDone: vi.fn() };
    expect(handleSseEvent({ event: 'meta', data: '{"provider":"openai","model":"m"}' }, h)).toBe('continue');
    expect(h.onMeta).toHaveBeenCalledWith({ provider: 'openai', model: 'm' });
    handleSseEvent({ event: 'delta', data: '{"text":"abc"}' }, h);
    expect(h.onDelta).toHaveBeenCalledWith('abc');
    expect(handleSseEvent({ event: 'done', data: '{"usage":{"inputTokens":1}}' }, h)).toBe('done');
    expect(h.onDone).toHaveBeenCalledWith({ inputTokens: 1 });
    expect(() => handleSseEvent({ event: 'error', data: '{"code":"ai_auth","message":"bad key"}' }, h)).toThrow(AiStreamError);
  });

  it('reports an answer cut off at the length limit before done', () => {
    const calls: string[] = [];
    const h = { onDelta: vi.fn(), onTruncated: () => calls.push('truncated'), onDone: () => calls.push('done') };
    handleSseEvent({ event: 'done', data: '{"truncated":true}' }, h);
    expect(calls).toEqual(['truncated', 'done']);
    calls.length = 0;
    handleSseEvent({ event: 'done', data: '{}' }, h);
    expect(calls).toEqual(['done']);
  });

  it('ignores malformed JSON and unknown events', () => {
    const h = { onDelta: vi.fn() };
    expect(handleSseEvent({ event: 'delta', data: '{oops' }, h)).toBe('continue');
    expect(handleSseEvent({ event: 'ping', data: '' }, h)).toBe('continue');
    expect(h.onDelta).not.toHaveBeenCalled();
  });
});

function sseResponse(chunks: string[], status = 200) {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      chunks.forEach((ch) => c.enqueue(enc.encode(ch)));
      c.close();
    },
  });
  return new Response(body, { status, headers: { 'content-type': 'text/event-stream' } });
}

describe('streamChat', () => {
  it('sends the required headers and streams deltas', async () => {
    const fetchMock = vi.fn(async () =>
      sseResponse(['event: meta\ndata: {"provider":"openai","model":"gpt"}\n\nevent: del', 'ta\ndata: {"text":"Hel"}\n\nevent: delta\ndata: {"text":"lo"}\n\n', 'event: done\ndata: {}\n\n']),
    );
    vi.stubGlobal('fetch', fetchMock);
    let text = '';
    await streamChat({ messages: [{ role: 'user', content: 'hi' }] }, new AbortController().signal, { onDelta: (t) => (text += t) });
    expect(text).toBe('Hello');
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.credentials).toBe('same-origin');
    expect((init.headers as Record<string, string>)['X-Requested-With']).toBe('mdhub');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    vi.unstubAllGlobals();
  });

  it('turns HTTP errors into ApiError with details and error events into AiStreamError', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ error: { code: 'conflict', message: 'nope', details: { reason: 'ai_not_configured' } } }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      }),
    ));
    await expect(streamChat({ messages: [] }, new AbortController().signal, { onDelta: () => undefined })).rejects.toMatchObject({
      status: 409,
      details: { reason: 'ai_not_configured' },
    });

    vi.stubGlobal('fetch', vi.fn(async () => sseResponse(['event: delta\ndata: {"text":"a"}\n\nevent: error\ndata: {"code":"ai_timeout","message":"slow"}\n\n'])));
    await expect(streamChat({ messages: [] }, new AbortController().signal, { onDelta: () => undefined })).rejects.toMatchObject({ code: 'ai_timeout' });

    vi.stubGlobal('fetch', vi.fn(async () => sseResponse(['event: delta\ndata: {"text":"a"}\n\n'])));
    await expect(streamChat({ messages: [] }, new AbortController().signal, { onDelta: () => undefined })).rejects.toBeInstanceOf(AiStreamError);
    vi.unstubAllGlobals();
  });
});

describe('parseAssistantText', () => {
  it('returns plain text when there is no block', () => {
    expect(parseAssistantText('Just an answer.')).toEqual([{ type: 'text', text: 'Just an answer.' }]);
  });

  it('parses a terminated block with surrounding text', () => {
    const s = parseAssistantText('Here you go.\n<mdhub_edit scope="selection">\nNew text\n</mdhub_edit>\nDone.');
    expect(s).toEqual([
      { type: 'text', text: 'Here you go.\n' },
      { type: 'edit', scope: 'selection', content: 'New text', complete: true, index: 0 },
      { type: 'text', text: '\nDone.' },
    ]);
  });

  it('tolerates an unterminated block and a partial closing tag while streaming', () => {
    const a = parseAssistantText('Ok\n<mdhub_edit scope="document">\n# Title\nBody', { streaming: true });
    expect(a[1]).toMatchObject({ type: 'edit', scope: 'document', content: '# Title\nBody', complete: false });
    const b = parseAssistantText('Ok\n<mdhub_edit scope="document">\n# Title\n</mdhub_ed', { streaming: true });
    expect(b[1]).toMatchObject({ content: '# Title', complete: false });
  });

  it('flags an unterminated block as cut off once streaming has ended', () => {
    const done = parseAssistantText('Ok\n<mdhub_edit scope="document">\n# Title\nBody');
    expect(done[1]).toMatchObject({ type: 'edit', complete: false, cutOff: true, content: '# Title\nBody' });
    const live = parseAssistantText('Ok\n<mdhub_edit scope="document">\n# Title', { streaming: true });
    expect(live[1]).not.toHaveProperty('cutOff');
    expect(parseAssistantText('<mdhub_edit>x</mdhub_edit>')[0]).not.toHaveProperty('cutOff');
  });

  it('hides a half-arrived opening tag while streaming', () => {
    expect(parseAssistantText('Sure.\n<mdhub_ed', { streaming: true })).toEqual([{ type: 'text', text: 'Sure.\n' }]);
  });

  it('parses multiple blocks with increasing indexes', () => {
    const s = parseAssistantText('<mdhub_edit scope="selection">a</mdhub_edit> and <mdhub_edit scope="insert">b</mdhub_edit>');
    const edits = s.filter((x) => x.type === 'edit');
    expect(edits).toMatchObject([{ scope: 'selection', content: 'a', index: 0 }, { scope: 'insert', content: 'b', index: 1 }]);
  });

  it('keeps nested code fences intact, even when they mention the closing tag', () => {
    const body = '# Doc\n```ts\nconst a = 1;\n```\n```html\n</mdhub_edit>\n```\nend';
    const s = parseAssistantText(`<mdhub_edit scope="document">\n${body}\n</mdhub_edit>`);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ type: 'edit', content: body, complete: true });
  });

  it('unwraps a code fence that surrounds the whole block and defaults unknown scopes to insert', () => {
    const s = parseAssistantText('```markdown\n<mdhub_edit scope="whatever">x</mdhub_edit>\n```');
    expect(s).toEqual([{ type: 'edit', scope: 'insert', content: 'x', complete: true, index: 0 }]);
  });
});

describe('computeChanges', () => {
  const check = (a: string, b: string) => {
    const changes = computeChanges(a, b);
    expect(applyChanges(a, changes)).toBe(b);
    return changes;
  };

  it('is empty for identical texts', () => {
    expect(computeChanges('same', 'same')).toEqual([]);
  });

  it('touches only the differing characters', () => {
    const a = '# Title\n\nFirst paragraph.\n\nSecond paragraph.\n';
    const b = '# Title\n\nFirst paragraph, improved.\n\nSecond paragraph.\n';
    const changes = check(a, b);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toEqual({ from: a.indexOf('.\n\nSecond'), to: a.indexOf('.\n\nSecond'), insert: ', improved' });
  });

  it('produces separate hunks for separate edits and keeps unchanged middle lines', () => {
    const a = 'one\ntwo\nthree\nfour\nfive\n';
    const b = 'ONE\ntwo\nthree\nfour\nFIVE\n';
    const changes = check(a, b);
    expect(changes).toHaveLength(2);
    expect(changes[0].to).toBeLessThanOrEqual(3);
    expect(changes[1].from).toBeGreaterThanOrEqual(a.indexOf('five'));
  });

  it('handles insertion, deletion, empty sides and trailing-newline changes', () => {
    check('', 'hello');
    check('hello', '');
    check('a\nb\nc', 'a\nc');
    check('a\nc', 'a\nb\nc');
    check('a\nb', 'a\nb\n');
    check('x\r\ny\r\n', 'x\r\nz\r\n');
  });

  it('round-trips random edits', () => {
    const words = ['alpha', 'beta', 'gamma', '\n', '\n\n', ' ', '# H', 'delta'];
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
    for (let t = 0; t < 60; t++) {
      const gen = () => Array.from({ length: rnd(30) }, () => words[rnd(words.length)]).join('');
      check(gen(), gen());
    }
  });
});

describe('locateText', () => {
  it('prefers the original position, then the nearest occurrence', () => {
    expect(locateText('abc foo xyz foo', 'foo', 4)).toEqual({ from: 4, to: 7 });
    expect(locateText('foo ....... foo ... foo', 'foo', 12)).toEqual({ from: 12, to: 15 });
    expect(locateText('foo --- foo', 'foo', 6)).toEqual({ from: 8, to: 11 });
    expect(locateText('nothing here', 'foo', 0)).toBeNull();
    expect(locateText('abc', '', 0)).toBeNull();
  });
});

describe('chatStore', () => {
  const msg = (i: number, role: 'user' | 'assistant', content = `m${i}`): ChatMessage => ({ id: `id${i}`, role, content, createdAt: i });

  it('keeps only the last 16 turns, starting with a user message', () => {
    const msgs = Array.from({ length: 41 }, (_, i) => msg(i, i % 2 === 0 ? 'user' : 'assistant'));
    const out = trimHistory(msgs);
    expect(out.length).toBeLessThanOrEqual(16);
    expect(out[0].role).toBe('user');
    expect(out.at(-1)?.content).toBe('m40');
  });

  it('drops failed and empty assistant turns and compacts old big proposals', () => {
    const big = `<mdhub_edit scope="document">${'x'.repeat(5000)}</mdhub_edit>`;
    const msgs: ChatMessage[] = [
      msg(0, 'user'), msg(1, 'assistant', big), msg(2, 'user'), { ...msg(3, 'assistant', ''), error: { code: 'ai_upstream', message: 'x' } },
      msg(4, 'user'), msg(5, 'assistant', big), msg(6, 'user'),
    ];
    const out = trimHistory(msgs);
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'user', 'assistant', 'user']);
    expect(out[1].content).toContain('omitted');
    expect(out[4].content).toBe(big);
  });

  it('persists and restores per user + document, capped at 30 messages', () => {
    const key = chatKey('u1', 'doc1');
    expect(key).toBe('mdhub.ai.chat.v1.u1.doc1');
    expect(chatKey('u1', null)).toBe('mdhub.ai.chat.v1.u1.general');
    saveChat(key, Array.from({ length: 45 }, (_, i) => msg(i, i % 2 ? 'assistant' : 'user')));
    const loaded = loadChat(key);
    expect(loaded).toHaveLength(30);
    expect(loaded.at(-1)?.id).toBe('id44');
    expect(loadChat(chatKey('u2', 'doc1'))).toEqual([]);
    saveChat(key, []);
    expect(window.localStorage.getItem(key)).toBeNull();
  });

  it('tolerates corrupt JSON and malformed entries', () => {
    const key = chatKey('u1', 'bad');
    window.localStorage.setItem(key, '{not json');
    expect(loadChat(key)).toEqual([]);
    window.localStorage.setItem(key, JSON.stringify({ a: 1 }));
    expect(loadChat(key)).toEqual([]);
    window.localStorage.setItem(key, JSON.stringify([null, 3, { role: 'system', content: 'x' }, { role: 'user', content: 'ok' }, { role: 'assistant', content: 5 }]));
    expect(loadChat(key).map((m) => m.content)).toEqual(['ok']);
  });
});
