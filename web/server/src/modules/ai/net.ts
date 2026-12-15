import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { IncomingHttpHeaders } from 'node:http';

export class AiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, p) => (acc << 8) + Number(p), 0) >>> 0;
}

const V4_BLOCKS: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
];

/** The eight 16-bit groups of an IPv6 address (any notation, including `::` and a dotted tail), or null when it does not parse. */
function ipv6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase().split('%')[0]!;
  const dotted = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(s);
  if (dotted) {
    const n = ipv4ToInt(dotted[1]!);
    s = `${s.slice(0, dotted.index)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parse = (h: string): number[] => (h === '' ? [] : h.split(':').map((g) => parseInt(g, 16)));
  const head = parse(halves[0]!);
  const tail = halves.length === 2 ? parse(halves[1]!) : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0) return null;
  const all = [...head, ...new Array<number>(fill).fill(0), ...tail];
  return all.length === 8 && all.every((g) => Number.isFinite(g)) ? all : null;
}

/** True for loopback, private, link-local, multicast and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    const n = ipv4ToInt(ip);
    return V4_BLOCKS.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return ((n & mask) >>> 0) === ((ipv4ToInt(base) & mask) >>> 0);
    });
  }
  if (family === 6) {
    const g = ipv6Groups(ip);
    if (!g) return true;
    // IPv4-mapped (::ffff:a.b.c.d, also written ::ffff:a00:1) and IPv4-compatible forms are judged by the IPv4 address inside
    if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) {
      return isPrivateAddress(`${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`);
    }
    const first = g[0]!;
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00;
  }
  return true;
}

/** Addresses that are never a legitimate LLM server, even on a private network (cloud metadata, link-local, unspecified, multicast/reserved). */
export function isNeverAllowedAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    const n = ipv4ToInt(ip);
    return ((n >>> 24) === 0) || ((n >>> 16) === 0xa9fe) || ((n >>> 28) >= 0xe);
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isNeverAllowedAddress(mapped[1]!);
    if (lower === '::') return true;
    const first = parseInt(lower.split(':')[0] || '0', 16);
    return (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00;
  }
  return true;
}

/**
 * Validates the address of the shared (platform-level) model server. Only a platform administrator can set it, so loopback and
 * private networks are allowed (that is the point: a model on the same network as the app), but not metadata/link-local ranges.
 * A bare origin gets the OpenAI-compatible `/v1` path that Ollama and LM Studio both use.
 */
export function normalizeLocalEndpoint(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new AiError('validation', 'Enter a full address such as http://192.168.1.20:11434/v1');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new AiError('validation', 'The address must start with http:// or https://');
  if (url.username || url.password) throw new AiError('validation', 'The address must not contain credentials; use the access key field instead');
  if (url.search || url.hash) throw new AiError('validation', 'The address must not contain a query string or fragment');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new AiError('validation', 'The address must include a host name or IP');
  if (net.isIP(host) && isNeverAllowedAddress(host)) throw new AiError('validation', 'That address is not allowed (link-local, unspecified or multicast)');
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${path === '' ? '/v1' : path}`;
}

const PRIVATE_NAME = /(^|\.)(localhost|local|internal|localdomain|lan|home\.arpa)$/i;

/** Validates and normalises a user supplied endpoint URL (no credentials, query or fragment; https unless private endpoints are allowed). */
export function normalizeEndpoint(raw: string, allowPrivate: boolean): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new AiError('validation', 'Endpoint must be a valid URL');
  }
  if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) {
    throw new AiError('validation', 'Endpoint must use https://');
  }
  if (url.username || url.password) throw new AiError('validation', 'Endpoint must not contain credentials');
  if (url.search || url.hash) throw new AiError('validation', 'Endpoint must not contain a query string or fragment');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new AiError('validation', 'Endpoint must include a host name');
  if (!allowPrivate) {
    if (net.isIP(host) ? isPrivateAddress(host) : PRIVATE_NAME.test(host)) {
      throw new AiError('validation', 'Endpoint must be a public host (private and local addresses are not allowed)');
    }
  }
  return (url.origin + url.pathname).replace(/\/+$/, '');
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/**
 * How far an upstream request may reach: `false` = public internet only, `true` = anything (operator opted in via env),
 * `'lan'` = private networks and loopback but never link-local/metadata/multicast (the shared local model).
 */
