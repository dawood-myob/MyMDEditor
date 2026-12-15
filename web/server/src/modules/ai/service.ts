import type { AppContext } from '../../context.js';
import { errors } from '../../lib/errors.js';
import { nowIso } from '../../lib/ids.js';
import type { DocumentService } from '../documents/service.js';
import { keyHint, type SecretBox } from './secrets.js';
import { AiError, normalizeEndpoint } from './net.js';
import { buildSystemPrompt, buildWebBlock, type AiAction, type WebPromptItem } from './prompt.js';
import {
  MAX_URLS,
  SEARCH_IDS,
  SEARCH_LABELS,
  extractUrls,
  readPage,
  tavilyExtract,
  webSearch,
  type SearchProviderId,
  type WebOptions,
} from './web.js';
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
  web_reading: number;
  default_search: SearchProviderId | null;
}

interface SearchRow {
  company_id: string;
  provider: SearchProviderId;
  api_key_enc: string | null;
  key_hint: string | null;
  enabled: number;
  last_test_ok: number | null;
  last_test_at: string | null;
  last_test_message: string | null;
  last_test_ms: number | null;
  updated_at: string;
}

export interface SearchProviderConfig {
  provider: SearchProviderId;
  label: string;
  enabled: boolean;
  hasKey: boolean;
  keyHint: string | null;
  updatedAt: string | null;
  lastTest: { ok: boolean; at: string; message: string; latencyMs: number | null } | null;
}

export interface SearchProviderPatch {
  apiKey?: string;
  clearKey?: boolean;
  enabled?: boolean;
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
  /** reading links people paste into the chat, and searching the web with the company's own search keys */
  web: { reading: boolean; defaultSearch: SearchProviderId | null; search: SearchProviderConfig[] };
}

export interface AiStatus {
  available: boolean;
  source: AiSource;
  defaultProvider: ChatProviderId | null;
  providers: { provider: ChatProviderId; label: string; model: string }[];
  canConfigure: boolean;
  /** why AI is unavailable, when the cause is something other than a missing key */
  reason: string | null;
  web: { reading: boolean; search: { provider: SearchProviderId; label: string } | null };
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
  /** the person switched "search the web" on for this message */
  webSearch?: boolean;
}

/** What to fetch from the internet before the model answers, decided when the request is accepted. */
interface WebPlan {
  urls: string[];
  query: string | null;
  search: { provider: SearchProviderId; apiKey: string } | null;
  /** lets pages that need a real browser be read through Tavily, when the company has a Tavily key */
  tavilyKey: string | null;
  failures: { url: string; reason: string }[];
}

interface WebGathered {
  block: string | null;
  sources: { kind: 'page' | 'search'; title: string; url: string }[];
  failures: { url: string; reason: string }[];
  query: string | null;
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
  web: WebPlan | null;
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

export interface SearchTestResult {
  ok: boolean;
  message: string;
  latencyMs: number | null;
  results: number;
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
  private readonly webOpts: WebOptions;
  /** public pages are the same for everyone, so a short cache saves repeat downloads in a conversation */
  private readonly pageCache = new Map<string, { at: number; page: { url: string; title: string; text: string } }>();
  readonly shared: SharedLlm;

  constructor(
    private readonly ctx: AppContext,
    private readonly secrets: SecretBox,
    private readonly docs: DocumentService,
  ) {
    this.chatLimiter = new SlidingWindow(ctx.config.ai.rateLimitPerMin, 60_000);
    this.shared = new SharedLlm(ctx, secrets);
    this.webOpts = { allowPrivate: ctx.config.ai.webAllowPrivate, searchBase: ctx.config.ai.searchBaseUrl };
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
        web_reading: 1,
        default_search: null,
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
      web: {
        reading: s.web_reading === 1,
        defaultSearch: this.usableSearch(companyId)?.provider ?? null,
        search: SEARCH_IDS.map((p) => this.toSearchConfig(p, this.searchRow(companyId, p))),
      },
    };
  }

