import { errors } from '../../lib/errors.js';

export interface OutlineItem {
  index: number;
  level: number;
  title: string;
  line: number;
}

export interface SectionRef {
  heading?: string | undefined;
  index?: number | undefined;
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;

const eolOf = (md: string): string => (md.includes('\r\n') ? '\r\n' : '\n');
const linesOf = (md: string): string[] => md.split(/\r?\n/);

/** ATX headings outside fenced code blocks. */
export function parseOutline(md: string): OutlineItem[] {
  const out: OutlineItem[] = [];
  let fence: { ch: string; len: number } | null = null;
  linesOf(md).forEach((text, line) => {
    const f = FENCE_RE.exec(text);
    if (f) {
      const marker = f[1]!;
      if (!fence) fence = { ch: marker[0]!, len: marker.length };
      else if (marker[0] === fence.ch && marker.length >= fence.len && text.trim() === marker) fence = null;
      return;
    }
    if (fence) return;
    const h = HEADING_RE.exec(text);
    if (h) out.push({ index: out.length, level: h[1]!.length, title: h[2]!.trim(), line });
  });
  return out;
}

export interface SectionSpan {
  item: OutlineItem;
  /** Line of the heading. */
  start: number;
  /** First line after the section (exclusive). */
  end: number;
}

export function findSection(md: string, ref: SectionRef): SectionSpan {
  const outline = parseOutline(md);
  let item: OutlineItem | undefined;
  if (ref.index !== undefined) {
    item = outline[ref.index];
    if (!item) throw errors.notFound('Section not found');
  } else if (ref.heading !== undefined && ref.heading.trim() !== '') {
    const want = ref.heading.trim().replace(/^#+\s*/, '').toLowerCase();
    const matches = outline.filter((o) => o.title.toLowerCase() === want);
    if (matches.length === 0) throw errors.notFound(`Section "${ref.heading.trim().slice(0, 80)}" not found`);
    if (matches.length > 1) {
      throw errors.conflict(`Several sections are called "${ref.heading.trim().slice(0, 80)}"; pass the section index`, { indexes: matches.map((m) => m.index) });
    }
    item = matches[0];
  } else {
    throw errors.validation('Provide a heading or an index', { field: 'heading' });
  }
  const next = outline.find((o) => o.index > item!.index && o.level <= item!.level);
  const total = linesOf(md).length;
  return { item: item!, start: item!.line, end: next ? next.line : total };
}

/** The section text, heading line included. */
export function readSection(md: string, ref: SectionRef): { title: string; level: number; index: number; text: string } {
  const span = findSection(md, ref);
  const text = linesOf(md).slice(span.start, span.end).join(eolOf(md)).replace(/\s+$/, '');
  return { title: span.item.title, level: span.item.level, index: span.item.index, text };
}

/**
 * Replaces everything under a heading (up to the next heading of the same or higher level); the heading itself stays.
 * If the new text starts with that same heading (same level and title), as text from readSection does, the repeat is
 * dropped so a read-edit-write round trip does not duplicate the heading.
 */
export function replaceSection(md: string, ref: SectionRef, body: string): string {
  const eol = eolOf(md);
  const lines = linesOf(md);
  const span = findSection(md, ref);
  let cleaned = body.replace(/\r\n/g, '\n').replace(/^\n+|\s+$/g, '');
  const first = HEADING_RE.exec(cleaned.split('\n', 1)[0]!);
  if (first && first[1]!.length === span.item.level && first[2]!.trim().toLowerCase() === span.item.title.toLowerCase()) {
    cleaned = cleaned.split('\n').slice(1).join('\n').replace(/^\n+/, '');
  }
  const insert = cleaned === '' ? [''] : ['', ...cleaned.split('\n'), ''];
  return [...lines.slice(0, span.start + 1), ...insert, ...lines.slice(span.end)].join(eol);
}

/** Adds text at the end of the document, or at the end of one section when a heading is given. */
export function appendToDocument(md: string, text: string, ref?: SectionRef): string {
  const eol = eolOf(md);
  const add = text.replace(/\r\n/g, '\n').replace(/^\n+|\s+$/g, '').split('\n').join(eol);
  if (add === '') return md;
  if (ref && (ref.heading !== undefined || ref.index !== undefined)) {
    const lines = linesOf(md);
    const span = findSection(md, ref);
    let end = span.end;
    while (end > span.start + 1 && lines[end - 1]!.trim() === '') end--;
    const after = lines.slice(end);
    const rest = after.length === 0 || after[0]!.trim() === '' ? after : ['', ...after];
    return [...lines.slice(0, end), '', ...add.split(eol), ...rest].join(eol);
  }
  const trimmed = md.replace(/\s+$/, '');
  return trimmed === '' ? add + eol : `${trimmed}${eol}${eol}${add}${eol}`;
}
