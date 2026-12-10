import { AiError, parseSse, readText, upstreamRequest } from './net.js';

export type AiProviderId = 'openai' | 'anthropic' | 'copilot';
export const PROVIDER_IDS: readonly AiProviderId[] = ['openai', 'anthropic', 'copilot'];

export const PROVIDER_LABELS: Record<AiProviderId, string> = {
  openai: 'OpenAI',
  anthropic: 'Claude (Anthropic)',
  copilot: 'Microsoft Copilot (Azure OpenAI)',
};

export const DEFAULT_MODELS: Record<AiProviderId, string> = {
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-sonnet-5-5',
  copilot: '',
};

export const DEFAULT_AZURE_API_VERSION = '2024-10-21';

export interface ResolvedProvider {
  provider: AiProviderId;
  apiKey: string;
  model: string;
  endpoint: string | null;
  apiVersion: string | null;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface CompletionParams {
  system: string;
  messages: ChatMessage[];
  maxTokens: number;
  signal: AbortSignal;
  timeoutSignal: AbortSignal;
  allowPrivate: boolean;
}

export type ProviderEvent = { delta: string } | { usage: { inputTokens?: number; outputTokens?: number } } | { truncated: true };

interface Built {
  url: URL;
  headers: Record<string, string>;
  body: string;
}

function join(base: string, suffix: string): string {
  return `${base.replace(/\/+$/, '')}${suffix}`;
}

function build(cfg: ResolvedProvider, p: CompletionParams): Built {
  const json = { 'content-type': 'application/json', accept: 'text/event-stream' };
  const turns = p.messages.map((m) => ({ role: m.role, content: m.content }));

  if (cfg.provider === 'anthropic') {
    const base = cfg.endpoint ?? 'https://api.anthropic.com';
    const root = /\/v1$/.test(base) ? base : join(base, '/v1');
    return {
      url: new URL(join(root, '/messages')),
      headers: { ...json, 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: p.maxTokens,
        system: p.system,
        messages: turns,
        stream: true,
        // Claude 5.x models reason silently for 10-20s before the first word and reject `disabled`; this keeps them answering straight away.
        ...(/^claude-(sonnet|opus|haiku)-5/.test(cfg.model) ? { thinking: { type: 'between_tools' } } : {}),
      }),
    };
  }

  const chat = [{ role: 'system', content: p.system }, ...turns];
  if (cfg.provider === 'copilot') {
    if (!cfg.endpoint) throw new AiError('ai_not_configured', 'An Azure OpenAI endpoint is required.');
    const api = encodeURIComponent(cfg.apiVersion || DEFAULT_AZURE_API_VERSION);
    return {
      url: new URL(`${join(cfg.endpoint, `/openai/deployments/${encodeURIComponent(cfg.model)}/chat/completions`)}?api-version=${api}`),
      headers: { ...json, 'api-key': cfg.apiKey },
      body: JSON.stringify({ messages: chat, max_completion_tokens: p.maxTokens, stream: true }),
    };
  }

  const base = cfg.endpoint ?? 'https://api.openai.com/v1';
  return {
    url: new URL(join(base, '/chat/completions')),
    headers: { ...json, authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ model: cfg.model, messages: chat, max_completion_tokens: p.maxTokens, stream: true }),
  };
}

function scrub(text: string, secret: string): string {
  return secret ? text.split(secret).join('[redacted]') : text;
}

function upstreamMessage(raw: string, secret: string): string {
  let msg = raw;
  try {
    const j = JSON.parse(raw) as { error?: { message?: string } | string; message?: string };
    msg = typeof j.error === 'string' ? j.error : (j.error?.message ?? j.message ?? raw);
  } catch {
    /* not json */
  }
  return scrub(msg.replace(/\s+/g, ' ').trim(), secret).slice(0, 300);
}

