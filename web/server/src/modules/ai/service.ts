import type { AppContext } from '../../context.js';
import { errors } from '../../lib/errors.js';
import { nowIso } from '../../lib/ids.js';
import type { DocumentService } from '../documents/service.js';
import { keyHint, type SecretBox } from './secrets.js';
import { AiError, normalizeEndpoint } from './net.js';
import { buildSystemPrompt, type AiAction } from './prompt.js';
import {
  DEFAULT_MODELS,
  PROVIDER_IDS,
  PROVIDER_LABELS,
  streamCompletion,
  type AiProviderId,
  type ChatMessage,
  type ChatProviderId,
  type ResolvedProvider,
} from './providers.js';
import { SharedLlm, type SharedLlmConfig, type SharedLlmPatch, type SharedTestResult } from './shared.js';

export type AiSource = 'own' | 'shared';

interface ProviderRow {
  company_id: string;
  provider: AiProviderId;
  api_key_enc: string | null;
  key_hint: string | null;
  model: string;
  endpoint: string | null;
  api_version: string | null;
  enabled: number;
  last_test_ok: number | null;
  last_test_at: string | null;
  last_test_message: string | null;
  last_test_ms: number | null;
  updated_at: string;
}

interface SettingsRow {
  company_id: string;
  enabled: number;
  default_provider: AiProviderId | null;
  guidelines: string;
  source: AiSource;
}

export interface AiProviderConfig {
  provider: AiProviderId;
  label: string;
  enabled: boolean;
  hasKey: boolean;
  keyHint: string | null;
  model: string;
  endpoint: string | null;
  apiVersion: string | null;
  updatedAt: string | null;
  lastTest: { ok: boolean; at: string; message: string; latencyMs: number | null } | null;
}

export interface AiSettings {
  enabled: boolean;
  /** whether the company uses its own provider keys or the shared Cortexa model */
  source: AiSource;
  defaultProvider: AiProviderId | null;
  guidelines: string;
  providers: AiProviderConfig[];
  /** what the platform offers this company; the server address is never included */
  shared: { allowed: boolean; available: boolean; name: string | null; model: string | null; reason: string | null };
  usage: { requests30d: number; byProvider: Record<string, number> };
}

export interface AiStatus {
  available: boolean;
  source: AiSource;
  defaultProvider: ChatProviderId | null;
  providers: { provider: ChatProviderId; label: string; model: string }[];
  canConfigure: boolean;
  /** why AI is unavailable, when the cause is something other than a missing key */
  reason: string | null;
}

export interface ProviderPatch {
  apiKey?: string;
  clearKey?: boolean;
  model?: string;
  endpoint?: string | null;
  apiVersion?: string | null;
  enabled?: boolean;
}

export interface ChatRequest {
  provider?: ChatProviderId;
  documentId?: string;
  documentContent?: string;
  selection?: string;
  messages: ChatMessage[];
  action?: AiAction;
}

export interface PreparedChat {
  cfg: ResolvedProvider;
  system: string;
  messages: ChatMessage[];
  companyId: string;
  userId: string;
  inputChars: number;
  action: string | null;
  /** give up if nothing at all arrives within this time of sending the request */
  firstTokenTimeoutMs: number;
  release(): void;
}

export interface AiLogEntry {
  id: number;
  at: string;
  user: string | null;
  /** only in the platform-wide log */
  company: { name: string; slug: string } | null;
  provider: string;
  model: string;
  action: string | null;
  status: 'ok' | 'error' | 'aborted';
  truncated: boolean;
  durationMs: number | null;
  firstTokenMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  inputChars: number;
  outputChars: number;
  tokensPerSec: number | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface AiLogs {
  entries: AiLogEntry[];
  summary: {
    total: number;
    ok: number;
    error: number;
    aborted: number;
    truncated: number;
    avgFirstTokenMs: number | null;
    avgDurationMs: number | null;
    avgTokensPerSec: number | null;
  };
}

export interface TestResult {
  ok: boolean;
  message: string;
  latencyMs: number | null;
  model: string;
}

const MAX_GUIDELINES = 4000;

class SlidingWindow {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** Returns seconds to wait when the limit is exceeded, otherwise records the hit and returns 0. */
  take(key: string): number {
    const now = Date.now();
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length >= this.max) {
      this.hits.set(key, list);
      return Math.max(1, Math.ceil((list[0]! + this.windowMs - now) / 1000));
    }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (v.every((t) => now - t >= this.windowMs)) this.hits.delete(k);
    return 0;
  }
}

