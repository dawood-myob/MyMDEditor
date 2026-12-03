import { errors } from '../../lib/errors.js';

export const SCOPES = ['docs:read', 'docs:write', 'docs:delete'] as const;
export type Scope = (typeof SCOPES)[number];

export const SCOPE_INFO: Record<Scope, string> = {
  'docs:read': 'Read the folder tree, documents, versions and search',
  'docs:write': 'Create and edit documents and folders, rename and move them, snapshot and restore versions',
  'docs:delete': 'Delete documents and folders',
};

export const isScope = (v: unknown): v is Scope => typeof v === 'string' && (SCOPES as readonly string[]).includes(v);

/** Validates a scope list; write and delete access always include read so a client can see what it changes. */
export function normaliseScopes(input: unknown): Scope[] {
  if (!Array.isArray(input) || input.length === 0) throw errors.validation('Choose at least one scope', { field: 'scopes' });
  const set = new Set<Scope>();
  for (const s of input) {
    if (!isScope(s)) throw errors.validation(`Unknown scope: ${String(s).slice(0, 40)}`, { field: 'scopes' });
    set.add(s);
  }
  if (set.has('docs:write') || set.has('docs:delete')) set.add('docs:read');
  return SCOPES.filter((s) => set.has(s));
}

export function parseStoredScopes(json: string): Scope[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter(isScope) : [];
  } catch {
    return [];
  }
}
