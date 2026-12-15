import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chatKey, loadChat, saveChat, type ChatMessage } from '../chatStore';
import { handleSseEvent, parseWebSources } from '../stream';

describe('web events in the chat stream', () => {
  it('reports what the server is doing before the model answers', () => {
    const onWeb = vi.fn();
    const onDelta = vi.fn();
    expect(handleSseEvent({ event: 'web', data: '{"reading":2,"searching":true}' }, { onWeb, onDelta })).toBe('continue');
    expect(onWeb).toHaveBeenCalledWith({ reading: 2, searching: true });
    handleSseEvent({ event: 'web', data: '{"reading":"x"}' }, { onWeb, onDelta });
    expect(onWeb).toHaveBeenLastCalledWith({ reading: 0, searching: false });
  });

  it('passes the sources on and ignores the events when nobody listens (older callers)', () => {
    const onSources = vi.fn();
    const data = '{"sources":[{"kind":"page","title":"T","url":"https://a.example/"}],"failures":[],"query":null}';
    expect(handleSseEvent({ event: 'sources', data }, { onSources, onDelta: vi.fn() })).toBe('continue');
    expect(onSources).toHaveBeenCalledWith({ sources: [{ kind: 'page', title: 'T', url: 'https://a.example/' }], failures: [], query: null });
    expect(handleSseEvent({ event: 'sources', data }, { onDelta: vi.fn() })).toBe('continue');
    expect(handleSseEvent({ event: 'web', data: '{}' }, { onDelta: vi.fn() })).toBe('continue');
  });
});

describe('parseWebSources', () => {
  it('keeps only http(s) links, fills missing titles and drops malformed entries', () => {
    const out = parseWebSources({
      sources: [
        { kind: 'search', title: 'Astro', url: 'https://astro.build/' },
        { kind: 'weird', title: '', url: 'http://plain.example/' },
        { kind: 'page', title: 'x', url: 'javascript:alert(1)' },
        { kind: 'page', title: 'x', url: 'data:text/html,hi' },
        { kind: 'page', title: 'x' },
        null,
        'text',
      ],
      failures: [{ url: 'u', reason: 'r' }, { url: 'u' }, 5],
      query: '',
    });
    expect(out).toEqual({
      sources: [
        { kind: 'search', title: 'Astro', url: 'https://astro.build/' },
        { kind: 'page', title: 'http://plain.example/', url: 'http://plain.example/' },
      ],
      failures: [{ url: 'u', reason: 'r' }],
      query: null,
    });
  });

  it('survives garbage', () => {
    for (const v of [null, undefined, 1, 'x', [], { sources: 'no', failures: {} }]) {
      expect(parseWebSources(v)).toEqual({ sources: [], failures: [], query: null });
    }
  });
});

describe('web sources in the saved conversation', () => {
  beforeEach(() => localStorage.clear());
  const key = chatKey('u1', 'd1');
  const msg = (over: Partial<ChatMessage>): ChatMessage => ({ id: 'a', role: 'assistant', content: 'Hi', createdAt: 1, ...over });

  it('round-trips sources and failures but never the transient activity', () => {
    saveChat(key, [
      msg({
        web: { sources: [{ kind: 'page', title: 'T', url: 'https://a.example/' }], failures: [{ url: 'web search', reason: 'quota' }], query: 'q' },
        webActivity: { reading: 1, searching: false },
      }),
    ]);
    const [m] = loadChat(key);
    expect(m.web).toEqual({ sources: [{ kind: 'page', title: 'T', url: 'https://a.example/' }], failures: [{ url: 'web search', reason: 'quota' }], query: 'q' });
    expect(m).not.toHaveProperty('webActivity');
  });

  it('drops tampered or unsafe stored values', () => {
    localStorage.setItem(
      key,
      JSON.stringify([
        { id: 'a', role: 'assistant', content: 'x', createdAt: 1, web: { sources: [{ url: 'javascript:alert(1)', title: 't' }], failures: [], query: null } },
        { id: 'b', role: 'assistant', content: 'y', createdAt: 2, web: 'nope' },
        { id: 'c', role: 'assistant', content: 'z', createdAt: 3, web: { sources: [{ url: 'https://ok.example/', title: 5 }] } },
      ]),
    );
    const [a, b, c] = loadChat(key);
    expect(a).not.toHaveProperty('web');
    expect(b).not.toHaveProperty('web');
    expect(c.web).toEqual({ sources: [{ kind: 'page', title: 'https://ok.example/', url: 'https://ok.example/' }], failures: [], query: null });
  });
});
