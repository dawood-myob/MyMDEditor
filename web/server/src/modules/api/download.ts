import { AppError, errors } from '../../lib/errors.js';
import { AiError, upstreamRequest } from '../ai/net.js';
import { assertFetchable } from '../ai/web.js';

export const DOWNLOAD_TIMEOUT_MS = 20_000;
export const MAX_REDIRECTS = 3;

export interface DownloadOptions {
  maxBytes: number;
  /** reach private networks and plain http (tests only, AI_WEB_ALLOW_PRIVATE) */
  allowPrivate: boolean;
  timeoutMs?: number;
  request?: typeof upstreamRequest;
}

const failed = (message: string): AppError => new AppError(502, 'download_failed', message);
const discard = (body: unknown): void => {
  (body as { destroy?: () => void }).destroy?.();
};

/** https only, public hosts only. Names are checked again when they resolve (guardedLookup), so DNS cannot point back inside. */
function checkTarget(url: URL, allowPrivate: boolean): void {
  if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) throw errors.validation('The url must start with https://', { field: 'url' });
  try {
    assertFetchable(url, allowPrivate);
  } catch (e) {
    if (e instanceof AiError) throw errors.validation('The url is not allowed: it must be a public https address on a standard port, without a user name or password', { field: 'url' });
    throw e;
  }
}

/** Downloads one file for an API client. Unlike the AI page reader it never returns partial data: too large or cut off is an error. */
export async function downloadFile(link: string, opts: DownloadOptions): Promise<Buffer> {
  const { maxBytes, allowPrivate, timeoutMs = DOWNLOAD_TIMEOUT_MS, request = upstreamRequest } = opts;
  const tooLarge = (): AppError => errors.tooLarge(`Attachment exceeds ${Math.floor(maxBytes / 1024 / 1024)} MB limit`, { quota: 'attachment_size' });
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw errors.validation('The url is not valid', { field: 'url' });
  }
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      checkTarget(url, allowPrivate);
      const res = await request(url, {
        method: 'GET',
        headers: { 'user-agent': 'Cortexa/1.0 (attachment download)', accept: '*/*', 'accept-encoding': 'identity' },
        signal,
        allowPrivate,
      });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        discard(res.body);
        const next = res.headers.location;
        if (!next || !URL.canParse(next, url)) throw failed('The site redirected to an invalid address');
        url = new URL(next, url);
        continue;
      }
      if (res.status !== 200) {
        discard(res.body);
        throw failed(`The site answered with HTTP ${res.status}`);
      }
      const encoding = String(res.headers['content-encoding'] ?? 'identity').toLowerCase();
      if (encoding !== 'identity' && encoding !== '') {
        discard(res.body);
        throw failed('The site sent a compressed response that could not be read');
      }
      if (Number(res.headers['content-length'] ?? 0) > maxBytes) {
        discard(res.body);
        throw tooLarge();
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of res.body) {
        size += chunk.length;
        if (size > maxBytes) {
          discard(res.body);
          throw tooLarge();
        }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    }
    throw failed(`The url redirected more than ${MAX_REDIRECTS} times`);
  } catch (e) {
    if (e instanceof AppError) throw e;
    if (signal.aborted) throw failed('The site took too long to answer');
    if ((e as NodeJS.ErrnoException).code === 'EMDHUBBLOCKED') throw errors.validation('The url is not allowed: it points to a private or local address', { field: 'url' });
    throw failed('The file could not be downloaded from that url');
  }
}
