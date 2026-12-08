import { useCallback, useSyncExternalStore } from 'react';

const MAX = 12;
const key = (userId: string): string => `cortexa.recent.v1.${userId}`;
const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; value: string[] }>();
const EMPTY: string[] = [];

function read(userId: string): string[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key(userId));
  } catch {
    return EMPTY;
  }

  const hit = cache.get(userId);
  if (hit && hit.raw === raw) return hit.value;
  let value = EMPTY;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) value = parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX);
  } catch {
    /* ignore corrupt data */
  }

  cache.set(userId, { raw, value });
  return value;
}

/** Remembers that the user opened a document (most recent first, no duplicates). */
export function pushRecent(userId: string, documentId: string): void {
  const next = [documentId, ...read(userId).filter((id) => id !== documentId)].slice(0, MAX);
  try {
    localStorage.setItem(key(userId), JSON.stringify(next));
  } catch {
    return;
  }

  listeners.forEach((l) => l());
}

/** Document ids the user opened lately, newest first (kept per browser). */
export function useRecentOpened(userId: string): string[] {
  const subscribe = useCallback((cb: () => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  }, []);
  return useSyncExternalStore(subscribe, () => read(userId), () => EMPTY);
}
