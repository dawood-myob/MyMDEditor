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
}

export interface ChatMeta { provider: string; model: string }
export interface ChatUsage { inputTokens?: number; outputTokens?: number }

export interface ChatHandlers {
  onMeta?: (meta: ChatMeta) => void;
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
