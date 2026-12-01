import { computeChanges, locateText, type TextChange } from './changeSet';
import type { EditScope } from './editProtocol';
import type { MessageContext } from './chatStore';

export interface EditInput { scope: EditScope; content: string }

export interface ApplyEnv {
  /** current document text */
  doc: string;
  /** current editor selection */
  selection: { from: number; to: number };
  /** where the caret is (selection head) */
  cursor: number;
}

export type ApplyMode = 'apply' | 'cursor' | 'append';

export type ApplyPlan =
  | { ok: true; changes: TextChange[]; /** caret position after the change, in the NEW document */ caret: number }
  | { ok: false; reason: 'unchanged' | 'target-moved' | 'no-target'; /** selection of the current editor that could be replaced instead */ fallback?: { from: number; to: number } };

/** Keeps the original trailing line break so a rewrite does not silently strip it. */
function keepTrailingEol(original: string, replacement: string): string {
  return original.endsWith('\n') && !replacement.endsWith('\n') ? `${replacement}\n` : replacement;
}

function replaceRange(doc: string, from: number, to: number, content: string): ApplyPlan {
  const original = doc.slice(from, to);
  const next = keepTrailingEol(original, content);
  const changes = computeChanges(original, next).map((c) => ({ from: c.from + from, to: c.to + from, insert: c.insert }));
  if (changes.length === 0) {
    return { ok: false, reason: 'unchanged' };
  }

  return { ok: true, changes, caret: from + next.length };
}

/** Text the proposal is compared against, as it exists in the editor right now (falls back to what was sent). */
export function targetTextOf(edit: EditInput, doc: string, context: MessageContext | undefined): string {
  if (edit.scope === 'insert') {
    return '';
  }

  if (edit.scope === 'document') {
    return doc;
  }

  const sel = context?.selection;
  if (!sel) {
    return '';
  }

  const at = locateText(doc, sel.text, sel.from);
  return at ? doc.slice(at.from, at.to) : sel.text;
}

/**
 * Works out the exact editor changes for a proposal. A `selection` proposal is aimed at the text it was written for;
 * if that text moved it is searched for, and if it is gone `target-moved` is returned together with the live selection
 * (when there is one) so the caller can ask the user before replacing that instead.
 */
export function planEdit(edit: EditInput, context: MessageContext | undefined, env: ApplyEnv, mode: ApplyMode = 'apply', useCurrentSelection = false): ApplyPlan {
  const { doc } = env;

  if (edit.scope === 'insert' || mode !== 'apply') {
    if (edit.content === '') {
      return { ok: false, reason: 'unchanged' };
    }

    if (mode === 'append') {
      const sep = doc === '' || doc.endsWith('\n\n') ? '' : doc.endsWith('\n') ? '\n' : '\n\n';
      const insert = `${sep}${edit.content}${edit.content.endsWith('\n') ? '' : '\n'}`;
      return { ok: true, changes: [{ from: doc.length, to: doc.length, insert }], caret: doc.length + insert.length };
    }

    const at = Math.min(Math.max(env.cursor, 0), doc.length);
    return { ok: true, changes: [{ from: at, to: at, insert: edit.content }], caret: at + edit.content.length };
  }

  if (edit.scope === 'document') {
    return replaceRange(doc, 0, doc.length, edit.content);
  }

  const sel = context?.selection;
  const live = env.selection.from !== env.selection.to ? { from: Math.min(env.selection.from, env.selection.to), to: Math.max(env.selection.from, env.selection.to) } : undefined;

  if (useCurrentSelection) {
    return live ? replaceRange(doc, live.from, live.to, edit.content) : { ok: false, reason: 'no-target' };
  }

  if (!sel) {
    return live ? replaceRange(doc, live.from, live.to, edit.content) : { ok: false, reason: 'no-target' };
  }

  const at = locateText(doc, sel.text, sel.from);
  if (!at) {
    return { ok: false, reason: 'target-moved', fallback: live };
  }

  return replaceRange(doc, at.from, at.to, edit.content);
}
