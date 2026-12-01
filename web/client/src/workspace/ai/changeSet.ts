import { diffTokens } from '../lib/diff';

export interface TextChange { from: number; to: number; insert: string }

/** Applies CodeMirror-style changes (positions refer to the ORIGINAL text, sorted, non-overlapping). */
export function applyChanges(text: string, changes: readonly TextChange[]): string {
  let out = '';
  let pos = 0;
  for (const c of changes) {
    out += text.slice(pos, c.from) + c.insert;
    pos = c.to;
  }

  return out + text.slice(pos);
}

const splitKeepEol = (text: string): string[] => (text === '' ? [] : text.split(/(?<=\n)/));

function commonPrefix(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) {
    i++;
  }

  return i;
}

function commonSuffix(a: string, b: string, limit: number): number {
  const max = Math.min(a.length, b.length, limit);
  let i = 0;
  while (i < max && a.charCodeAt(a.length - 1 - i) === b.charCodeAt(b.length - 1 - i)) {
    i++;
  }

  return i;
}

/**
 * Minimal set of changes that turns `oldText` into `newText`: a line-level diff whose hunks are tightened to the
 * differing characters. Unchanged regions are left alone, so remote cursors and collaborators' edits survive.
 * Falls back to one whole-range replacement if the computed set does not reproduce `newText` exactly.
 */
export function computeChanges(oldText: string, newText: string): TextChange[] {
  if (oldText === newText) {
    return [];
  }

  const a = splitKeepEol(oldText);
  const b = splitKeepEol(newText);
  const aOffsets: number[] = [0];
  const bOffsets: number[] = [0];
  a.forEach((l, i) => aOffsets.push(aOffsets[i] + l.length));
  b.forEach((l, i) => bOffsets.push(bOffsets[i] + l.length));

  const changes: TextChange[] = [];
  for (const h of diffTokens(a, b)) {
    const oldFrom = aOffsets[h.aFrom];
    const oldPart = oldText.slice(oldFrom, aOffsets[h.aTo]);
    const newPart = newText.slice(bOffsets[h.bFrom], bOffsets[h.bTo]);
    const pre = commonPrefix(oldPart, newPart);
    const suf = commonSuffix(oldPart, newPart, Math.min(oldPart.length, newPart.length) - pre);
    changes.push({ from: oldFrom + pre, to: oldFrom + oldPart.length - suf, insert: newPart.slice(pre, newPart.length - suf) });
  }

  return applyChanges(oldText, changes) === newText ? changes : [{ from: 0, to: oldText.length, insert: newText }];
}

/**
 * Finds where a recorded target text now lives in `doc`: at its original position if it is unchanged, otherwise at
 * the occurrence nearest to that position. Returns null when it cannot be found.
 */
export function locateText(doc: string, text: string, hintFrom: number): { from: number; to: number } | null {
  if (text === '') {
    return null;
  }

  if (doc.startsWith(text, hintFrom)) {
    return { from: hintFrom, to: hintFrom + text.length };
  }

  let best = -1;
  let from = 0;
  for (;;) {
    const at = doc.indexOf(text, from);
    if (at < 0) {
      break;
    }

    if (best < 0 || Math.abs(at - hintFrom) < Math.abs(best - hintFrom)) {
      best = at;
    }

    from = at + 1;
  }

  return best < 0 ? null : { from: best, to: best + text.length };
}