const sse = (event: string, data: unknown): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

export class AiService {
  private readonly chatLimiter: SlidingWindow;
  private readonly testLimiter = new SlidingWindow(10, 60_000);
  private readonly active = new Map<string, number>();
  readonly shared: SharedLlm;

  constructor(
    private readonly ctx: AppContext,
    private readonly secrets: SecretBox,
    private readonly docs: DocumentService,
  ) {
    this.chatLimiter = new SlidingWindow(ctx.config.ai.rateLimitPerMin, 60_000);
    this.shared = new SharedLlm(ctx, secrets);
  }

  // ---------- settings ----------

  private settingsRow(companyId: string): SettingsRow {
    return (
      this.ctx.db.get<SettingsRow>('SELECT * FROM ai_company_settings WHERE company_id = ?', companyId) ?? {
        company_id: companyId,
        enabled: 1,
        default_provider: null,
        guidelines: '',
        source: 'own',
      }
    );
  }

  private ensureSettings(companyId: string): void {
    this.ctx.db.run(
      'INSERT INTO ai_company_settings (company_id, enabled, default_provider, guidelines, updated_at) VALUES (?, 1, NULL, \'\', ?) ON CONFLICT(company_id) DO NOTHING',
      companyId,
      nowIso(),
    );
  }

  private providerRow(companyId: string, provider: AiProviderId): ProviderRow | undefined {
    return this.ctx.db.get<ProviderRow>('SELECT * FROM ai_providers WHERE company_id = ? AND provider = ?', companyId, provider);
  }

  private toConfig(provider: AiProviderId, row: ProviderRow | undefined): AiProviderConfig {
    return {
      provider,
      label: PROVIDER_LABELS[provider],
      enabled: row ? row.enabled === 1 : false,
      hasKey: !!row?.api_key_enc,
      keyHint: row?.key_hint || null,
      model: row?.model || DEFAULT_MODELS[provider],
      endpoint: row?.endpoint ?? null,
      apiVersion: row?.api_version ?? null,
      updatedAt: row?.updated_at ?? null,
      lastTest:
        row && row.last_test_at
          ? { ok: row.last_test_ok === 1, at: row.last_test_at, message: row.last_test_message ?? '', latencyMs: row.last_test_ms }
          : null,
    };
  }

  private isUsable(cfg: AiProviderConfig): boolean {
    if (!cfg.enabled || !cfg.hasKey || !cfg.model) return false;
    return cfg.provider !== 'copilot' || !!cfg.endpoint;
  }

  /** What the platform offers this company. Name and model are only revealed once the company is allowed to use them. */
  private sharedOffer(companyId: string): AiSettings['shared'] {
    const allowed = this.ctx.db.get<{ a: number }>('SELECT shared_llm_allowed AS a FROM companies WHERE id = ?', companyId)?.a === 1;
    const cfg = this.shared.config();
    const platformReason = this.shared.unavailableReason();
    const reason = !allowed ? 'Your platform administrator has not turned on the shared Cortexa AI model for your company.' : platformReason;
    return { allowed, available: allowed && platformReason === null, name: allowed ? cfg.name : null, model: allowed ? cfg.model : null, reason };
  }

  getSettings(companyId: string): AiSettings {
    const s = this.settingsRow(companyId);
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const byProvider: Record<string, number> = {};
    let total = 0;
    for (const r of this.ctx.db.all<{ provider: string; n: number }>(
      'SELECT provider, COUNT(*) AS n FROM ai_usage WHERE company_id = ? AND created_at >= ? GROUP BY provider',
      companyId,
      since,
    )) {
      byProvider[r.provider] = r.n;
      total += r.n;
    }
    return {
      enabled: s.enabled === 1,
      source: s.source,
      defaultProvider: s.default_provider,
      guidelines: s.guidelines,
      providers: PROVIDER_IDS.map((p) => this.toConfig(p, this.providerRow(companyId, p))),
      shared: this.sharedOffer(companyId),
      usage: { requests30d: total, byProvider },
    };
  }

