/**
 * Embedded frames (iframes) for the preview.
 *
 * Markdown source never carries raw HTML. A block is written as `@[embed](https://…)` (or a pasted `<iframe …></iframe>`
 * snippet) and the markdown renderer emits an inert placeholder. Only {@link enhanceEmbeds} creates the real <iframe>, from a
 * re-validated https URL, with a sandbox, so DOMPurify can keep forbidding iframes everywhere else.
 */

export interface EmbedTarget {
  src: string;
  host: string;
}

const VIDEO_ID = /^[\w-]{6,20}$/;
const SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-presentation allow-forms';

/** Turns a normal share link (YouTube, Vimeo, Loom) into its embeddable address; any other https URL is kept as is. */
export function normalizeEmbedUrl(raw: string, selfHost: string = typeof location === 'undefined' ? '' : location.host): EmbedTarget | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
  const host = url.hostname.toLowerCase();
  if (selfHost && url.host.toLowerCase() === selfHost.toLowerCase()) return null;

  const segs = url.pathname.split('/').filter(Boolean);
  const done = (h: string, path: string): EmbedTarget => ({ src: `https://${h}${path}`, host: h });

  if (host === 'youtu.be' && segs[0] && VIDEO_ID.test(segs[0])) return done('www.youtube.com', `/embed/${segs[0]}`);
  if (/^(?:www\.|m\.)?youtube\.com$/.test(host) || host === 'www.youtube-nocookie.com') {
    const nocookie = host === 'www.youtube-nocookie.com';
    const h = nocookie ? host : 'www.youtube.com';
    const id = segs[0] === 'watch' ? url.searchParams.get('v') : ['embed', 'shorts', 'live', 'v'].includes(segs[0] ?? '') ? segs[1] : null;
    if (id && VIDEO_ID.test(id)) return done(h, `/embed/${id}`);
    if (segs[0] === 'embed' || segs[0] === 'playlist') return { src: url.toString(), host: h };
    return null;
  }

  if (host === 'vimeo.com' || host === 'www.vimeo.com') {
    const id = segs.find((s) => /^\d{5,}$/.test(s));
    return id ? done('player.vimeo.com', `/video/${id}`) : null;
  }

  if (host === 'loom.com' || host === 'www.loom.com') {
    const idx = segs.findIndex((s) => s === 'share' || s === 'embed');
    const id = idx >= 0 ? segs[idx + 1] : undefined;
    return id && /^[\w-]{10,}$/.test(id) ? done('www.loom.com', `/embed/${id}`) : null;
  }

  return { src: url.toString(), host };
}

export interface EmbedSpec extends EmbedTarget {
  title: string;
}

