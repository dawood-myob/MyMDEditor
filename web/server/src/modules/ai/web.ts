import net from 'node:net';
import { AiError, isPrivateAddress, upstreamRequest } from './net.js';

export const SEARCH_IDS = ['tavily', 'brave', 'serper', 'exa'] as const;
export type SearchProviderId = (typeof SEARCH_IDS)[number];

export const SEARCH_LABELS: Record<SearchProviderId, string> = {
  tavily: 'Tavily',
  brave: 'Brave Search',
  serper: 'Serper (Google)',
  exa: 'Exa',
};

const SEARCH_BASES: Record<SearchProviderId, string> = {
  tavily: 'https://api.tavily.com',
  brave: 'https://api.search.brave.com',
  serper: 'https://google.serper.dev',
  exa: 'https://api.exa.ai',
};

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

export interface WebOptions {
  /** reach private networks (tests only) */
  allowPrivate: boolean;
  /** replaces the public base URL of the search providers */
  searchBase: string | null;
}

const MAX_HITS = 5;
const SNIPPET_CHARS = 600;
const TITLE_CHARS = 200;
const API_RESPONSE_BYTES = 1_000_000;
export const SEARCH_TIMEOUT_MS = 12_000;
export const PAGE_TIMEOUT_MS = 15_000;
export const MAX_PAGE_BYTES = 1_500_000;
export const MAX_PAGE_CHARS = 12_000;
export const MAX_URLS = 3;

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
const clipText = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

async function readBytes(body: AsyncIterable<Buffer>, max: number): Promise<{ data: Buffer; truncated: boolean }> {
  const chunks: Buffer[] = [];
  let size = 0;
  let truncated = false;
  try {
    for await (const chunk of body) {
      if (size + chunk.length > max) {
        chunks.push(chunk.subarray(0, max - size));
        truncated = true;
        break;
      }
      chunks.push(chunk);
      size += chunk.length;
    }
  } catch {
    // a dropped connection leaves whatever arrived so far
  }
  (body as unknown as { destroy?: () => void }).destroy?.();
  return { data: Buffer.concat(chunks), truncated };
}

// ---------- search providers ----------

function asString(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function asRecord(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asList(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.map(asRecord) : [];
}

function toHit(title: unknown, url: unknown, snippet: unknown): SearchHit | null {
  const u = asString(url).trim();
  try {
    const parsed = new URL(u);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  const t = squash(asString(title));
  return { title: clipText(t || u, TITLE_CHARS), url: u, snippet: clipText(squash(asString(snippet)), SNIPPET_CHARS) };
}

async function callJson(url: URL, init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: unknown }, signal: AbortSignal, allowPrivate: boolean): Promise<unknown> {
  const timeout = AbortSignal.timeout(SEARCH_TIMEOUT_MS);
  let status = 0;
  let raw: Buffer;
  try {
    const res = await upstreamRequest(url, {
      method: init.method,
      headers: { accept: 'application/json', 'accept-encoding': 'identity', ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}), ...init.headers },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.any([signal, timeout]),
      allowPrivate,
    });
    status = res.status;
    raw = (await readBytes(res.body, API_RESPONSE_BYTES)).data;
  } catch {
    if (timeout.aborted) throw new AiError('search_timeout', 'The search provider took too long to answer.');
    throw new AiError('search_failed', 'Could not reach the search provider.');
  }
  if (timeout.aborted) throw new AiError('search_timeout', 'The search provider took too long to answer.');
  if (status === 401 || status === 403) throw new AiError('search_auth', 'The search provider rejected the API key. Check that it is correct and active.');
  if (status === 429 || status === 432 || status === 433) throw new AiError('search_quota', 'The search provider refused the request: rate limit or plan quota reached.');
  if (status >= 400 || status === 0) throw new AiError('search_failed', `The search provider returned an error (HTTP ${status || 'unknown'}).`);
  try {
    return JSON.parse(raw.toString('utf8')) as unknown;
  } catch {
    throw new AiError('search_failed', 'The search provider returned an unreadable response.');
  }
}

