import { ApiError } from '../../api/client';
import { AiStreamError } from './stream';

export interface ChatErrorInfo {
  code: string;
  message: string;
  /** the AI feature is not configured (or was switched off) for this company */
  notConfigured?: boolean;
}

const BY_CODE: Record<string, string> = {
  ai_auth: 'The AI provider rejected the API key. Ask your company admin to check it in AI settings.',
  ai_rate_limited: 'The AI provider is rate limiting requests. Wait a moment and try again.',
  ai_model_not_found: 'The configured model or deployment was not found. Ask your company admin to check the model name.',
  ai_timeout: 'The AI provider took too long to answer. Try again, or use a smaller selection.',
  ai_key_unreadable: 'The stored API key could not be read. Ask your company admin to enter it again.',
  rate_limited: 'Slow down — you are sending AI requests too quickly. Wait a few seconds and try again.',
  ai_shared_busy: 'The shared AI model is busy with other requests right now. Wait a moment and try again; nothing was used.',
};

/** Turns any failure of a chat request into the message shown in the error row. */
export function describeChatError(err: unknown): ChatErrorInfo {
  if (err instanceof AiStreamError) {
    return { code: err.code, message: BY_CODE[err.code] ?? err.message };
  }

  if (err instanceof ApiError) {
    const reason = (err.details as { reason?: unknown } | undefined)?.reason;
    if (err.status === 409 && reason === 'ai_not_configured') {
      return { code: 'ai_not_configured', message: "AI isn't set up for your company yet.", notConfigured: true };
    }

    if (err.status === 409 && reason === 'ai_shared_unavailable') {
      return { code: 'ai_shared_unavailable', message: err.message || 'The shared AI model is not available right now.', notConfigured: true };
    }

    if (err.status === 429 || err.code === 'rate_limited') {
      return { code: 'rate_limited', message: BY_CODE.rate_limited };
    }

    if (typeof reason === 'string' && BY_CODE[reason]) {
      return { code: reason, message: BY_CODE[reason] };
    }

    if (err.status === 401) {
      return { code: 'unauthenticated', message: 'Your session has expired. Please sign in again.' };
    }

    if (err.status === 403) {
      return { code: 'forbidden', message: "You don't have permission to use the AI Assistant." };
    }

    if (err.status === 413) {
      return { code: 'too_large', message: 'The document or selection is too large to send. Select a smaller part and try again.' };
    }

    return { code: err.code, message: err.message || 'The AI request failed.' };
  }

  if (err instanceof TypeError) {
    return { code: 'network', message: "Couldn't reach the server. Check your connection and try again." };
  }

  return { code: 'internal', message: err instanceof Error && err.message ? err.message : 'The AI request failed.' };
}

export const isAbort = (err: unknown): boolean => (err as { name?: string } | null)?.name === 'AbortError';
