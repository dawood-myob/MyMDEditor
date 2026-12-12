/** How long one AI answer took, as seen by the person waiting for it. */
export interface Timing {
  totalMs: number;
  /** time until the first word appeared; null when nothing arrived */
  firstMs: number | null;
  tokens: number | null;
}

export const formatSeconds = (ms: number): string => `${(Math.max(0, ms) / 1000).toFixed(1)}s`;

/** Adds the timing of a continued run to the earlier one(s) of the same message. */
export function mergeTiming(prev: Timing | undefined, run: Timing): Timing {
  if (!prev) {
    return run;
  }

  return {
    totalMs: prev.totalMs + run.totalMs,
    firstMs: prev.firstMs ?? run.firstMs,
    tokens: prev.tokens === null && run.tokens === null ? null : (prev.tokens ?? 0) + (run.tokens ?? 0),
  };
}

/** e.g. "12.4s · first word 1.1s · 482 tokens" */
export function describeTiming(t: Timing): string {
  const parts = [formatSeconds(t.totalMs)];
  if (t.firstMs !== null) {
    parts.push(`first word ${formatSeconds(t.firstMs)}`);
  }

  if (t.tokens) {
    parts.push(`${t.tokens} tokens`);
  }

  return parts.join(' · ');
}