export type NetworkScope = boolean | 'lan';

/** DNS lookup that refuses disallowed addresses at connection time (defeats DNS rebinding). */
export function guardedLookup(allowPrivate: NetworkScope) {
  return (hostname: string, options: dns.LookupOptions, cb: LookupCallback): void => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return cb(err, [] as dns.LookupAddress[]);
      const list = addresses as dns.LookupAddress[];
      const allowed =
        allowPrivate === true ? list : allowPrivate === 'lan' ? list.filter((a) => !isNeverAllowedAddress(a.address)) : list.filter((a) => !isPrivateAddress(a.address));
      if (allowed.length === 0) {
        const e: NodeJS.ErrnoException = new Error(`Blocked connection to non-public address for ${hostname}`);
        e.code = 'EMDHUBBLOCKED';
        return cb(e, [] as dns.LookupAddress[]);
      }
      if (options.all) return cb(null, allowed);
      cb(null, allowed[0]!.address, allowed[0]!.family);
    });
  };
}

export interface UpstreamResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: AsyncIterable<Buffer>;
}

export interface UpstreamInit {
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
  allowPrivate: NetworkScope;
}

const CONNECT_TIMEOUT_MS = 10_000;

/** Minimal streaming HTTP client: no redirects, guarded DNS, abortable, bounded connect time. */
export function upstreamRequest(url: URL, init: UpstreamInit): Promise<UpstreamResponse> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'http:' ? http : https;
    const payload = init.body === undefined ? undefined : Buffer.from(init.body, 'utf8');
    const req = mod.request(
      url,
      {
        method: init.method,
        headers: { ...init.headers, ...(payload ? { 'content-length': String(payload.length) } : {}) },
        signal: init.signal,
        lookup: guardedLookup(init.allowPrivate) as never,
      },
      (res) => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: res }),
    );
    req.on('error', reject);
    // An unreachable LAN address otherwise hangs for the OS connect timeout (20s+) with nothing to show for it.
    req.on('socket', (socket) => {
      if (!socket.connecting) return;
      const timer = setTimeout(() => req.destroy(Object.assign(new Error('connect timed out'), { code: 'ETIMEDOUT' })), CONNECT_TIMEOUT_MS);
      const clear = (): void => clearTimeout(timer);
      socket.once('connect', clear);
      socket.once('close', clear);
    });
    if (payload) req.write(payload);
    req.end();
  });
}

export async function readText(body: AsyncIterable<Buffer>, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of body) {
      size += chunk.length;
      if (size > maxBytes) break;
      chunks.push(chunk);
    }
  } catch {
    /* body errors are irrelevant for diagnostics */
  }
  return Buffer.concat(chunks).toString('utf8');
}

export interface SseMessage {
  event: string;
  data: string;
}

/** Parses a Server-Sent-Events byte stream. */
export async function* parseSse(body: AsyncIterable<Buffer>): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder();
  let buffer = '';
  const flush = function* (block: string): Generator<SseMessage> {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (line === '' || line.startsWith(':')) continue;
      const i = line.indexOf(':');
      const field = i === -1 ? line : line.slice(0, i);
      let value = i === -1 ? '' : line.slice(i + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
    if (data.length > 0) yield { event, data: data.join('\n') };
  };
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n?/g, '\n');
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      yield* flush(buffer.slice(0, idx));
      buffer = buffer.slice(idx + 2);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) yield* flush(buffer);
}