  getStatus(companyId: string, canConfigure: boolean): AiStatus {
    const s = this.getSettings(companyId);
    if (s.source === 'shared') {
      const ok = s.enabled && s.shared.available;
      return {
        available: ok,
        source: 'shared',
        defaultProvider: ok ? 'shared' : null,
        providers: ok ? [{ provider: 'shared', label: s.shared.name ?? 'Cortexa AI', model: s.shared.model ?? '' }] : [],
        canConfigure,
        reason: s.enabled && !ok ? s.shared.reason : null,
      };
    }
    const usable = s.providers.filter((p) => this.isUsable(p));
    const def = usable.find((p) => p.provider === s.defaultProvider)?.provider ?? usable[0]?.provider ?? null;
    return {
      available: s.enabled && usable.length > 0,
      source: 'own',
      defaultProvider: s.enabled ? def : null,
      providers: s.enabled ? usable.map((p) => ({ provider: p.provider, label: p.label, model: p.model })) : [],
      canConfigure,
      reason: null,
    };
  }

  updateSettings(
    companyId: string,
    patch: { enabled?: boolean; source?: AiSource; defaultProvider?: AiProviderId | null; guidelines?: string },
  ): AiSettings {
    if (patch.guidelines !== undefined && patch.guidelines.length > MAX_GUIDELINES) {
      throw errors.validation(`Guidelines are limited to ${MAX_GUIDELINES} characters`);
    }
    if (patch.defaultProvider) {
      const cfg = this.toConfig(patch.defaultProvider, this.providerRow(companyId, patch.defaultProvider));
      if (!cfg.hasKey) throw errors.validation('Configure an API key for that provider first');
    }
    if (patch.source === 'shared') {
      const offer = this.sharedOffer(companyId);
      if (!offer.available) throw errors.validation(offer.reason ?? 'The shared Cortexa AI model is not available', { field: 'source' });
    }
    this.ctx.db.tx(() => {
      this.ensureSettings(companyId);
      const cur = this.settingsRow(companyId);
      this.ctx.db.run(
        'UPDATE ai_company_settings SET enabled = ?, source = ?, default_provider = ?, guidelines = ?, updated_at = ? WHERE company_id = ?',
        patch.enabled === undefined ? cur.enabled : patch.enabled ? 1 : 0,
        patch.source ?? cur.source,
        patch.defaultProvider === undefined ? cur.default_provider : patch.defaultProvider,
        patch.guidelines === undefined ? cur.guidelines : patch.guidelines.trim(),
        nowIso(),
        companyId,
      );
    });
    return this.getSettings(companyId);
  }

  private cleanEndpoint(provider: AiProviderId, value: string | null | undefined): string | null {
    if (value === null || value === undefined || value.trim() === '') return null;
    try {
      return normalizeEndpoint(value, this.ctx.config.ai.allowPrivateEndpoints);
    } catch (e) {
      throw errors.validation(e instanceof AiError ? e.message : 'Invalid endpoint', { field: 'endpoint', provider });
    }
  }

