import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { aiApi, type AiProviderInput, type AiTestResult } from '../app/aiEndpoints';
import { describeError } from '../app/errors';
import { Badge } from '../app/ui/Badge';
import { ConfirmDialog } from '../app/ui/ConfirmDialog';
import { IconAlert, IconCheck, IconEye, IconEyeOff, IconInfo, IconSparkles } from '../app/ui/icons';
import { Skeleton } from '../app/ui/Skeleton';
import { Spinner } from '../app/ui/Spinner';
import { useToast } from '../app/ui/Toast';
import { ApiError } from '../api/client';
import type { AiProviderConfig, AiProviderId, AiSettings } from '../api/types';
import '../styles/ai.css';
import { AiActivityLog } from './AiActivityLog';
import { AiSourcePicker } from './AiSourcePicker';
import { AiWebAccess, mergeWeb } from './AiWebAccess';

export const MAX_GUIDELINES = 4000;

interface ProviderMeta {
  mono: string;
  help: string;
  suggestions: string[];
  modelLabel: string;
  modelHint?: string;
  endpointRequired: boolean;
  endpointPlaceholder: string;
  apiVersion: boolean;
}

export const PROVIDER_META: Record<AiProviderId, ProviderMeta> = {
  openai: {
    mono: 'O',
    help: 'Create an API key in the OpenAI dashboard under API keys (platform.openai.com). Keys start with sk-.',
    suggestions: ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4o-mini', 'o4-mini'],
    modelLabel: 'Model',
    endpointRequired: false,
    endpointPlaceholder: 'https://api.openai.com/v1',
    apiVersion: false,
  },
  anthropic: {
    mono: 'C',
    help: 'Create an API key in the Anthropic Console under API keys (console.anthropic.com).',
    suggestions: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'],
    modelLabel: 'Model',
    endpointRequired: false,
    endpointPlaceholder: 'https://api.anthropic.com',
    apiVersion: false,
  },
  copilot: {
    mono: 'M',
    help: 'In the Azure portal open your Azure OpenAI / Microsoft Foundry resource, copy a key and the endpoint from Keys and Endpoint, and enter the name of your model deployment.',
    suggestions: [],
    modelLabel: 'Deployment name',
    modelHint: 'The name you gave the model deployment in Azure.',
    endpointRequired: true,
    endpointPlaceholder: 'https://<resource>.openai.azure.com',
    apiVersion: true,
  },
};

export function relativeTime(iso: string, now = Date.now()): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) {
    return '';
  }

  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) {
    return 'just now';
  }

  const units: [number, string][] = [[60, 'minute'], [3600, 'hour'], [86400, 'day']];
  let label = `${Math.round(s / 86400)} days ago`;
  for (let i = 0; i < units.length; i++) {
    const next = units[i + 1]?.[0] ?? Infinity;
    if (s < next) {
      const n = Math.max(1, Math.round(s / units[i][0]));
      label = `${n} ${units[i][1]}${n === 1 ? '' : 's'} ago`;
      break;
    }
  }

  return label;
}

function fieldOf(e: unknown): string | null {
  if (!(e instanceof ApiError) || e.code !== 'validation') {
    return null;
  }

  const d = e.details as { field?: string } | { path?: string }[] | undefined;
  if (Array.isArray(d)) {
    return d[0]?.path ?? null;
  }

  return d?.field ?? null;
}

interface Form { apiKey: string; model: string; endpoint: string; apiVersion: string; enabled: boolean }

const formOf = (cfg: AiProviderConfig): Form => ({
  apiKey: '',
  model: cfg.model ?? '',
  endpoint: cfg.endpoint ?? '',
  apiVersion: cfg.apiVersion ?? '',
  enabled: cfg.enabled,
});

