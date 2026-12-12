import { beforeEach, describe, expect, it } from 'vitest';
import { loadChat } from '../chatStore';
import { describeTiming, formatSeconds, mergeTiming } from '../timing';

beforeEach(() => localStorage.clear());

describe('AI answer timing', () => {
  it('formats seconds with one decimal', () => {
    expect(formatSeconds(12_345)).toBe('12.3s');
    expect(formatSeconds(-5)).toBe('0.0s');
  });

  it('describes total, first word and tokens', () => {
    expect(describeTiming({ totalMs: 12_400, firstMs: 1100, tokens: 482 })).toBe('12.4s · first word 1.1s · 482 tokens');
    expect(describeTiming({ totalMs: 3000, firstMs: null, tokens: null })).toBe('3.0s');
  });

  it('adds up the runs of a continued answer and keeps the first word of the first run', () => {
    const a = { totalMs: 1000, firstMs: 400, tokens: 10 };
    expect(mergeTiming(undefined, a)).toEqual(a);
    expect(mergeTiming(a, { totalMs: 2000, firstMs: 900, tokens: null })).toEqual({ totalMs: 3000, firstMs: 400, tokens: 10 });
    expect(mergeTiming({ totalMs: 1, firstMs: null, tokens: null }, { totalMs: 1, firstMs: 1, tokens: null })).toEqual({ totalMs: 2, firstMs: 1, tokens: null });
  });

  it('survives storage: valid timing is kept, garbage is dropped', () => {
    localStorage.setItem(
      'k',
      JSON.stringify([
        { id: 'a', role: 'assistant', content: 'hi', createdAt: 1, timing: { totalMs: 5000, firstMs: 'x', tokens: 7 } },
        { id: 'b', role: 'assistant', content: 'hi', createdAt: 1, timing: { totalMs: 'soon' } },
      ]),
    );
    const [ok, bad] = loadChat('k');
    expect(ok?.timing).toEqual({ totalMs: 5000, firstMs: null, tokens: 7 });
    expect(bad?.timing).toBeUndefined();
  });
});