  saveProvider(companyId: string, provider: AiProviderId, patch: ProviderPatch): AiProviderConfig {
    const existing = this.providerRow(companyId, provider);
    if (patch.model !== undefined && patch.model.length > 100) throw errors.validation('Model name is too long', { field: 'model' });
    if (patch.apiKey !== undefined && (patch.apiKey.length < 8 || patch.apiKey.length > 500)) {
      throw errors.validation('API key must be between 8 and 500 characters', { field: 'apiKey' });
    }
    const endpoint = patch.endpoint === undefined ? (existing?.endpoint ?? null) : this.cleanEndpoint(provider, patch.endpoint);
    if (patch.apiVersion !== undefined && patch.apiVersion !== null && !/^[\w.-]{1,40}$/.test(patch.apiVersion)) {
      throw errors.validation('Invalid API version', { field: 'apiVersion' });
    }

    let keyEnc = existing?.api_key_enc ?? null;
    let hint = existing?.key_hint ?? null;
    if (patch.clearKey) {
      keyEnc = null;
      hint = null;
    }
    if (patch.apiKey !== undefined) {
      const key = patch.apiKey.trim();
      keyEnc = this.secrets.encrypt(key);
      hint = keyHint(key);
    }

    this.ctx.db.tx(() => {
      this.ensureSettings(companyId);
      this.ctx.db.run(
        `INSERT INTO ai_providers (company_id, provider, api_key_enc, key_hint, model, endpoint, api_version, enabled, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(company_id, provider) DO UPDATE SET api_key_enc = excluded.api_key_enc, key_hint = excluded.key_hint, model = excluded.model,
           endpoint = excluded.endpoint, api_version = excluded.api_version, enabled = excluded.enabled, updated_at = excluded.updated_at`,
        companyId,
        provider,
        keyEnc,
        hint,
        patch.model === undefined ? (existing?.model ?? '') : patch.model.trim(),
        endpoint,
        patch.apiVersion === undefined ? (existing?.api_version ?? null) : patch.apiVersion,
        patch.enabled === undefined ? (existing ? existing.enabled : 1) : patch.enabled ? 1 : 0,
        nowIso(),
      );
      // Changed credentials/target invalidate the previous test result.
      if (patch.apiKey !== undefined || patch.model !== undefined || patch.endpoint !== undefined || patch.apiVersion !== undefined) {
        this.ctx.db.run(
          'UPDATE ai_providers SET last_test_ok = NULL, last_test_at = NULL, last_test_message = NULL, last_test_ms = NULL WHERE company_id = ? AND provider = ?',
          companyId,
          provider,
        );
      }
      this.repairDefault(companyId);
    });
    return this.toConfig(provider, this.providerRow(companyId, provider));
  }

  /** Keeps default_provider pointing at a usable provider (first usable one becomes default automatically). */
  private repairDefault(companyId: string): void {
    const s = this.settingsRow(companyId);
    const configs = PROVIDER_IDS.map((p) => this.toConfig(p, this.providerRow(companyId, p)));
    const current = configs.find((c) => c.provider === s.default_provider);
    if (current && this.isUsable(current)) return;
    const next = configs.find((c) => this.isUsable(c))?.provider ?? null;
    if (next !== s.default_provider) {
      this.ctx.db.run('UPDATE ai_company_settings SET default_provider = ?, updated_at = ? WHERE company_id = ?', next, nowIso(), companyId);
    }
  }

  deleteProvider(companyId: string, provider: AiProviderId): void {
    this.ctx.db.tx(() => {
      this.ctx.db.run('DELETE FROM ai_providers WHERE company_id = ? AND provider = ?', companyId, provider);
      this.ensureSettings(companyId);
      this.repairDefault(companyId);
    });
  }

  // ---------- resolution ----------

  private resolveStored(companyId: string, provider: AiProviderId, requireEnabled: boolean): ResolvedProvider {
    const row = this.providerRow(companyId, provider);
    const cfg = this.toConfig(provider, row);
    if (!row?.api_key_enc || (requireEnabled && !this.isUsable(cfg))) throw new AiError('ai_not_configured', `${PROVIDER_LABELS[provider]} is not configured.`);
    const apiKey = this.secrets.decrypt(row.api_key_enc);
    if (!apiKey) throw new AiError('ai_key_unreadable', 'The stored API key can no longer be decrypted. Ask a company admin to enter it again.');
    return { provider, apiKey, model: cfg.model, endpoint: row.endpoint, apiVersion: row.api_version };
  }

  // ---------- test connection ----------

