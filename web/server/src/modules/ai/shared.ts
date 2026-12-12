import type { AppContext } from '../../context.js';
import { errors } from '../../lib/errors.js';
import { nowIso } from '../../lib/ids.js';
import { keyHint, type SecretBox } from './secrets.js';
import { AiError, normalizeLocalEndpoint, readText, upstreamRequest } from './net.js';
import { REASONING_MODES, streamCompletion, type ReasoningMode, type ResolvedProvider } from './providers.js';

interface Row {
  enabled: number;
  name: string;
  endpoint: string | null;
  model: string;
  api_key_enc: string | null;
  key_hint: string | null;
  reasoning: ReasoningMode;
  first_response_timeout_s: number;
  max_concurrent: number;
  last_test_ok: number | null;
  last_test_at: string | null;
  last_test_message: string | null;
  last_test_ms: number | null;
  updated_at: string;
}

export interface SharedLlmConfig {
  enabled: boolean;
  name: string;
  endpoint: string | null;
  model: string;
  hasKey: boolean;
  keyHint: string | null;
  reasoning: ReasoningMode;
  firstResponseTimeoutSeconds: number;
  maxConcurrent: number;
  /** switched on and fully described, so companies that are allowed can use it */
  usable: boolean;
  updatedAt: string | null;
  lastTest: { ok: boolean; at: string; message: string; latencyMs: number | null } | null;
}

export interface SharedLlmPatch {
  enabled?: boolean;
  name?: string;
  endpoint?: string;
  model?: string;
  apiKey?: string;
  clearKey?: boolean;
  reasoning?: ReasoningMode;
  firstResponseTimeoutSeconds?: number;
  maxConcurrent?: number;
}

export interface SharedTestResult {
  ok: boolean;
  message: string;
  latencyMs: number | null;
  model: string;
  /** model names the server says it has, to help pick the right one */
  models: string[];
}

export const SHARED_LIMITS = { timeoutMin: 10, timeoutMax: 900, concurrentMin: 1, concurrentMax: 16 } as const;

/** Browsers/proxies in front of the app give up on a request after a minute or two, so a connection test is bounded. */
const TEST_MAX_SECONDS = 90;

/** The platform-level model that Cortexa hosts for companies (an OpenAI-compatible server such as Ollama on the local network). */
export class SharedLlm {
  private running = 0;

  constructor(
    private readonly ctx: AppContext,
    private readonly secrets: SecretBox,
  ) {}

  private row(): Row | undefined {
    return this.ctx.db.get<Row>('SELECT * FROM platform_llm WHERE id = 1');
  }

  config(): SharedLlmConfig {
    const r = this.row();
    const enabled = r?.enabled === 1;
    const endpoint = r?.endpoint ?? null;
    const model = r?.model ?? '';
    return {
      enabled,
      name: r?.name || 'Cortexa AI',
      endpoint,
      model,
      hasKey: !!r?.api_key_enc,
      keyHint: r?.key_hint ?? null,
      reasoning: r?.reasoning ?? 'off',
      firstResponseTimeoutSeconds: r?.first_response_timeout_s ?? 180,
      maxConcurrent: r?.max_concurrent ?? 3,
      usable: enabled && !!endpoint && !!model,
      updatedAt: r?.updated_at ?? null,
      lastTest: r?.last_test_at ? { ok: r.last_test_ok === 1, at: r.last_test_at, message: r.last_test_message ?? '', latencyMs: r.last_test_ms } : null,
    };
  }

