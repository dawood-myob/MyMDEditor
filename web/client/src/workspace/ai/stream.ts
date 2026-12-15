import { ApiError, UNAUTHORIZED_EVENT, type ApiErrorBody } from '../../api/client';
import type { AiAction, AiChatMessage, ChatProviderId } from '../../api/types';
import { SseParser, type SseEvent } from './sse';

export interface ChatRequest {
  provider?: ChatProviderId;
  documentId?: string;
  documentContent?: string;
  selection?: string;
  messages: AiChatMessage[];
  action?: AiAction;
  /** also search the web for this message (needs a search provider set up by a company admin) */
  webSearch?: boolean;
}

export interface WebActivity { reading: number; searching: boolean }
export interface WebSource { kind: 'page' | 'search'; title: string; url: string }
export interface WebFailure { url: string; reason: string }
export interface WebSources { sources: WebSource[]; failures: WebFailure[]; query: string | null }

export interface ChatMeta { provider: string; model: string }
export interface ChatUsage { inputTokens?: number; outputTokens?: number }

export interface ChatHandlers {
  onMeta?: (meta: ChatMeta) => void;
  /** the server is about to read links / search the web before it asks the model */
  onWeb?: (activity: WebActivity) => void;
  /** what the server managed to read, and what it could not */
  onSources?: (found: WebSources) => void;
  onDelta: (text: string) => void;
  onDone?: (usage?: ChatUsage) => void;
  /** the reply was cut off by the output-length limit; called just before `onDone` */
  onTruncated?: () => void;
}

/** An `error` event received after the stream started. */
export class AiStreamError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Tolerant parse of the `sources` event: anything malformed is dropped rather than shown. */
export function parseWebSources(payload: unknown): WebSources {
  const p = isRecord(payload) ? payload : {};
  const sources: WebSource[] = [];
  for (const s of Array.isArray(p.sources) ? p.sources : []) {
    if (isRecord(s) && typeof s.url === 'string' && /^https?:\/\//i.test(s.url)) {
      sources.push({ kind: s.kind === 'search' ? 'search' : 'page', title: typeof s.title === 'string' && s.title ? s.title : s.url, url: s.url });
    }
  }

  const failures: WebFailure[] = [];
  for (const f of Array.isArray(p.failures) ? p.failures : []) {
    if (isRecord(f) && typeof f.url === 'string' && typeof f.reason === 'string') {
      failures.push({ url: f.url, reason: f.reason });
    }
  }

  return { sources, failures, query: typeof p.query === 'string' && p.query ? p.query : null };
}

export function handleSseEvent(ev: SseEvent, h: ChatHandlers): 'done' | 'continue' {
  let payload: Record<string, unknown> = {};
  if (ev.data) {
    try {
      payload = JSON.parse(ev.data) as Record<string, unknown>;
    } catch {
      return 'continue';
    }
  }

  switch (ev.event) {
    case 'meta':
      h.onMeta?.({ provider: String(payload.provider ?? ''), model: String(payload.model ?? '') });
      return 'continue';
    case 'web':
      h.onWeb?.({ reading: typeof payload.reading === 'number' ? payload.reading : 0, searching: payload.searching === true });
      return 'continue';
    case 'sources':
      h.onSources?.(parseWebSources(payload));
      return 'continue';
    case 'delta':
      if (typeof payload.text === 'string' && payload.text) {
        h.onDelta(payload.text);
      }

      return 'continue';
    case 'done':
      if (payload.truncated === true) {
        h.onTruncated?.();
      }

      h.onDone?.(payload.usage as ChatUsage | undefined);
      return 'done';
    case 'error':
      throw new AiStreamError(String(payload.code ?? 'ai_upstream'), String(payload.message ?? 'The AI request failed.'));
    default:
      return 'continue';
  }
}

async function readError(res: Response): Promise<ApiError> {
  let body: ApiErrorBody | undefined;
  try {
    body = ((await res.json()) as { error?: ApiErrorBody }).error;
  } catch {
    body = undefined;
  }

  if (res.status === 401) {
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  }

  return new ApiError(res.status, body?.code ?? 'internal', body?.message ?? (res.statusText || 'Request failed'), body?.details);
}

/**
 * POSTs a chat request and feeds the SSE response to `handlers`. Resolves when the stream completes; rejects with
 * ApiError (HTTP failure), AiStreamError (`error` event) or an AbortError when `signal` fires.
 */
export async function streamChat(body: ChatRequest, signal: AbortSignal, handlers: ChatHandlers): Promise<void> {
  const res = await fetch('/api/ai/chat', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'mdhub', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    throw await readError(res);
  }

  if (!res.body) {
    throw new AiStreamError('ai_upstream', 'The browser could not read the response stream.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  let finished = false;

  const consume = (events: SseEvent[]) => {
    for (const ev of events) {
      if (handleSseEvent(ev, handlers) === 'done') {
        finished = true;
      }
    }
  };

  try {
    while (!finished) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      consume(parser.push(decoder.decode(value, { stream: true })));
    }

    if (!finished) {
      consume(parser.push(decoder.decode()));
      consume(parser.end());
    }
  } finally {
    if (finished) {
      void reader.cancel().catch(() => undefined);
    }
  }

  if (!finished) {
    throw new AiStreamError('ai_upstream', 'The connection was interrupted before the answer finished.');
  }
}