/** Runs a web search with the company's own key. Only the query text leaves the server. */
export async function webSearch(opts: WebOptions, provider: SearchProviderId, apiKey: string, query: string, signal: AbortSignal, max = MAX_HITS): Promise<SearchHit[]> {
  const base = opts.searchBase ?? SEARCH_BASES[provider];
  const n = Math.max(1, Math.min(max, 10));
  let json: Record<string, unknown>;
  const hits: (SearchHit | null)[] = [];
  switch (provider) {
    case 'tavily': {
      json = asRecord(
        await callJson(new URL(`${base}/search`), { method: 'POST', headers: { authorization: `Bearer ${apiKey}` }, body: { query, max_results: n, search_depth: 'basic', include_answer: false } }, signal, opts.allowPrivate),
      );
      for (const r of asList(json.results)) hits.push(toHit(r.title, r.url, r.content));
      break;
    }
    case 'brave': {
      const url = new URL(`${base}/res/v1/web/search`);
      url.searchParams.set('q', query);
      url.searchParams.set('count', String(n));
      json = asRecord(await callJson(url, { method: 'GET', headers: { 'x-subscription-token': apiKey } }, signal, opts.allowPrivate));
      for (const r of asList(asRecord(json.web).results)) hits.push(toHit(r.title, r.url, r.description));
      break;
    }
    case 'serper': {
      json = asRecord(await callJson(new URL(`${base}/search`), { method: 'POST', headers: { 'x-api-key': apiKey }, body: { q: query, num: n } }, signal, opts.allowPrivate));
      for (const r of asList(json.organic)) hits.push(toHit(r.title, r.link, r.snippet));
      break;
    }
    case 'exa': {
      json = asRecord(
        await callJson(new URL(`${base}/search`), { method: 'POST', headers: { 'x-api-key': apiKey }, body: { query, numResults: n, contents: { text: { maxCharacters: SNIPPET_CHARS } } } }, signal, opts.allowPrivate),
      );
      for (const r of asList(json.results)) hits.push(toHit(r.title, r.url, r.text));
      break;
    }
  }
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  for (const h of hits) {
    if (!h || seen.has(h.url)) continue;
    seen.add(h.url);
    out.push(h);
    if (out.length >= n) break;
  }
  return out;
}

/** Tavily can read pages that need a real browser (script-built sites); used only when our own fetch finds nothing. */
export async function tavilyExtract(opts: WebOptions, apiKey: string, pageUrl: string, signal: AbortSignal): Promise<string | null> {
  const base = opts.searchBase ?? SEARCH_BASES.tavily;
  const json = asRecord(await callJson(new URL(`${base}/extract`), { method: 'POST', headers: { authorization: `Bearer ${apiKey}` }, body: { urls: [pageUrl], extract_depth: 'basic' } }, signal, opts.allowPrivate));
  const first = asList(json.results)[0];
  const text = first ? asString(first.raw_content).trim() : '';
  return text || null;
}

// ---------- reading a page ----------

const PRIVATE_NAME = /(^|\.)(localhost|local|internal|localdomain|lan|home\.arpa)$/i;
const OPEN_PORTS = new Set(['', '80', '443', '8080', '8443']);

/** Finds http(s) links in a chat message: at most `max`, in order, de-duplicated, without trailing punctuation. */
export function extractUrls(text: string, max = MAX_URLS): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/https?:\/\/[^\s<>"'`\])}]+/gi)) {
    const candidate = m[0].replace(/[.,;:!?*_]+$/, '');
    try {
      const url = new URL(candidate);
      url.hash = '';
      if (url.username || url.password) continue;
      const href = url.href;
      if (seen.has(href)) continue;
      seen.add(href);
      out.push(href);
      if (out.length >= max) break;
    } catch {
      // not a link
    }
  }
  return out;
}