  save(patch: SharedLlmPatch): SharedLlmConfig {
    const cur = this.row();
    const name = patch.name === undefined ? (cur?.name ?? 'Cortexa AI') : patch.name.trim();
    if (name.length < 1 || name.length > 60) throw errors.validation('The display name must be 1 to 60 characters', { field: 'name' });
    const model = patch.model === undefined ? (cur?.model ?? '') : patch.model.trim();
    if (model.length > 100) throw errors.validation('The model name is too long', { field: 'model' });
    if (patch.reasoning !== undefined && !REASONING_MODES.includes(patch.reasoning)) throw errors.validation('Unknown thinking mode', { field: 'reasoning' });
    const timeout = patch.firstResponseTimeoutSeconds ?? cur?.first_response_timeout_s ?? 180;
    if (!Number.isInteger(timeout) || timeout < SHARED_LIMITS.timeoutMin || timeout > SHARED_LIMITS.timeoutMax) {
      throw errors.validation(`The first-response timeout must be between ${SHARED_LIMITS.timeoutMin} and ${SHARED_LIMITS.timeoutMax} seconds`, { field: 'firstResponseTimeoutSeconds' });
    }
    const maxConcurrent = patch.maxConcurrent ?? cur?.max_concurrent ?? 3;
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < SHARED_LIMITS.concurrentMin || maxConcurrent > SHARED_LIMITS.concurrentMax) {
      throw errors.validation(`Simultaneous requests must be between ${SHARED_LIMITS.concurrentMin} and ${SHARED_LIMITS.concurrentMax}`, { field: 'maxConcurrent' });
    }
    if (patch.apiKey !== undefined && (patch.apiKey.trim().length < 1 || patch.apiKey.length > 500)) {
      throw errors.validation('The access key must be 1 to 500 characters', { field: 'apiKey' });
    }
    const endpoint = patch.endpoint === undefined ? (cur?.endpoint ?? null) : this.cleanEndpoint(patch.endpoint);
    const enabled = patch.enabled ?? cur?.enabled === 1;
    if (enabled && (!endpoint || !model)) throw errors.validation('Enter the server address and the model name before switching the shared model on', { field: 'enabled' });