function httpError(status: number, raw: string, secret: string): AiError {
  if (status === 401 || status === 403) return new AiError('ai_auth', 'The provider rejected the API key (or it has no access to this model).');
  if (status === 404) return new AiError('ai_model_not_found', 'Model or deployment not found. Check the model name and the endpoint.');
  if (status === 429) return new AiError('ai_rate_limited', 'The provider rate-limited the request or the quota is exhausted.');
  if (status >= 500) return new AiError('ai_upstream', `The provider is temporarily unavailable (HTTP ${status}).`);
  const detail = upstreamMessage(raw, secret);
  return new AiError('ai_bad_request', detail ? `The provider rejected the request: ${detail}` : `The provider rejected the request (HTTP ${status}).`);
}

function networkError(e: unknown, p: CompletionParams): AiError {
  if (e instanceof AiError) return e;
  if (p.timeoutSignal.aborted) return new AiError('ai_timeout', 'The provider took too long to respond.');
  const err = e as NodeJS.ErrnoException & { cause?: NodeJS.ErrnoException };
  const code = err.code ?? err.cause?.code ?? '';
  if (code === 'EMDHUBBLOCKED') return new AiError('validation', 'That endpoint resolves to a private or local address, which is not allowed.');
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new AiError('ai_upstream', 'Could not reach the endpoint (host name not found).');
  if (code === 'ECONNREFUSED') return new AiError('ai_upstream', 'Could not reach the endpoint (connection refused).');
  if (/CERT|SSL|TLS/i.test(code) || /certificate/i.test(err.message ?? '')) {
    return new AiError('ai_upstream', 'The endpoint TLS certificate could not be verified.');
  }
  return new AiError('ai_upstream', 'Could not reach the provider. Check the endpoint and your network.');
}

/** Streams a completion from the configured provider as normalised events. Throws AiError on failure. */
export async function* streamCompletion(cfg: ResolvedProvider, p: CompletionParams): AsyncGenerator<ProviderEvent> {
  const built = build(cfg, p);
  let res;
  try {
    res = await upstreamRequest(built.url, { method: 'POST', headers: built.headers, body: built.body, signal: p.signal, allowPrivate: p.allowPrivate });
  } catch (e) {
    throw networkError(e, p);
  }
  if (res.status < 200 || res.status >= 300) throw httpError(res.status, await readText(res.body, 8 * 1024), cfg.apiKey);

  try {
    for await (const msg of parseSse(res.body)) {
      if (msg.data === '[DONE]') return;
      let j: any;
      try {
        j = JSON.parse(msg.data);
      } catch {
        continue;
      }
      if (cfg.provider === 'anthropic') {
        if (msg.event === 'error' || j.type === 'error') {
          const t = j.error?.type as string | undefined;
          throw new AiError(t === 'rate_limit_error' || t === 'overloaded_error' ? 'ai_rate_limited' : 'ai_upstream', scrub(String(j.error?.message ?? 'The provider reported an error.'), cfg.apiKey).slice(0, 300));
        }
        if (j.type === 'content_block_delta' && j.delta?.type === 'text_delta' && typeof j.delta.text === 'string') yield { delta: j.delta.text };
        else if (j.type === 'message_start' && j.message?.usage) yield { usage: { inputTokens: j.message.usage.input_tokens } };
        else if (j.type === 'message_delta') {
          if (j.delta?.stop_reason === 'max_tokens') yield { truncated: true };
          if (j.usage) yield { usage: { outputTokens: j.usage.output_tokens } };
        } else if (j.type === 'message_stop') return;
      } else {
        if (j.error) throw new AiError('ai_upstream', scrub(String(j.error.message ?? 'The provider reported an error.'), cfg.apiKey).slice(0, 300));
        const text = j.choices?.[0]?.delta?.content;
        if (typeof text === 'string' && text) yield { delta: text };
        if (j.choices?.[0]?.finish_reason === 'length') yield { truncated: true };
        if (j.usage) yield { usage: { inputTokens: j.usage.prompt_tokens, outputTokens: j.usage.completion_tokens } };
      }
    }
  } catch (e) {
    throw networkError(e, p);
  }
}