const DIRECTIVE = /^@\[(?:embed|iframe)\]\(\s*(\S+?)(?:\s+"([^"]*)")?\s*\)$/i;
const ATTR = (name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');

const decodeEntities = (s: string): string => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

/** Reads `@[embed](url "title")` or a complete `<iframe src="…"></iframe>` snippet. Everything but src and title is ignored. */
export function parseEmbed(text: string, selfHost?: string): EmbedSpec | null {
  const t = text.trim();
  if (t.length > 2000) return null;
  let rawUrl: string | undefined;
  let title = '';
  const d = DIRECTIVE.exec(t);
  if (d) {
    rawUrl = d[1];
    title = d[2] ?? '';
  } else if (/^<iframe\b/i.test(t) && /<\/iframe>\s*$/i.test(t)) {
    const open = /^<iframe\b[^>]*>/i.exec(t)?.[0] ?? '';
    const src = ATTR('src').exec(open);
    rawUrl = decodeEntities(src?.[1] ?? src?.[2] ?? '');
    const ti = ATTR('title').exec(open);
    title = decodeEntities(ti?.[1] ?? ti?.[2] ?? '');
  }

  if (!rawUrl) return null;
  const target = normalizeEmbedUrl(rawUrl, selfHost);
  return target ? { ...target, title: title.trim().slice(0, 200) } : null;
}

export type MediaKind = 'audio' | 'video';

export interface MediaSpec {
  kind: MediaKind;
  src: string;
  title: string;
}

const MEDIA_DIRECTIVE = /^@\[(audio|video)\]\(\s*(\S+?)(?:\s+"([^"]*)")?\s*\)$/i;
const MEDIA_PATH = /^\/api\/attachments\/[A-Za-z0-9-]{8,64}(?:\/[^/?#\\\s]*)?$/;

/** Only files uploaded to this app may be played inline; the address must be one of its own attachment paths. */
export function isAttachmentPath(src: string): boolean {
  if (!MEDIA_PATH.test(src)) return false;
  try {
    return !decodeURIComponent(src).split('/').some((s) => s === '..' || s === '.');
  } catch {
    return false;
  }
}

/** Reads `@[audio](/api/attachments/<id>/<file> "name")` or `@[video](…)`. */
export function parseMedia(text: string): MediaSpec | null {
  const t = text.trim();
  if (t.length > 2000) return null;
  const m = MEDIA_DIRECTIVE.exec(t);
  if (!m || !isAttachmentPath(m[2]!)) return null;
  return { kind: m[1]!.toLowerCase() as MediaKind, src: m[2]!, title: (m[3] ?? '').trim().slice(0, 200) };
}

function hydrateMedia(el: HTMLElement, kind: MediaKind): void {
  const src = el.dataset.embedSrc ?? '';
  if (!isAttachmentPath(src)) return;
  const title = el.dataset.embedTitle || (kind === 'audio' ? 'Audio' : 'Video');

  const player = document.createElement(kind);
  player.controls = true;
  player.preload = 'metadata';
  player.src = src;
  player.setAttribute('aria-label', title);
  if (player instanceof HTMLVideoElement) player.playsInline = true;

  const caption = document.createElement('div');
  caption.className = 'mdhub-embed-caption';
  const link = document.createElement('a');
  link.href = src;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = `${title} (open or download)`;
  caption.appendChild(link);

  el.replaceChildren(player, caption);
  el.dataset.embedLive = 'true';
}

/** Builds the sandboxed frame for one placeholder (re-validating its address) and keeps a visible link as the fallback. */
function hydrate(el: HTMLElement): void {
  const kind = el.dataset.embedKind;
  if (kind === 'audio' || kind === 'video') return hydrateMedia(el, kind);
  const target = normalizeEmbedUrl(el.dataset.embedSrc ?? '');
  if (!target) return;
  const title = el.dataset.embedTitle || `Embedded content from ${target.host}`;

  const frame = document.createElement('iframe');
  frame.src = target.src;
  frame.title = title;
  frame.loading = 'lazy';
  frame.referrerPolicy = 'no-referrer';
  frame.allowFullscreen = true;
  frame.setAttribute('sandbox', SANDBOX);
  frame.setAttribute('allow', 'fullscreen; picture-in-picture; clipboard-write; encrypted-media');

  const wrap = document.createElement('div');
  wrap.className = 'mdhub-embed-frame';
  wrap.appendChild(frame);

  const caption = document.createElement('div');
  caption.className = 'mdhub-embed-caption';
  const link = document.createElement('a');
  link.href = target.src;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = `Open ${target.host} in a new tab`;
  caption.appendChild(link);

  el.replaceChildren(wrap, caption);
  el.dataset.embedLive = 'true';
}

export function enhanceEmbeds(root: HTMLElement): void {
  for (const el of root.querySelectorAll<HTMLElement>('.mdhub-embed[data-embed-src]')) {
    if (el.dataset.embedLive !== 'true') hydrate(el);
  }
}

const isEmbed = (n: Node): n is HTMLElement => n instanceof HTMLElement && n.classList.contains('mdhub-embed');

function same(a: Node, b: Node): boolean {
  if (isEmbed(a) && isEmbed(b)) {
    return a.dataset.embedSrc === b.dataset.embedSrc && a.dataset.embedTitle === b.dataset.embedTitle && a.dataset.embedKind === b.dataset.embedKind && a.dataset.line === b.dataset.line;
  }

  return a.isEqualNode(b);
}

/**
 * Replaces the content of `container` with `html` while leaving the unchanged leading and trailing blocks (and so any live
 * iframes in them) untouched, because moving an iframe in the DOM reloads it.
 */
export function patchContent(container: HTMLElement, html: string): void {
  const next = document.createElement('div');
  next.innerHTML = html;
  const oldNodes = Array.from(container.childNodes);
  const newNodes = Array.from(next.childNodes);

  let head = 0;
  while (head < oldNodes.length && head < newNodes.length && same(oldNodes[head]!, newNodes[head]!)) head++;
  let tail = 0;
  while (tail < oldNodes.length - head && tail < newNodes.length - head && same(oldNodes[oldNodes.length - 1 - tail]!, newNodes[newNodes.length - 1 - tail]!)) tail++;

  for (const n of oldNodes.slice(head, oldNodes.length - tail)) n.remove();
  const anchor = tail > 0 ? oldNodes[oldNodes.length - tail]! : null;
  for (const n of newNodes.slice(head, newNodes.length - tail)) container.insertBefore(n, anchor);
}