/** Rejects targets the server must never fetch on a person's behalf. DNS-resolved names are re-checked at connect time. */
export function assertFetchable(url: URL, allowPrivate: boolean): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new AiError('web_blocked', 'Only http and https links can be read.');
  if (url.username || url.password) throw new AiError('web_blocked', 'Links with a user name or password are not read.');
  if (allowPrivate) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new AiError('web_blocked', 'The link has no host name.');
  // IP literals never go through the guarded DNS lookup, so they are checked here
  if (net.isIP(host) ? isPrivateAddress(host) : PRIVATE_NAME.test(host)) {
    throw new AiError('web_blocked', 'Private and local addresses cannot be read.');
  }
  if (!OPEN_PORTS.has(url.port)) throw new AiError('web_blocked', 'Only standard web ports can be read.');
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  copy: '©',
  reg: '®',
  trade: '™',
  bull: '•',
  middot: '·',
  euro: '€',
  pound: '£',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const cp = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return ' ';
      return String.fromCodePoint(cp);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

const DROP_BLOCKS = ['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'head', 'nav'];
const BLOCK_TAGS = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'ul', 'ol', 'table', 'tr', 'blockquote', 'pre', 'figure', 'figcaption', 'form', 'dl', 'dt', 'dd', 'details', 'summary']);

/** Removes whole elements (with their content) in a single linear pass; an unclosed element swallows the rest. */
function dropBlocks(html: string): string {
  const open = new RegExp(`<(${DROP_BLOCKS.join('|')})\\b`, 'gi');
  let out = '';
  let pos = 0;
  let m: RegExpExecArray | null;
  while ((m = open.exec(html))) {
    out += html.slice(pos, m.index);
    const close = new RegExp(`</${m[1]!.toLowerCase()}\\s*>`, 'gi');
    close.lastIndex = m.index;
    const c = close.exec(html);
    pos = c ? c.index + c[0].length : html.length;
    open.lastIndex = pos;
  }
  return out + html.slice(pos);
}

function tagText(inner: string): string {
  const m = /^(\/?)([a-zA-Z][a-zA-Z0-9]*)/.exec(inner.slice(0, 40));
  if (!m) return '';
  const closing = m[1] === '/';
  const name = m[2]!.toLowerCase();
  if (name === 'br' || name === 'hr') return '\n';
  if (/^h[1-6]$/.test(name)) return closing ? '\n\n' : `\n\n${'#'.repeat(Number(name[1]))} `;
  if (name === 'li') return closing ? '' : '\n- ';
  if (name === 'td' || name === 'th') return closing ? ' ' : '';
  return BLOCK_TAGS.has(name) ? '\n' : '';
}

/** Turns tags into text without regular expressions that can backtrack: every character is visited a bounded number of times. */
function stripTags(html: string): string {
  let out = '';
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    const next = html[lt + 1];
    if (next === undefined || !/[A-Za-z/!?]/.test(next)) {
      out += '<';
      i = lt + 1;
      continue;
    }
    const gt = html.indexOf('>', lt + 1);
    if (gt === -1) break;
    out += tagText(html.slice(lt + 1, gt));
    i = gt + 1;
  }
  return out;
}

function metaContent(html: string, names: string[]): string {
  const head = html.slice(0, 200_000);
  let from = 0;
  for (;;) {
    const start = head.indexOf('<meta', from);
    if (start === -1) return '';
    const end = head.indexOf('>', start);
    if (end === -1) return '';
    const tag = head.slice(start, end);
    from = end + 1;
    const key = /\b(?:name|property)\s*=\s*["']([^"']{1,60})["']/i.exec(tag)?.[1]?.toLowerCase();
    if (!key || !names.includes(key)) continue;
    const content = /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(tag);
    const value = content?.[1] ?? content?.[2] ?? '';
    if (value.trim()) return squash(decodeEntities(value));
  }
}

export interface PageText {
  title: string;
  text: string;
  truncated: boolean;
}

/** Readable text from an HTML document: title, description and body with headings, lists and paragraphs kept as Markdown-ish text. */
export function htmlToText(html: string, maxChars = MAX_PAGE_CHARS): PageText {
  const titleMatch = /<title\b[^>]*>/i.exec(html);
  let title = '';
  if (titleMatch) {
    const from = titleMatch.index + titleMatch[0].length;
    const end = html.indexOf('</', from);
    title = squash(decodeEntities(html.slice(from, end === -1 ? from + 300 : Math.min(end, from + 300))));
  }
  const description = metaContent(html, ['description', 'og:description', 'twitter:description']);
  const body = decodeEntities(stripTags(dropBlocks(html)))
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const text = description && !body.includes(description.slice(0, 60)) ? `${description}\n\n${body}`.trim() : body;
  return { title, text: text.slice(0, maxChars), truncated: text.length > maxChars };
}