    let keyEnc = cur?.api_key_enc ?? null;
    let hint = cur?.key_hint ?? null;
    if (patch.clearKey) {
      keyEnc = null;
      hint = null;
    }
    if (patch.apiKey !== undefined) {
      const key = patch.apiKey.trim();
      keyEnc = this.secrets.encrypt(key);
      hint = keyHint(key);
    }
    const targetChanged = patch.endpoint !== undefined || patch.model !== undefined || patch.apiKey !== undefined || patch.clearKey === true;
    this.ctx.db.run(
      `INSERT INTO platform_llm (id, enabled, name, endpoint, model, api_key_enc, key_hint, reasoning, first_response_timeout_s, max_concurrent, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, name = excluded.name, endpoint = excluded.endpoint, model = excluded.model,
         api_key_enc = excluded.api_key_enc, key_hint = excluded.key_hint, reasoning = excluded.reasoning,
         first_response_timeout_s = excluded.first_response_timeout_s, max_concurrent = excluded.max_concurrent, updated_at = excluded.updated_at`,
      enabled ? 1 : 0,
      name,
      endpoint,
      model,
      keyEnc,
      hint,
      patch.reasoning ?? cur?.reasoning ?? 'off',
      timeout,
      maxConcurrent,
      nowIso(),
    );
    if (targetChanged) {
      this.ctx.db.run('UPDATE platform_llm SET last_test_ok = NULL, last_test_at = NULL, last_test_message = NULL, last_test_ms = NULL WHERE id = 1');
    }
    return this.config();
  }

  private cleanEndpoint(value: string): string | null {
    if (value.trim() === '') return null;
    try {
      return normalizeLocalEndpoint(value);
    } catch (e) {
      throw errors.validation(e instanceof AiError ? e.message : 'Invalid address', { field: 'endpoint' });
    }
  }

  // ---------- use by companies ----------

  /** Why companies cannot use the model right now, or null when they can. */
  unavailableReason(): string | null {
    const c = this.config();
    if (!c.enabled) return 'The shared Cortexa AI model is switched off.';
    if (!c.usable) return 'The shared Cortexa AI model is not fully set up.';
    return null;
  }

  resolve(): ResolvedProvider {
    const r = this.row();
    const c = this.config();
    if (!c.usable || !r) throw new AiError('ai_not_configured', 'The shared Cortexa AI model is not available.');
    let apiKey = '';
    if (r.api_key_enc) {
      apiKey = this.secrets.decrypt(r.api_key_enc) ?? '';
      if (!apiKey) throw new AiError('ai_key_unreadable', 'The stored access key can no longer be decrypted. Ask the platform administrator to enter it again.');
    }
    return { provider: 'shared', apiKey, model: c.model, endpoint: c.endpoint, apiVersion: null, reasoning: c.reasoning, scope: 'lan', label: c.name };
  }

  hasCapacity(): boolean {
    return this.running < this.config().maxConcurrent;
  }

  /** Reserves one of the simultaneous-request slots; the returned function gives it back (safe to call twice). */
  acquire(): () => void {
    this.running++;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.running = Math.max(0, this.running - 1);
    };
  }

  get activeRequests(): number {
    return this.running;
  }

  // ---------- test ----------

  /** Asks the server which models it has. Best effort: any failure just means "no suggestions". */
  private async listModels(endpoint: string, apiKey: string): Promise<string[]> {
    try {
      const ac = AbortSignal.timeout(10_000);
      const res = await upstreamRequest(new URL(`${endpoint.replace(/\/+$/, '')}/models`), {
        method: 'GET',
        headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
        signal: ac,
        allowPrivate: 'lan',
      });
      if (res.status < 200 || res.status >= 300) return [];
      const j = JSON.parse(await readText(res.body, 256 * 1024)) as { data?: { id?: unknown }[] };
      return (j.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string').slice(0, 100);
    } catch {
      return [];
    }
  }

  /** Tries a tiny completion with the saved settings plus any unsaved overrides, and reports how long the first answer took. */
  async test(override: SharedLlmPatch): Promise<SharedTestResult> {
    const r = this.row();
    const saved = this.config();
    let endpoint: string | null;
    try {
      endpoint = override.endpoint === undefined ? saved.endpoint : this.cleanEndpoint(override.endpoint);
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : 'Invalid address', latencyMs: null, model: override.model ?? saved.model, models: [] };
    }
    const model = (override.model === undefined ? saved.model : override.model).trim();
    const reasoning = override.reasoning ?? saved.reasoning;
    const storedKey = r?.api_key_enc ? this.secrets.decrypt(r.api_key_enc) : null;
    const apiKey = override.clearKey ? '' : (override.apiKey?.trim() ?? storedKey ?? '');
    const fail = (message: string, models: string[] = []): SharedTestResult => ({ ok: false, message, latencyMs: null, model, models });
    if (!endpoint) return fail('Enter the server address first, e.g. http://192.168.1.20:11434/v1');
    if (!model) {
      const models = await this.listModels(endpoint, apiKey);
      return fail(models.length > 0 ? 'The server is reachable. Pick one of its models and test again.' : 'Enter the model name.', models);
    }

    const models = await this.listModels(endpoint, apiKey);
    const limitS = Math.min(override.firstResponseTimeoutSeconds ?? saved.firstResponseTimeoutSeconds, TEST_MAX_SECONDS);
    const timeoutSignal = AbortSignal.timeout(limitS * 1000);
    const ac = new AbortController();
    const cfg: ResolvedProvider = { provider: 'shared', apiKey, model, endpoint, apiVersion: null, reasoning, scope: 'lan' };
    const started = Date.now();
    let result: SharedTestResult;
    try {
      let thinkingOnly = false;
      for await (const ev of streamCompletion(cfg, {
        system: 'You are a connection test. Reply with the single word: ok',
        messages: [{ role: 'user', content: 'ping' }],
        maxTokens: 64,
        signal: AbortSignal.any([ac.signal, timeoutSignal]),
        timeoutSignal,
        allowPrivate: 'lan',
      })) {
        if ('delta' in ev) break;
        if ('thinking' in ev) {
          thinkingOnly = true;
          break;
        }
      }
      ac.abort();
      const ms = Date.now() - started;
      const secs = (ms / 1000).toFixed(1);
      result = {
        ok: true,
        message: thinkingOnly
          ? `Connected. ${model} started working after ${secs} s, but it is "thinking" before it answers. Set Thinking to Off for faster answers.`
          : `Connected. ${model} answered in ${secs} s.`,
        latencyMs: ms,
        model,
        models,
      };
    } catch (e) {
      ac.abort();
      const code = e instanceof AiError ? e.code : '';
      let message = e instanceof AiError ? e.message : 'The connection test failed.';
      if (code === 'ai_timeout') {
        message = `No answer within ${limitS} seconds. A local model can take a few minutes to load the first time. It keeps loading in the background, so try again shortly.`;
      } else if (code === 'ai_bad_request' && reasoning !== 'default') {
        message += ' If the server does not support the Thinking setting, choose "Server default".';
      }
      result = fail(message, models);
    }

    const sameAsSaved = override.endpoint === undefined && override.model === undefined && override.apiKey === undefined && override.reasoning === undefined && !override.clearKey;
    if (sameAsSaved && r) {
      this.ctx.db.run(
        'UPDATE platform_llm SET last_test_ok = ?, last_test_at = ?, last_test_message = ?, last_test_ms = ? WHERE id = 1',
        result.ok ? 1 : 0,
        nowIso(),
        result.message,
        result.latencyMs,
      );
    }
    return result;
  }
}