  async testConnection(companyId: string, userId: string, provider: AiProviderId, override: ProviderPatch): Promise<TestResult> {
    const wait = this.testLimiter.take(userId);
    if (wait > 0) throw errors.rateLimited(wait);

    const row = this.providerRow(companyId, provider);
    const stored = this.toConfig(provider, row);
    const storedKey = row?.api_key_enc ? this.secrets.decrypt(row.api_key_enc) : null;
    const endpoint = override.endpoint === undefined ? (row?.endpoint ?? null) : this.cleanEndpoint(provider, override.endpoint);
    const apiVersion = override.apiVersion === undefined ? (row?.api_version ?? null) : override.apiVersion;
    const model = (override.model === undefined ? stored.model : override.model.trim()) || DEFAULT_MODELS[provider];
    const apiKey = override.apiKey?.trim() || storedKey;

    const fail = (message: string): TestResult => ({ ok: false, message, latencyMs: null, model });
    if (!apiKey) {
      return fail(row?.api_key_enc ? 'The stored API key can no longer be decrypted. Enter the key again.' : 'Enter an API key to test the connection.');
    }
    if (provider === 'copilot' && !endpoint) return fail('Enter your Azure OpenAI endpoint, e.g. https://<resource>.openai.azure.com');
    if (!model) return fail(provider === 'copilot' ? 'Enter the deployment name of your Azure OpenAI model.' : 'Enter a model name.');

    const cfg: ResolvedProvider = { provider, apiKey, model, endpoint, apiVersion };
    const ac = new AbortController();
    const timeoutSignal = AbortSignal.timeout(30_000);
    const started = Date.now();
    let result: TestResult;
    try {
      for await (const ev of streamCompletion(cfg, {
        system: 'You are a connection test. Reply with the single word: ok',
        messages: [{ role: 'user', content: 'ping' }],
        maxTokens: 32,
        signal: AbortSignal.any([ac.signal, timeoutSignal]),
        timeoutSignal,
        allowPrivate: this.ctx.config.ai.allowPrivateEndpoints,
      })) {
        if ('delta' in ev) break;
      }
      ac.abort();
      const ms = Date.now() - started;
      result = { ok: true, message: `Connected. ${model} responded in ${ms} ms.`, latencyMs: ms, model };
    } catch (e) {
      ac.abort();
      result = fail(e instanceof AiError ? e.message : 'The connection test failed.');
    }

    const matchesStored =
      !!row?.api_key_enc && apiKey === storedKey && model === stored.model && endpoint === (row.endpoint ?? null) && apiVersion === (row.api_version ?? null);
    if (matchesStored) {
      this.ctx.db.run(
        'UPDATE ai_providers SET last_test_ok = ?, last_test_at = ?, last_test_message = ?, last_test_ms = ? WHERE company_id = ? AND provider = ?',
        result.ok ? 1 : 0,
        nowIso(),
        result.message,
        result.latencyMs,
        companyId,
        provider,
      );
    }
    return result;
  }

  // ---------- chat ----------

  /** Validates the request and reserves a streaming slot. Throws regular HTTP errors; call before any bytes are sent. */
  prepareChat(companyId: string, userId: string, req: ChatRequest): PreparedChat {
    const status = this.getStatus(companyId, false);
    const provider = req.provider ?? status.defaultProvider;
    if (!status.available || !provider || !status.providers.some((p) => p.provider === provider)) {
      // The company's own keys are never used as a stand-in when the shared model is chosen but unavailable: that would spend their money unexpectedly.
      throw errors.conflict(status.reason ?? 'AI is not set up for your company yet', { reason: status.source === 'shared' ? 'ai_shared_unavailable' : 'ai_not_configured' });
    }
    let cfg: ResolvedProvider;
    try {
      cfg = provider === 'shared' ? this.shared.resolve() : this.resolveStored(companyId, provider, true);
    } catch (e) {
      if (e instanceof AiError) throw errors.conflict(e.message, { reason: e.code });
      throw e;
    }
    // Checked up front so a busy model rejects the request before it uses up this person's rate-limit allowance.
    if (provider === 'shared' && !this.shared.hasCapacity()) {
      throw errors.conflict('The shared AI model is busy with other requests right now. Please try again in a moment.', { reason: 'ai_shared_busy' });
    }

    let path: string | null = null;
    let content: string | null = req.documentContent ?? null;
    if (req.documentId) {
      const doc = this.docs.get(companyId, req.documentId);
      path = doc.path;
      if (content === null) content = doc.content;
    }

    const wait = this.chatLimiter.take(userId);
    if (wait > 0) throw errors.rateLimited(wait);
    const running = this.active.get(userId) ?? 0;
    if (running >= 2) throw errors.rateLimited(3);
    this.active.set(userId, running + 1);
    const releaseShared = provider === 'shared' ? this.shared.acquire() : null;

    const messages = [...req.messages];
    while (messages.length > 0 && messages[0]!.role !== 'user') messages.shift();
    const guidelines = this.settingsRow(companyId).guidelines;
    const system = buildSystemPrompt({ path, documentContent: content, selection: req.selection ?? null, guidelines, action: req.action ?? null });

    let released = false;
    return {
      cfg,
      system,
      messages,
      companyId,
      userId,
      inputChars: system.length + messages.reduce((n, m) => n + m.content.length, 0),
      action: req.action ?? null,
      firstTokenTimeoutMs: (provider === 'shared' ? this.shared.config().firstResponseTimeoutSeconds : this.ctx.config.ai.firstTokenTimeoutSeconds) * 1000,
      release: () => {
        if (released) return;
        released = true;
        releaseShared?.();
        const n = (this.active.get(userId) ?? 1) - 1;
        if (n <= 0) this.active.delete(userId);
        else this.active.set(userId, n);
      },
    };
  }