export interface PageResult extends PageText {
  /** address after redirects */
  url: string;
}

const TEXT_TYPES = /^(text\/(html|plain|markdown|xml|csv)|application\/(xhtml\+xml|json|xml|ld\+json))\b/i;

function decodeBody(data: Buffer, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  if (charset && !/^utf-?8$/i.test(charset)) {
    try {
      return new TextDecoder(charset).decode(data);
    } catch {
      // unknown label: fall back to UTF-8
    }
  }
  return data.toString('utf8');
}

/** Downloads one link (following up to 4 redirects, re-checking every hop) and returns its readable text. */
export async function readPage(opts: WebOptions, link: string, signal: AbortSignal): Promise<PageResult> {
  const timeout = AbortSignal.timeout(PAGE_TIMEOUT_MS);
  const sig = AbortSignal.any([signal, timeout]);
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new AiError('web_blocked', 'That is not a valid link.');
  }
  try {
    for (let hop = 0; hop <= 4; hop++) {
      assertFetchable(url, opts.allowPrivate);
      const res = await upstreamRequest(url, {
        method: 'GET',
        headers: {
          'user-agent': 'CortexaAI/1.0 (reads pages a user asked about)',
          accept: 'text/html,application/xhtml+xml,text/plain,text/markdown,application/json;q=0.8',
          'accept-language': 'en',
          'accept-encoding': 'identity',
        },
        signal: sig,
        allowPrivate: opts.allowPrivate,
      });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        (res.body as unknown as { destroy?: () => void }).destroy?.();
        const loc = res.headers.location;
        if (!loc) throw new AiError('web_http', 'The site redirected without saying where.');
        url = new URL(loc, url);
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        (res.body as unknown as { destroy?: () => void }).destroy?.();
        throw new AiError('web_http', 'The site needs a login or blocks automated readers.');
      }
      if (res.status === 404 || res.status === 410) {
        (res.body as unknown as { destroy?: () => void }).destroy?.();
        throw new AiError('web_http', 'The page was not found (HTTP 404).');
      }
      if (res.status >= 400 || res.status < 200) {
        (res.body as unknown as { destroy?: () => void }).destroy?.();
        throw new AiError('web_http', `The site answered with an error (HTTP ${res.status}).`);
      }
      const type = String(res.headers['content-type'] ?? 'text/html');
      const enc = String(res.headers['content-encoding'] ?? 'identity').toLowerCase();
      if (!TEXT_TYPES.test(type)) {
        (res.body as unknown as { destroy?: () => void }).destroy?.();
        throw new AiError('web_type', `Only web pages and text files can be read (this link is ${type.split(';')[0]!.trim() || 'an unknown type'}).`);
      }
      if (enc !== 'identity' && enc !== '') {
        (res.body as unknown as { destroy?: () => void }).destroy?.();
        throw new AiError('web_type', 'The site sent a compressed page that could not be read.');
      }
      const { data, truncated } = await readBytes(res.body, MAX_PAGE_BYTES);
      if (timeout.aborted) throw new AiError('web_timeout', 'The site took too long to answer.');
      const body = decodeBody(data, type);
      if (/html|xml/i.test(type)) {
        const page = htmlToText(body);
        return { url: url.href, title: page.title, text: page.text, truncated: page.truncated || truncated };
      }
      const text = body.trim();
      return { url: url.href, title: '', text: text.slice(0, MAX_PAGE_CHARS), truncated: truncated || text.length > MAX_PAGE_CHARS };
    }
    throw new AiError('web_http', 'The link redirected too many times.');
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (timeout.aborted) throw new AiError('web_timeout', 'The site took too long to answer.');
    if (signal.aborted) throw new AiError('web_aborted', 'Cancelled.');
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'EMDHUBBLOCKED') throw new AiError('web_blocked', 'Private and local addresses cannot be read.');
    throw new AiError('web_unreachable', 'The site could not be reached.');
  }
}