  private webStatus(companyId: string): AiStatus['web'] {
    const s = this.settingsRow(companyId);
    const search = this.usableSearch(companyId);
    return { reading: s.web_reading === 1, search: search ? { provider: search.provider, label: SEARCH_LABELS[search.provider] } : null };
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
        web: this.webStatus(companyId),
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
      web: this.webStatus(companyId),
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

  // ---------- web access (search keys and link reading) ----------

  private searchRow(companyId: string, provider: SearchProviderId): SearchRow | undefined {
    return this.ctx.db.get<SearchRow>('SELECT * FROM ai_search_providers WHERE company_id = ? AND provider = ?', companyId, provider);
  }

  private toSearchConfig(provider: SearchProviderId, row: SearchRow | undefined): SearchProviderConfig {
    return {
      provider,
      label: SEARCH_LABELS[provider],
      enabled: row ? row.enabled === 1 : false,
      hasKey: !!row?.api_key_enc,
      keyHint: row?.key_hint || null,
      updatedAt: row?.updated_at ?? null,
      lastTest:
        row && row.last_test_at
          ? { ok: row.last_test_ok === 1, at: row.last_test_at, message: row.last_test_message ?? '', latencyMs: row.last_test_ms }
          : null,
    };
  }

  /** The search provider chat requests use: the chosen default when it is usable, otherwise the first usable one. */
  private usableSearch(companyId: string): { provider: SearchProviderId } | null {
    const rows = this.ctx.db.all<SearchRow>('SELECT * FROM ai_search_providers WHERE company_id = ? AND enabled = 1 AND api_key_enc IS NOT NULL', companyId);
    if (rows.length === 0) return null;
    const preferred = this.settingsRow(companyId).default_search;
    const row = rows.find((r) => r.provider === preferred) ?? SEARCH_IDS.map((id) => rows.find((r) => r.provider === id)).find((r) => !!r);
    return row ? { provider: row.provider } : null;
  }

  updateWebSettings(companyId: string, patch: { reading?: boolean; defaultSearch?: SearchProviderId | null }): AiSettings {
    if (patch.defaultSearch) {
      const cfg = this.toSearchConfig(patch.defaultSearch, this.searchRow(companyId, patch.defaultSearch));
      if (!cfg.hasKey || !cfg.enabled) throw errors.validation('Add and enable an API key for that search provider first', { field: 'defaultSearch' });
    }
    this.ctx.db.tx(() => {
      this.ensureSettings(companyId);
      const cur = this.settingsRow(companyId);
      this.ctx.db.run(
        'UPDATE ai_company_settings SET web_reading = ?, default_search = ?, updated_at = ? WHERE company_id = ?',
        patch.reading === undefined ? cur.web_reading : patch.reading ? 1 : 0,
        patch.defaultSearch === undefined ? cur.default_search : patch.defaultSearch,
        nowIso(),
        companyId,
      );
    });
    return this.getSettings(companyId);
  }

  saveSearchProvider(companyId: string, provider: SearchProviderId, patch: SearchProviderPatch): SearchProviderConfig {
    if (patch.apiKey !== undefined && (patch.apiKey.trim().length < 8 || patch.apiKey.trim().length > 500)) {
      throw errors.validation('API key must be between 8 and 500 characters', { field: 'apiKey' });
    }
    const existing = this.searchRow(companyId, provider);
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
        `INSERT INTO ai_search_providers (company_id, provider, api_key_enc, key_hint, enabled, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(company_id, provider) DO UPDATE SET api_key_enc = excluded.api_key_enc, key_hint = excluded.key_hint, enabled = excluded.enabled, updated_at = excluded.updated_at`,
        companyId,
        provider,
        keyEnc,
        hint,
        patch.enabled === undefined ? (existing ? existing.enabled : 1) : patch.enabled ? 1 : 0,
        nowIso(),
      );
      if (patch.apiKey !== undefined || patch.clearKey) {
        this.ctx.db.run(
          'UPDATE ai_search_providers SET last_test_ok = NULL, last_test_at = NULL, last_test_message = NULL, last_test_ms = NULL WHERE company_id = ? AND provider = ?',
          companyId,
          provider,
        );
      }
      if (!keyEnc) this.ctx.db.run('UPDATE ai_company_settings SET default_search = NULL WHERE company_id = ? AND default_search = ?', companyId, provider);
    });
    return this.toSearchConfig(provider, this.searchRow(companyId, provider));
  }

  deleteSearchProvider(companyId: string, provider: SearchProviderId): void {
    this.ctx.db.tx(() => {
      this.ctx.db.run('DELETE FROM ai_search_providers WHERE company_id = ? AND provider = ?', companyId, provider);
      this.ctx.db.run('UPDATE ai_company_settings SET default_search = NULL WHERE company_id = ? AND default_search = ?', companyId, provider);
    });
  }

  async testSearchProvider(companyId: string, userId: string, provider: SearchProviderId, override: { apiKey?: string }): Promise<SearchTestResult> {
    const wait = this.testLimiter.take(userId);
    if (wait > 0) throw errors.rateLimited(wait);
    const row = this.searchRow(companyId, provider);
    const storedKey = row?.api_key_enc ? this.secrets.decrypt(row.api_key_enc) : null;
    const typed = override.apiKey?.trim();
    const fail = (message: string): SearchTestResult => ({ ok: false, message, latencyMs: null, results: 0 });
    if (typed !== undefined && typed !== '' && (typed.length < 8 || typed.length > 500)) return fail('API keys are 8 to 500 characters long.');
    const apiKey = typed || storedKey;
    if (!apiKey) return fail(row?.api_key_enc ? 'The stored API key can no longer be decrypted. Enter the key again.' : 'Enter an API key to test the connection.');

    const started = Date.now();
    let result: SearchTestResult;
    try {
      const hits = await webSearch(this.webOpts, provider, apiKey, 'What is Markdown?', AbortSignal.timeout(15_000), 1);
      const ms = Date.now() - started;
      result = { ok: true, message: `Connected. ${SEARCH_LABELS[provider]} answered in ${ms} ms.`, latencyMs: ms, results: hits.length };
    } catch (e) {
      result = fail(e instanceof AiError ? e.message : 'The connection test failed.');
    }
    if (row?.api_key_enc && apiKey === storedKey) {
      this.ctx.db.run(
        'UPDATE ai_search_providers SET last_test_ok = ?, last_test_at = ?, last_test_message = ?, last_test_ms = ? WHERE company_id = ? AND provider = ?',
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
    const web = this.planWeb(companyId, messages, req);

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
      web,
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

  private searchKey(companyId: string, provider: SearchProviderId): string | null {
    const row = this.searchRow(companyId, provider);
    return row?.api_key_enc && row.enabled === 1 ? this.secrets.decrypt(row.api_key_enc) : null;
  }

  /** Decides, before anything is sent, which links to read and whether to search. Quick actions (improve, translate, ...) never touch the web. */
  private planWeb(companyId: string, messages: ChatMessage[], req: ChatRequest): WebPlan | null {
    if (req.action && req.action !== 'custom') return null;
    const users = messages.filter((m) => m.role === 'user');
    const last = users[users.length - 1];
    if (!last) return null;
    const failures: { url: string; reason: string }[] = [];

    let urls: string[] = [];
    if (this.settingsRow(companyId).web_reading === 1) {
      urls = extractUrls(last.content);
      // a follow-up such as "now add the pricing" still refers to the link the conversation started with
      for (const m of users.slice(Math.max(0, users.length - 4), users.length - 1).reverse()) {
        if (urls.length > 0) break;
        urls = extractUrls(m.content);
      }
    }

    let search: WebPlan['search'] = null;
    let query: string | null = null;
    const text = last.content.replace(/\s+/g, ' ').trim();
    if (urls.length === 0 && req.webSearch === true && text.split(' ').length >= 3) {
      const found = this.usableSearch(companyId);
      if (found) {
        const apiKey = this.searchKey(companyId, found.provider);
        if (apiKey) {
          search = { provider: found.provider, apiKey };
          query = text.length > 300 ? text.slice(0, 300) : text;
        } else failures.push({ url: 'web search', reason: 'The stored search API key can no longer be decrypted. Ask a company admin to enter it again.' });
      }
    }
    if (urls.length === 0 && !search && failures.length === 0) return null;
    return { urls, query, search, tavilyKey: urls.length > 0 ? this.searchKey(companyId, 'tavily') : null, failures };
  }

  private async fetchPage(plan: WebPlan, link: string, signal: AbortSignal): Promise<{ url: string; title: string; text: string }> {
    const cached = this.pageCache.get(link);
    if (cached && Date.now() - cached.at < 5 * 60_000) return cached.page;
    const page = await readPage(this.webOpts, link, signal);
    let text = page.text;
    if (text.length < 200 && plan.tavilyKey) {
      try {
        const extracted = await tavilyExtract(this.webOpts, plan.tavilyKey, page.url, signal);
        if (extracted && extracted.length > text.length) text = extracted.slice(0, 12_000);
      } catch {
        // the page itself was readable; the extra attempt only helps script-built sites
      }
    }
    if (!text.trim()) throw new AiError('web_empty', 'The page has no readable text (it may need JavaScript to show its content).');
    const out = { url: page.url, title: page.title, text: page.truncated ? `${text}\n[The page continues; only the first part was read.]` : text };
    if (this.pageCache.size >= 50) this.pageCache.delete(this.pageCache.keys().next().value as string);
    this.pageCache.set(link, { at: Date.now(), page: out });
    return out;
  }

  /** Reads the links and runs the search. Never throws: whatever could not be fetched is reported so the model does not guess. */
  private async gatherWeb(plan: WebPlan, signal: AbortSignal): Promise<WebGathered> {
    const items: WebPromptItem[] = [];
    const sources: WebGathered['sources'] = [];
    const failures = [...plan.failures];

    const pages = await Promise.all(
      plan.urls.slice(0, MAX_URLS).map(async (link): Promise<{ link: string; page: { url: string; title: string; text: string } | null; error: string }> => {
        try {
          return { link, page: await this.fetchPage(plan, link, signal), error: '' };
        } catch (e) {
          return { link, page: null, error: e instanceof AiError ? e.message : 'The page could not be read.' };
        }
      }),
    );
    for (const r of pages) {
      if (r.page) {
        items.push({ kind: 'page', url: r.page.url, title: r.page.title || r.page.url, text: r.page.text });
        sources.push({ kind: 'page', title: r.page.title || r.page.url, url: r.page.url });
      } else failures.push({ url: r.link, reason: r.error });
    }

    if (plan.search && plan.query) {
      try {
        const hits = await webSearch(this.webOpts, plan.search.provider, plan.search.apiKey, plan.query, signal);
        for (const h of hits) {
          items.push({ kind: 'search', url: h.url, title: h.title, text: h.snippet });
          sources.push({ kind: 'search', title: h.title, url: h.url });
        }
        if (hits.length === 0) failures.push({ url: 'web search', reason: 'The search returned no results.' });
      } catch (e) {
        failures.push({ url: 'web search', reason: e instanceof AiError ? e.message : 'The search failed.' });
      }
    }

    this.ctx.log.info({ pages: pages.filter((r) => r.page).length, hits: sources.filter((s) => s.kind === 'search').length, failed: failures.length }, 'ai web access');
    const block = items.length > 0 || failures.length > 0 ? buildWebBlock({ items, failures, query: plan.search ? plan.query : null }) : null;
    return { block, sources, failures, query: plan.search ? plan.query : null };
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
      if (p.web) {
        yield sse('web', { reading: p.web.urls.length, searching: p.web.search !== null });
        const found = await this.gatherWeb(p.web, AbortSignal.any([signal, timeoutSignal]));
        if (found.block) {
          p.system += `\n\n${found.block}`;
          p.inputChars += found.block.length;
        }
        yield sse('sources', { sources: found.sources, failures: found.failures, query: found.query });
      }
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