  /** Server-sent-events body for a prepared chat. Upstream failures are reported as an `error` event. */
  async *run(p: PreparedChat, signal: AbortSignal): AsyncGenerator<string> {
    const timeoutSignal = AbortSignal.timeout(this.ctx.config.ai.timeoutSeconds * 1000);
    const startedAt = Date.now();
    let firstTokenMs: number | null = null;
    let outputChars = 0;
    let status: 'ok' | 'error' | 'aborted' = 'ok';
    let usage: { inputTokens?: number; outputTokens?: number } = {};
    let truncated = false;
    let failure: { code: string; message: string } | null = null;

    // Stall watchdog: if the model goes quiet, drop the upstream connection (which stops billing) instead of leaving the person waiting.
    const stall = new AbortController();
    const idleMs = this.ctx.config.ai.idleTimeoutSeconds * 1000;
    let stalled = null as 'first' | 'idle' | null;
    let timer: NodeJS.Timeout | undefined;
    const disarm = (): void => clearTimeout(timer);
    const arm = (kind: 'first' | 'idle'): void => {
      disarm();
      timer = setTimeout(() => {
        stalled = kind;
        stall.abort();
      }, kind === 'first' ? p.firstTokenTimeoutMs : idleMs);
    };

    try {
      yield sse('meta', { provider: p.cfg.provider, model: p.cfg.model });
      arm('first');
      for await (const ev of streamCompletion(p.cfg, {
        system: p.system,
        messages: p.messages,
        maxTokens: this.ctx.config.ai.maxOutputTokens,
        signal: AbortSignal.any([signal, timeoutSignal, stall.signal]),
        timeoutSignal,
        allowPrivate: p.cfg.scope ?? this.ctx.config.ai.allowPrivateEndpoints,
      })) {
        if ('delta' in ev) {
          firstTokenMs ??= Date.now() - startedAt;
          outputChars += ev.delta.length;
          // Not counting time spent waiting on a slow reader, which is not the model's fault.
          disarm();
          yield sse('delta', { text: ev.delta });
          arm('idle');
        } else if ('thinking' in ev) arm('idle');
        else if ('truncated' in ev) truncated = true;
        else usage = { ...usage, ...ev.usage };
      }
      disarm();
      yield sse('done', { ...(Object.keys(usage).length > 0 ? { usage } : {}), ...(truncated ? { truncated: true } : {}) });
    } catch (e) {
      if (signal.aborted) status = 'aborted';
      else {
        status = 'error';
        const err = stalled ? this.stallError(stalled, p) : e instanceof AiError ? e : new AiError('ai_upstream', 'The AI request failed.');
        if (!(e instanceof AiError) && !stalled) this.ctx.log.warn({ err: e }, 'ai chat failed');
        failure = { code: err.code, message: err.message };
        yield sse('error', { code: err.code, message: err.message });
      }
    } finally {
      disarm();
      p.release();
      this.recordUsage(p, { status, outputChars, usage, truncated, failure, firstTokenMs, durationMs: Date.now() - startedAt });
    }
  }

