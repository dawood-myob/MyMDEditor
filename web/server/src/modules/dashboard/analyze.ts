/** Pure helpers that turn Markdown text into the facts the dashboard shows (no I/O, easy to test). */

export interface DocFacts {
  words: number;
  headings: string[];
  excerpt: string;
  /** relative link targets and [[wiki]] names found in the body, not yet resolved */
  linkTargets: string[];
  wikiNames: string[];
  /** significant lowercase terms with their (capped) frequency; headings count extra */
  terms: Map<string, number>;
}

const STOP = new Set(
  (
    'a about above after again all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its just like me more most my no nor not now of off on once only or other our out over own same she should so some such than that the their them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours ' +
    'one two three new use used using via per etc will may might must shall get got make made see set sets add adds based need needs needed '
  )
    .split(/\s+/)
    .filter(Boolean),
);

const WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
const TERM_RE = /\p{L}[\p{L}\p{N}'’-]{2,29}/gu;
const FENCE_RE = /(^|\n)(```|~~~)[^\n]*\n[\s\S]*?(\n\2[^\n]*(?=\n|$)|$)/g;
const INLINE_CODE_RE = /`[^`\n]*`/g;
const IMAGE_RE = /!\[[^\]]*\]\([^)]*\)/g;
const LINK_RE = /(?<!!)\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*["'])?\s*\)/g;
const WIKI_RE = /\[\[([^\]\n|#]+)(?:#[^\]\n|]*)?(?:\|[^\]\n]*)?\]\]/g;
const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const MAX_LINKS_PER_DOC = 200;

/** Replaces code with blank space so its contents never count as prose, links or topics. */
export function stripCode(md: string): string {
  return md.replace(FENCE_RE, '$1').replace(INLINE_CODE_RE, ' ');
}

function plain(md: string): string {
  return md
    .replace(IMAGE_RE, ' ')
    .replace(LINK_RE, ' $1 ')
    .replace(WIKI_RE, ' $1 ')
    .replace(/<[^>\n]+>/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^ {0,3}(#{1,6}|[-*+>]|\d+[.)])[ \t]+/gm, '')
    .replace(/[*_~|]+/g, ' ');
}

export function stripExtension(name: string): string {
  return name.replace(/\.md$/i, '');
}

export function analyzeMarkdown(md: string): DocFacts {
  const body = stripCode(md.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, ''));
  const headings: string[] = [];
  let excerpt = '';
  for (const line of body.split(/\r?\n/)) {
    const h = HEADING_RE.exec(line);
    if (h) {
      const text = plain(h[2]).replace(/\s+/g, ' ').trim();
      if (text) headings.push(text.slice(0, 120));
      continue;
    }

    if (!excerpt) {
      const t = plain(line).replace(/\s+/g, ' ').trim();
      if (t && !/^[-=_*\s]+$/.test(t)) excerpt = t.length > 180 ? `${t.slice(0, 177).trimEnd()}…` : t;
    }
  }

  const text = plain(body);
  const words = (text.match(WORD_RE) ?? []).length;

  const linkTargets: string[] = [];
  for (const m of body.matchAll(LINK_RE)) {
    if (linkTargets.length >= MAX_LINKS_PER_DOC) break;
    linkTargets.push(m[2]);
  }

  const wikiNames: string[] = [];
  for (const m of body.matchAll(WIKI_RE)) {
    if (wikiNames.length >= MAX_LINKS_PER_DOC) break;
    wikiNames.push(m[1].trim());
  }

  const terms = new Map<string, number>();
  const bump = (src: string, weight: number) => {
    for (const m of src.matchAll(TERM_RE)) {
      const t = m[0].toLowerCase();
      if (!STOP.has(t) && !/^\d/.test(t)) terms.set(t, (terms.get(t) ?? 0) + weight);
    }
  };
  bump(text, 1);
  for (const h of headings) bump(h, 3);
  return { words, headings, excerpt, linkTargets, wikiNames, terms };
}

/** Resolves `../a/b.md#x` against the path of the document that contains it; null for external or escaping links. */
export function resolveRelative(currentPath: string, href: string): string | null {
  const clean = href.split('#')[0].split('?')[0];
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith('//')) return null;
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    /* keep raw */
  }

  const parts = decoded.startsWith('/') ? [] : currentPath.split('/').slice(0, -1);
  for (const seg of decoded.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(seg);
    }
  }

  return parts.length ? parts.join('/') : null;
}

export interface LinkableDoc {
  id: string;
  path: string;
  name: string;
}

/** Builds a resolver from a link written in `from` to the id of the document it points at. */
export function makeLinkResolver(docs: readonly LinkableDoc[]) {
  const byPath = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const d of docs) {
    byPath.set(d.path.toLowerCase(), d.id);
    const key = stripExtension(d.name).toLowerCase();
    if (!byName.has(key)) byName.set(key, d.id);
  }

  const lookup = (p: string): string | undefined => byPath.get(p.toLowerCase()) ?? byPath.get(`${p}.md`.toLowerCase());
  return {
    path(fromPath: string, href: string): string | undefined {
      const resolved = resolveRelative(fromPath, href);
      return resolved ? lookup(resolved) : undefined;
    },
    wiki(name: string): string | undefined {
      const n = name.trim().toLowerCase();
      return byName.get(stripExtension(n)) ?? lookup(n);
    },
  };
}

/** Day key (YYYY-MM-DD) of an instant as seen by someone `offsetMinutes` ahead of UTC. */
export function dayKey(ms: number, offsetMinutes: number): string {
  return new Date(ms + offsetMinutes * 60_000).toISOString().slice(0, 10);
}

export function lastDays(count: number, nowMs: number, offsetMinutes: number): string[] {
  const days: string[] = [];
  for (let i = count - 1; i >= 0; i--) days.push(dayKey(nowMs - i * 86_400_000, offsetMinutes));
  return days;
}