function ProviderCard({ cfg, isDefault, onSaved }: { cfg: AiProviderConfig; isDefault: boolean; onSaved: (cfg: AiProviderConfig) => void }) {
  const meta = PROVIDER_META[cfg.provider];
  const toast = useToast();
  const uid = useId();
  const id = (s: string) => `${uid}-${s}`;
  const [form, setForm] = useState<Form>(() => formOf(cfg));
  const [replacing, setReplacing] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [advanced, setAdvanced] = useState(() => Boolean(cfg.endpoint || cfg.apiVersion) || meta.endpointRequired);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<AiTestResult | { error: string } | null>(null);
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const keyRef = useRef<HTMLInputElement>(null);

  const base = useMemo(() => formOf(cfg), [cfg]);
  // reset the drafts during render when the saved config changes, so no frame shows a stale (or typed) key
  const [seenCfg, setSeenCfg] = useState(cfg);
  if (seenCfg !== cfg) {
    setSeenCfg(cfg);
    setForm(formOf(cfg));
    setReplacing(false);
    setReveal(false);
  }

  const set = (patch: Partial<Form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setError(null);
  };

  const keyEditable = !cfg.hasKey || replacing;
  const dirty =
    form.apiKey.trim() !== '' ||
    form.model !== base.model ||
    form.endpoint !== base.endpoint ||
    form.apiVersion !== base.apiVersion ||
    form.enabled !== base.enabled;

  const payload = (): AiProviderInput => {
    const out: AiProviderInput = {
      model: form.model.trim(),
      endpoint: form.endpoint.trim() || null,
      apiVersion: meta.apiVersion ? form.apiVersion.trim() || null : undefined,
      enabled: form.enabled,
    };
    if (form.apiKey.trim()) {
      out.apiKey = form.apiKey.trim();
    }

    return out;
  };

  const validate = (): { field: string; message: string } | null => {
    if (form.apiKey.trim() && (form.apiKey.trim().length < 8 || form.apiKey.trim().length > 500)) {
      return { field: 'apiKey', message: 'API keys are 8 to 500 characters long.' };
    }

    if (meta.endpointRequired && !form.endpoint.trim()) {
      return { field: 'endpoint', message: 'The endpoint of your Azure OpenAI resource is required.' };
    }

    if (!form.model.trim()) {
      return { field: 'model', message: `${meta.modelLabel} is required.` };
    }

    return null;
  };

  const showError = (e: unknown) => {
    const field = fieldOf(e);
    setError({ field, message: describeError(e) });
    if (field === 'endpoint' || field === 'apiVersion') {
      setAdvanced(true);
    }
  };

  const save = async () => {
    const invalid = validate();
    if (invalid) {
      setError(invalid);
      if (invalid.field === 'endpoint') {
        setAdvanced(true);
      }

      return;
    }

    setSaving(true);
    setError(null);
    try {
      const saved = await aiApi.saveProvider(cfg.provider, payload());
      onSaved(saved);
      toast.success(`${cfg.label} settings saved.`);
    } catch (e) {
      showError(e);
    } finally {
      setSaving(false);
    }
  };

  const runTest = async () => {
    const invalid = validate();
    if (invalid && invalid.field !== 'model') {
      setError(invalid);
      return;
    }

    setTesting(true);
    setTest(null);
    setError(null);
    try {
      const { enabled: _enabled, ...input } = payload();
      setTest(await aiApi.test(cfg.provider, input));
    } catch (e) {
      setTest({ error: describeError(e) });
    } finally {
      setTesting(false);
    }
  };

  const removeKey = async () => {
    const saved = await aiApi.saveProvider(cfg.provider, { clearKey: true });
    onSaved(saved);
    setConfirmRemove(false);
    toast.success(`${cfg.label} key removed.`);
  };

  const status = !cfg.hasKey
    ? ({ tone: 'neutral', label: 'Not configured' } as const)
    : cfg.enabled
      ? ({ tone: 'success', label: 'Enabled' } as const)
      : ({ tone: 'warning', label: 'Configured' } as const);

  const fieldError = (f: string) => (error?.field === f ? error.message : null);
  const canTest = (cfg.hasKey || form.apiKey.trim() !== '') && !testing;

  return (
    <section className="card ai-card" aria-labelledby={id('title')} data-testid={`ai-provider-${cfg.provider}`}>
      <header className="ai-card__head">
        <span className={`ai-mono ai-mono--${cfg.provider}`} aria-hidden="true">{meta.mono}</span>
        <div className="ai-card__title">
          <h2 id={id('title')}>{cfg.label}</h2>
          <div className="ai-badges">
            <Badge tone={status.tone}>{status.label}</Badge>
            {isDefault && cfg.hasKey && <Badge tone="accent">Default</Badge>}
            {cfg.lastTest && (
              <Badge tone={cfg.lastTest.ok ? 'success' : 'danger'} title={cfg.lastTest.message}>
                Last test {cfg.lastTest.ok ? 'passed' : 'failed'} {relativeTime(cfg.lastTest.at)}
              </Badge>
            )}
          </div>
        </div>
        <label className="ai-switch" title={cfg.hasKey ? undefined : 'Add an API key to enable this provider'}>
          <input
            type="checkbox"
            role="switch"
            checked={form.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
            aria-label={`Enable ${cfg.label}`}
          />
          <span className="ai-switch__track" aria-hidden="true" />
          <span className="ai-switch__label">Enabled</span>
        </label>
      </header>

      <p className="app-hint muted ai-help">{meta.help}</p>
      {cfg.provider === 'copilot' && (
        <p className="app-alert app-alert--info ai-note">
          <IconInfo size={16} />
          <span>Microsoft 365 Copilot has no API-key access; this connects to Azure OpenAI / Microsoft Foundry, the Microsoft-hosted route to the same models.</span>
        </p>
      )}

      <div className="ai-grid">
        <div className="field ai-grid__wide">
          <label htmlFor={id('key')}>API key</label>
          <div className="ai-keyrow">
            <div className="ai-keyfield">
              <input
                id={id('key')}
                ref={keyRef}
                className="input"
                type={reveal && keyEditable ? 'text' : 'password'}
                value={form.apiKey}
                onChange={(e) => set({ apiKey: e.target.value })}
                placeholder={cfg.hasKey && !replacing ? (cfg.keyHint ?? '...') : 'Paste your API key'}
                disabled={!keyEditable}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={fieldError('apiKey') ? true : undefined}
                aria-describedby={fieldError('apiKey') ? id('key-err') : id('key-help')}
              />
              {keyEditable && (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon ai-keyfield__toggle"
                  onClick={() => setReveal((v) => !v)}
                  aria-label={reveal ? 'Hide API key' : 'Show API key'}
                  aria-pressed={reveal}
                >
                  {reveal ? <IconEyeOff /> : <IconEye />}
                </button>
              )}
            </div>
            {cfg.hasKey && !replacing && (
              <>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setReplacing(true);
                    setTimeout(() => keyRef.current?.focus(), 0);
                  }}
                >
                  Replace key
                </button>
                <button type="button" className="btn btn-danger" onClick={() => setConfirmRemove(true)}>
                  Remove key
                </button>
              </>
            )}
            {cfg.hasKey && replacing && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setReplacing(false);
                  setReveal(false);
                  set({ apiKey: '' });
                }}
              >
                Keep current key
              </button>
            )}
          </div>
          {fieldError('apiKey') ? (
            <span id={id('key-err')} className="ai-fielderr" role="alert">{fieldError('apiKey')}</span>
          ) : (
            <span id={id('key-help')} className="app-hint muted">
              Stored encrypted and never shown again{cfg.hasKey && cfg.keyHint ? ` (current key ends ${cfg.keyHint.replace(/^\.+/, '…')})` : ''}.
            </span>
          )}
        </div>

        <div className="field">
          <label htmlFor={id('model')}>{meta.modelLabel}</label>
          <input
            id={id('model')}
            className="input"
            value={form.model}
            onChange={(e) => set({ model: e.target.value })}
            list={meta.suggestions.length ? id('models') : undefined}
            autoComplete="off"
            spellCheck={false}
            maxLength={100}
            aria-invalid={fieldError('model') ? true : undefined}
            aria-describedby={fieldError('model') ? id('model-err') : undefined}
          />
          {meta.suggestions.length > 0 && (
            <datalist id={id('models')}>
              {meta.suggestions.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          )}
          {fieldError('model') ? (
            <span id={id('model-err')} className="ai-fielderr" role="alert">{fieldError('model')}</span>
          ) : (
            meta.modelHint && <span className="app-hint muted">{meta.modelHint}</span>
          )}
        </div>

        {meta.endpointRequired && (
          <div className="field">
            <label htmlFor={id('endpoint')}>Endpoint</label>
            <input
              id={id('endpoint')}
              className="input"
              value={form.endpoint}
              onChange={(e) => set({ endpoint: e.target.value })}
              placeholder={meta.endpointPlaceholder}
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              aria-required="true"
              aria-invalid={fieldError('endpoint') ? true : undefined}
              aria-describedby={fieldError('endpoint') ? id('endpoint-err') : undefined}
            />
            {fieldError('endpoint') && <span id={id('endpoint-err')} className="ai-fielderr" role="alert">{fieldError('endpoint')}</span>}
          </div>
        )}
      </div>

      {(!meta.endpointRequired || meta.apiVersion) && (
        <div className="ai-advanced">
          <button
            type="button"
            className="ai-advanced__toggle"
            aria-expanded={advanced}
            aria-controls={id('adv')}
            onClick={() => setAdvanced((v) => !v)}
          >
            <span className={`ai-advanced__chev${advanced ? ' is-open' : ''}`} aria-hidden="true">▸</span> Advanced
          </button>
          {advanced && (
            <div id={id('adv')} className="ai-grid">
              {!meta.endpointRequired && (
                <div className="field">
                  <label htmlFor={id('endpoint')}>Custom base URL (optional)</label>
                  <input
                    id={id('endpoint')}
                    className="input"
                    value={form.endpoint}
                    onChange={(e) => set({ endpoint: e.target.value })}
                    placeholder={meta.endpointPlaceholder}
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={fieldError('endpoint') ? true : undefined}
                    aria-describedby={fieldError('endpoint') ? id('endpoint-err') : id('endpoint-help')}
                  />
                  {fieldError('endpoint') ? (
                    <span id={id('endpoint-err')} className="ai-fielderr" role="alert">{fieldError('endpoint')}</span>
                  ) : (
                    <span id={id('endpoint-help')} className="app-hint muted">Leave empty to use the provider’s own service.</span>
                  )}
                </div>
              )}
              {meta.apiVersion && (
                <div className="field">
                  <label htmlFor={id('apiver')}>API version</label>
                  <input
                    id={id('apiver')}
                    className="input"
                    value={form.apiVersion}
                    onChange={(e) => set({ apiVersion: e.target.value })}
                    placeholder="2024-10-21"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={fieldError('apiVersion') ? true : undefined}
                  />
                  {fieldError('apiVersion') && <span className="ai-fielderr" role="alert">{fieldError('apiVersion')}</span>}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {error && !error.field && (
        <p className="app-alert app-alert--danger" role="alert">
          <IconAlert size={16} />
          <span>{error.message}</span>
        </p>
      )}

      <div className="ai-actions">
        <button type="button" className="btn" onClick={() => void runTest()} disabled={!canTest}>
          {testing && <Spinner size={14} />}
          Test connection
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={!dirty || saving}>
          {saving && <Spinner size={14} />}
          Save
        </button>
        {dirty && (
          <span className="ai-unsaved" role="status">
            <span className="ai-unsaved__dot" aria-hidden="true" /> Unsaved changes
          </span>
        )}
        <div className="ai-testresult" role="status" aria-live="polite" data-testid={`ai-test-${cfg.provider}`}>
          {testing && <span className="muted">Testing connection…</span>}
          {!testing && test && 'error' in test && (
            <span className="ai-result ai-result--bad"><IconAlert size={14} /> Test failed: {test.error}</span>
          )}
          {!testing && test && 'ok' in test && test.ok && (
            <span className="ai-result ai-result--ok">
              <IconCheck size={14} /> Connection works - {test.model}
              {test.latencyMs != null ? ` · ${test.latencyMs} ms` : ''}
            </span>
          )}
          {!testing && test && 'ok' in test && !test.ok && (
            <span className="ai-result ai-result--bad"><IconAlert size={14} /> Test failed: {test.message}</span>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmRemove}
        title={`Remove the ${cfg.label} key?`}
        message="The stored key is deleted. People in your company can no longer use this provider until a new key is added."
        confirmLabel="Remove key"
        tone="danger"
        onConfirm={removeKey}
        onCancel={() => setConfirmRemove(false)}
      />
    </section>
  );
}

function Skeletons() {
  return (
    <div className="ai-stack" role="status" aria-label="Loading AI settings">
      {[0, 1, 2].map((i) => (
        <div className="card ai-card" key={i}>
          <div className="ai-card__head">
            <Skeleton width={40} height={40} radius={10} />
            <div className="ai-card__title">
              <Skeleton width={180} height={16} />
              <Skeleton width={110} height={18} radius={9} />
            </div>
          </div>
          <Skeleton width="100%" height={34} style={{ marginTop: 16 }} />
          <Skeleton width="60%" height={34} style={{ marginTop: 10 }} />
        </div>
      ))}
    </div>
  );
}

export function AiSettingsManager() {
  const toast = useToast();
  const uid = useId();
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [defaultProvider, setDefaultProvider] = useState<AiProviderId | ''>('');
  const [guidelines, setGuidelines] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const s = await aiApi.settings();
      // set the drafts in the same batch so the first paint already shows the saved values
      setEnabled(s.enabled);
      setDefaultProvider(s.defaultProvider ?? '');
      setGuidelines(s.guidelines);
      setSettings(s);
    } catch (e) {
      setLoadError(describeError(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (settings) {
      setEnabled(settings.enabled);
    }
  }, [settings?.enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (settings) {
      setDefaultProvider(settings.defaultProvider ?? '');
    }
  }, [settings?.defaultProvider]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (settings) {
      setGuidelines(settings.guidelines);
    }
  }, [settings?.guidelines]); // eslint-disable-line react-hooks/exhaustive-deps

  const globalDirty =
    !!settings && (enabled !== settings.enabled || (defaultProvider || null) !== settings.defaultProvider || guidelines !== settings.guidelines);

  const saveGlobal = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const next = await aiApi.updateSettings({ enabled, defaultProvider: defaultProvider || null, guidelines });
      setSettings(next);
      toast.success('AI settings saved.');
    } catch (e) {
      setSaveError(describeError(e));
    } finally {
      setSaving(false);
    }
  };

  const providerSaved = async (cfg: AiProviderConfig) => {
    setSettings((s) => (s ? { ...s, providers: s.providers.map((p) => (p.provider === cfg.provider ? cfg : p)) } : s));
    try {
      const fresh = await aiApi.settings();
      setSettings((s) => (s ? { ...s, defaultProvider: fresh.defaultProvider, usage: fresh.usage, providers: s.providers } : fresh));
    } catch {
      // the card already shows the saved state
    }
  };

  if (loadError) {
    return (
      <div className="app-alert app-alert--danger" role="alert">
        <IconAlert size={16} />
        <span>{loadError}</span>
        <button type="button" className="btn" onClick={() => void load()}>Retry</button>
      </div>
    );
  }

  if (!settings) {
    return <Skeletons />;
  }

  const usable = settings.providers.filter((p) => p.hasKey);
  const total = settings.usage.requests30d;

  return (
    <div className="ai-stack">
      <AiSourcePicker settings={settings} onChange={(next) => setSettings((s) => (s?.web && next.web ? { ...next, web: mergeWeb(s.web, next.web) } : next))} />
      <section className="card ai-card" aria-labelledby={`${uid}-general`}>
        <h2 id={`${uid}-general`} className="ai-card__h">General</h2>
        <div className="ai-general">
          <label className="ai-switch ai-switch--master">
            <input type="checkbox" role="switch" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span className="ai-switch__track" aria-hidden="true" />
            <span className="ai-switch__label">
              <strong>Enable AI Assistant for the company</strong>
              <span className="app-hint muted">When off, nobody in your company can use the AI panel.</span>
            </span>
          </label>
          <div className="field ai-default">
            <label htmlFor={`${uid}-default`}>Default provider</label>
            <select
              id={`${uid}-default`}
              className="input"
              value={defaultProvider}
              onChange={(e) => setDefaultProvider(e.target.value as AiProviderId | '')}
              disabled={usable.length === 0}
            >
              <option value="">{usable.length === 0 ? 'Add an API key first' : 'Automatic (first available)'}</option>
              {usable.map((p) => (
                <option key={p.provider} value={p.provider}>{p.label}</option>
              ))}
            </select>
          </div>
        </div>
      </section>

      <div className="ai-providers">
        {settings.providers.map((p) => (
          <ProviderCard key={p.provider} cfg={p} isDefault={settings.defaultProvider === p.provider} onSaved={(c) => void providerSaved(c)} />
        ))}
      </div>

      <section className="card ai-card" aria-labelledby={`${uid}-guidelines`}>
        <h2 id={`${uid}-guidelines`} className="ai-card__h">Company writing guidelines</h2>
        <div className="field">
          <label htmlFor={`${uid}-gl`} className="sr-only">Company writing guidelines</label>
          <textarea
            id={`${uid}-gl`}
            className="input ai-textarea"
            rows={6}
            maxLength={MAX_GUIDELINES}
            value={guidelines}
            onChange={(e) => setGuidelines(e.target.value)}
            placeholder="e.g. Use British English. Address the reader as “you”. Product names are always capitalised."
            aria-describedby={`${uid}-gl-help`}
          />
          <div className="ai-counter-row">
            <span id={`${uid}-gl-help`} className="app-hint muted">Appended to every AI request - tone of voice, terminology, formatting rules</span>
            <span className={`app-hint ai-counter${guidelines.length > MAX_GUIDELINES - 200 ? ' is-near' : ''}`} aria-live="polite">
              {guidelines.length} / {MAX_GUIDELINES}
            </span>
          </div>
        </div>
        {saveError && (
          <p className="app-alert app-alert--danger" role="alert">
            <IconAlert size={16} />
            <span>{saveError}</span>
          </p>
        )}
        <div className="ai-actions">
          <button type="button" className="btn btn-primary" onClick={() => void saveGlobal()} disabled={!globalDirty || saving}>
            {saving && <Spinner size={14} />}
            Save settings
          </button>
          {globalDirty && (
            <span className="ai-unsaved" role="status">
              <span className="ai-unsaved__dot" aria-hidden="true" /> Unsaved changes
            </span>
          )}
        </div>
      </section>

      {settings.web && <AiWebAccess web={settings.web} onChange={(web) => setSettings((s) => (s ? { ...s, web } : s))} />}

      <p className="app-hint muted ai-usage" data-testid="ai-usage">
        <IconSparkles size={13} /> {total} {total === 1 ? 'request' : 'requests'} in the last 30 days
        {total > 0 && (
          <>
            {' ('}
            {[
              ...settings.providers
                .filter((p) => (settings.usage.byProvider[p.provider] ?? 0) > 0)
                .map((p) => `${p.label}: ${settings.usage.byProvider[p.provider]}`),
              ...((settings.usage.byProvider.shared ?? 0) > 0 ? [`Cortexa shared model: ${settings.usage.byProvider.shared}`] : []),
            ].join(', ')}
            {')'}
          </>
        )}
      </p>
      <AiActivityLog />
    </div>
  );
}