  private stallError(kind: 'first' | 'idle', p: PreparedChat): AiError {
    if (kind === 'idle') {
      const s = this.ctx.config.ai.idleTimeoutSeconds;
      return new AiError('ai_stalled', `The AI stopped responding for ${s} seconds, so the request was cancelled to avoid wasting your time and tokens. Please try again.`);
    }
    const s = Math.round(p.firstTokenTimeoutMs / 1000);
    const local = p.cfg.provider === 'shared' ? ' A local model may still be loading; it is usually much faster on the next try.' : '';
    return new AiError('ai_stalled', `The AI did not start answering within ${s} seconds, so the request was cancelled to avoid wasting your time and tokens.${local}`);
  }

  private recordUsage(
    p: PreparedChat,
    r: {
      status: 'ok' | 'error' | 'aborted';
      outputChars: number;
      usage: { inputTokens?: number; outputTokens?: number };
      truncated: boolean;
      failure: { code: string; message: string } | null;
      firstTokenMs: number | null;
      durationMs: number;
    },
  ): void {
    // Prompts and answers are never logged: only timing, size and outcome, so the log is safe to review.
    const fields = {
      companyId: p.companyId,
      userId: p.userId,
      provider: p.cfg.provider,
      model: p.cfg.model,
      action: p.action,
      status: r.status,
      truncated: r.truncated,
      durationMs: r.durationMs,
      firstTokenMs: r.firstTokenMs,
      inputTokens: r.usage.inputTokens ?? null,
      outputTokens: r.usage.outputTokens ?? null,
      inputChars: p.inputChars,
      outputChars: r.outputChars,
      errorCode: r.failure?.code ?? null,
    };
    const slow = (r.firstTokenMs ?? r.durationMs) > 15_000;
    if (r.status === 'error' || r.truncated || slow) this.ctx.log.warn(fields, r.status === 'error' ? 'ai chat error' : r.truncated ? 'ai chat truncated at the output limit' : 'ai chat slow');
    else this.ctx.log.info(fields, 'ai chat');
    try {
      this.ctx.db.run(
        `INSERT INTO ai_usage (company_id, user_id, provider, model, status, input_chars, output_chars, created_at,
           action, duration_ms, first_token_ms, input_tokens, output_tokens, truncated, error_code, error_message)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        p.companyId,
        p.userId,
        p.cfg.provider,
        p.cfg.model,
        r.status,
        p.inputChars,
        r.outputChars,
        nowIso(),
        p.action,
        r.durationMs,
        r.firstTokenMs,
        r.usage.inputTokens ?? null,
        r.usage.outputTokens ?? null,
        r.truncated ? 1 : 0,
        r.failure?.code ?? null,
        r.failure?.message ?? null,
      );
      this.ctx.db.run('DELETE FROM ai_usage WHERE company_id = ? AND created_at < ?', p.companyId, new Date(Date.now() - 90 * 86_400_000).toISOString());
    } catch (e) {
      this.ctx.log.warn({ err: e }, 'could not record ai usage');
    }
  }

  /** Recent AI requests for a company (newest first) plus 30-day totals, for the admin log view. */
  getLogs(companyId: string, limit = 50): AiLogs {
    return this.queryLogs('a.company_id = ?', [companyId], limit);
  }

  /** Requests served by the shared Cortexa model across all companies, so its performance can be monitored. */
  getSharedLogs(limit = 50): AiLogs {
    return this.queryLogs("a.provider = 'shared'", [], limit);
  }

  /** How the people who use the shared model fare, per company, over the last 30 days. */
  getSharedUsageByCompany(): { companyId: string; requests: number; errors: number }[] {
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    return this.ctx.db
      .all<{ company_id: string; n: number; e: number }>(
        "SELECT company_id, COUNT(*) AS n, COALESCE(SUM(status = 'error'), 0) AS e FROM ai_usage WHERE provider = 'shared' AND created_at >= ? GROUP BY company_id",
        since,
      )
      .map((r) => ({ companyId: r.company_id, requests: r.n, errors: r.e }));
  }

  private queryLogs(where: string, params: string[], limit: number): AiLogs {
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const rows = this.ctx.db.all<{
      id: number;
      created_at: string;
      username: string | null;
      company_name: string | null;
      company_slug: string | null;
      provider: string;
      model: string;
      action: string | null;
      status: string;
      truncated: number;
      duration_ms: number | null;
      first_token_ms: number | null;
      input_tokens: number | null;
      output_tokens: number | null;
      input_chars: number;
      output_chars: number;
      error_code: string | null;
      error_message: string | null;
    }>(
      `SELECT a.id, a.created_at, u.username, c.name AS company_name, c.slug AS company_slug, a.provider, a.model, a.action, a.status, a.truncated,
              a.duration_ms, a.first_token_ms, a.input_tokens, a.output_tokens, a.input_chars, a.output_chars, a.error_code, a.error_message
         FROM ai_usage a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN companies c ON c.id = a.company_id
        WHERE ${where} ORDER BY a.id DESC LIMIT ?`,
      ...params,
      Math.min(Math.max(1, Math.floor(limit)), 200),
    );
    const s = this.ctx.db.get<{
      total: number;
      ok: number;
      error: number;
      aborted: number;
      truncated: number;
      ft: number | null;
      dur: number | null;
      tps: number | null;
    }>(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(a.status = 'ok'), 0) AS ok, COALESCE(SUM(a.status = 'error'), 0) AS error, COALESCE(SUM(a.status = 'aborted'), 0) AS aborted,
              COALESCE(SUM(a.truncated), 0) AS truncated, AVG(a.first_token_ms) AS ft, AVG(a.duration_ms) AS dur,
              -- generation speed: tokens produced per second of streaming time (after the first word)
              SUM(CASE WHEN a.status = 'ok' AND a.output_tokens > 0 AND a.first_token_ms IS NOT NULL AND a.duration_ms > a.first_token_ms THEN a.output_tokens END) * 1000.0
                / NULLIF(SUM(CASE WHEN a.status = 'ok' AND a.output_tokens > 0 AND a.first_token_ms IS NOT NULL AND a.duration_ms > a.first_token_ms THEN a.duration_ms - a.first_token_ms END), 0) AS tps
         FROM ai_usage a WHERE ${where} AND a.created_at >= ?`,
      ...params,
      since,
    );
    return {
      entries: rows.map((r) => ({
        id: r.id,
        at: r.created_at,
        user: r.username,
        company: r.company_name && r.company_slug ? { name: r.company_name, slug: r.company_slug } : null,
        provider: r.provider,
        model: r.model,
        action: r.action,
        status: r.status as AiLogEntry['status'],
        truncated: r.truncated === 1,
        durationMs: r.duration_ms,
        firstTokenMs: r.first_token_ms,
        inputTokens: r.input_tokens,
        outputTokens: r.output_tokens,
        inputChars: r.input_chars,
        outputChars: r.output_chars,
        tokensPerSec:
          r.status === 'ok' && r.output_tokens && r.first_token_ms != null && r.duration_ms != null && r.duration_ms > r.first_token_ms
            ? Math.round(((r.output_tokens * 1000) / (r.duration_ms - r.first_token_ms)) * 10) / 10
            : null,
        errorCode: r.error_code,
        errorMessage: r.error_message,
      })),
      summary: {
        total: s?.total ?? 0,
        ok: s?.ok ?? 0,
        error: s?.error ?? 0,
        aborted: s?.aborted ?? 0,
        truncated: s?.truncated ?? 0,
        avgFirstTokenMs: s?.ft == null ? null : Math.round(s.ft),
        avgDurationMs: s?.dur == null ? null : Math.round(s.dur),
        avgTokensPerSec: s?.tps == null ? null : Math.round(s.tps * 10) / 10,
      },
    };
  }

  // ---------- shared model (platform administrator) ----------

  async testShared(userId: string, override: SharedLlmPatch): Promise<SharedTestResult> {
    const wait = this.testLimiter.take(userId);
    if (wait > 0) throw errors.rateLimited(wait);
    return this.shared.test(override);
  }

  saveShared(patch: SharedLlmPatch): SharedLlmConfig {
    return this.shared.save(patch);
  }
}
