import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import type { Company, ReasoningMode, SharedLlmConfig } from '../api/types';
import { sharedAiApi, type SharedLlmInput, type SharedLlmState, type SharedTestResult } from '../app/aiEndpoints';
import { PageShell } from '../app/AppHeader';
import { platformApi } from '../app/endpoints';
import { describeError } from '../app/errors';
import { Badge } from '../app/ui/Badge';
import { IconAlert, IconCheck, IconEye, IconEyeOff, IconInfo, IconSparkles } from '../app/ui/icons';
import { Skeleton } from '../app/ui/Skeleton';
import { Spinner } from '../app/ui/Spinner';
import { useToast } from '../app/ui/Toast';
import '../styles/ai.css';
import { AiActivityLog } from './AiActivityLog';

interface Form {
  enabled: boolean;
  name: string;
  endpoint: string;
  model: string;
  apiKey: string;
  reasoning: ReasoningMode;
  timeout: string;
  maxConcurrent: string;
}

const REASONING: { value: ReasoningMode; label: string; hint: string }[] = [
  { value: 'off', label: 'Off (fastest, recommended)', hint: 'The model answers straight away.' },
  { value: 'default', label: 'Model default', hint: 'Some models think for a long time before the first word.' },
  { value: 'low', label: 'Low', hint: 'A little thinking.' },
  { value: 'medium', label: 'Medium', hint: 'More thinking, slower answers.' },
  { value: 'high', label: 'High', hint: 'Most thinking, slowest answers.' },
];

const formOf = (c: SharedLlmConfig): Form => ({
  enabled: c.enabled,
  name: c.name,
  endpoint: c.endpoint ?? '',
  model: c.model,
  apiKey: '',
  reasoning: c.reasoning,
  timeout: String(c.firstResponseTimeoutSeconds),
  maxConcurrent: String(c.maxConcurrent),
});

const secs = (ms: number | null) => (ms === null ? '-' : `${(ms / 1000).toFixed(1)}s`);

function toInput(f: Form, includeKey: boolean): SharedLlmInput {
  const input: SharedLlmInput = {
    enabled: f.enabled,
    name: f.name.trim(),
    endpoint: f.endpoint.trim(),
    model: f.model.trim(),
    reasoning: f.reasoning,
    firstResponseTimeoutSeconds: Number(f.timeout),
    maxConcurrent: Number(f.maxConcurrent),
  };
  if (includeKey && f.apiKey.trim()) {
    input.apiKey = f.apiKey.trim();
  }

  return input;
}

export default function SharedAiPage() {
  const uid = useId();
  const id = (s: string) => `${uid}-${s}`;
  const toast = useToast();
  const [state, setState] = useState<SharedLlmState | null>(null);
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [reveal, setReveal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<SharedTestResult | { error: string } | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [s, list] = await Promise.all([sharedAiApi.get(), platformApi.list()]);
      setState(s);
      setCompanies(list);
      setForm(formOf(s.config));
    } catch (e) {
      setLoadError(describeError(e, 'Could not load the shared AI model settings.'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refreshState = async () => {
    try {
      setState(await sharedAiApi.get());
    } catch {
      // the form already shows what was saved
    }
  };

  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setSaveError(null);
    try {
      const config = await sharedAiApi.save(toInput(form, true));
      setState((s) => (s ? { ...s, config } : s));
      setForm(formOf(config));
      setReveal(false);
      toast.success('Shared AI model saved.');
      void refreshState();
    } catch (err) {
      setSaveError(describeError(err));
    } finally {
      setSaving(false);
    }
  };

  const runTest = async () => {
    if (!form) return;
    setTesting(true);
    setTest(null);
    try {
      const result = await sharedAiApi.test(toInput(form, true));
      setTest(result);
      if (result.ok && !form.model.trim() && result.model) {
        set({ model: result.model });
      }
    } catch (err) {
      setTest({ error: describeError(err) });
    } finally {
      setTesting(false);
    }
  };

  const setAllowed = async (company: Company, allowed: boolean) => {
    setPending((s) => new Set(s).add(company.id));
    try {
      const updated = await platformApi.update(company.id, { sharedAiAllowed: allowed });
      setCompanies((list) => (list ?? []).map((c) => (c.id === updated.id ? updated : c)));
      toast.success(`${company.name} ${allowed ? 'can now use' : 'can no longer use'} the shared model.`);
    } catch (err) {
      toast.error(describeError(err));
    } finally {
      setPending((s) => {
        const next = new Set(s);
        next.delete(company.id);
        return next;
      });
    }
  };

  const config = state?.config;
  const dirty = !!(config && form && JSON.stringify(toInput(form, true)) !== JSON.stringify(toInput(formOf(config), true)));
  const modelSuggestions = test && 'models' in test ? test.models : [];
  const usage = new Map((state?.usageByCompany ?? []).map((u) => [u.companyId, u]));
  const allowedCount = (companies ?? []).filter((c) => c.sharedAiAllowed).length;

  return (
    <PageShell crumbs={[{ label: 'Admin console', to: '/platform' }, { label: 'Shared AI model' }]}>
      <div className="app-page__head">
        <div>
          <p className="app-eyebrow">Platform</p>
          <h1 className="app-page__title">
            <IconSparkles size={24} /> Shared AI model
          </h1>
          <p className="muted">Run a local model on your network and let chosen companies use it instead of their own API key.</p>
        </div>
      </div>

      {loadError && (
        <div className="app-alert app-alert--danger" role="alert">
          <IconAlert size={16} />
          <span>{loadError}</span>
          <button type="button" className="btn" onClick={() => void load()}>Retry</button>
        </div>
      )}

      {!loadError && (!state || !form) && (
        <div className="ai-stack" aria-busy="true" aria-label="Loading shared AI model settings">
          <Skeleton height={220} />
          <Skeleton height={140} />
        </div>
      )}

      {state && form && config && (
        <div className="ai-stack">
          <p className="app-alert app-alert--info ai-explainer">
            <IconInfo size={16} />
            <span>
              The server must be able to reach the address, and it is called only from this server. Answers that take too long or stall are
              stopped automatically, so nobody waits for nothing. Prompts and answers are never recorded.
            </span>
          </p>

          <form className="card ai-card" onSubmit={(e) => void save(e)} aria-labelledby={id('title')} data-testid="shared-ai-form">
            <header className="ai-card__head">
              <div className="ai-card__title">
                <h2 id={id('title')}>Local model connection</h2>
                <div className="ai-badges">
                  <Badge tone={config.usable ? 'success' : 'neutral'}>{config.usable ? 'Ready' : config.enabled ? 'Not ready' : 'Off'}</Badge>
                  {config.lastTest && (
                    <Badge tone={config.lastTest.ok ? 'success' : 'danger'} title={config.lastTest.message}>
                      Last test {config.lastTest.ok ? 'passed' : 'failed'}
                      {config.lastTest.latencyMs !== null ? ` in ${secs(config.lastTest.latencyMs)}` : ''}
                    </Badge>
                  )}
                  <Badge tone="neutral">{state.activeRequests} running now</Badge>
                </div>
              </div>
              <label className="ai-switch">
                <input type="checkbox" role="switch" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} aria-label="Use the local model" />
                <span className="ai-switch__track" aria-hidden="true" />
                <span className="ai-switch__label">Use the local model</span>
              </label>
            </header>

            <div className="ai-grid">
              <div className="field ai-grid__wide">
                <label htmlFor={id('endpoint')}>Server address</label>
                <input
                  id={id('endpoint')}
                  className="input"
                  value={form.endpoint}
                  onChange={(e) => set({ endpoint: e.target.value })}
                  placeholder="http://192.168.1.50:11434/v1"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="app-hint muted">An OpenAI-compatible address on your network (Ollama, LM Studio, vLLM…), ending in /v1.</span>
              </div>

              <div className="field">
                <label htmlFor={id('model')}>Model name</label>
                <input
                  id={id('model')}
                  className="input"
                  value={form.model}
                  onChange={(e) => set({ model: e.target.value })}
                  list={modelSuggestions.length ? id('models') : undefined}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={100}
                />
                {modelSuggestions.length > 0 && (
                  <datalist id={id('models')}>
                    {modelSuggestions.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                )}
              </div>

              <div className="field">
                <label htmlFor={id('name')}>Display name</label>
                <input id={id('name')} className="input" value={form.name} onChange={(e) => set({ name: e.target.value })} maxLength={60} autoComplete="off" />
                <span className="app-hint muted">What companies and their users see.</span>
              </div>

              <div className="field ai-grid__wide">
                <label htmlFor={id('key')}>Access key (optional)</label>
                <div className="ai-keyfield">
                  <input
                    id={id('key')}
                    className="input"
                    type={reveal ? 'text' : 'password'}
                    value={form.apiKey}
                    onChange={(e) => set({ apiKey: e.target.value })}
                    placeholder={config.hasKey ? (config.keyHint ?? 'Key saved') : 'Leave empty if the server needs no key'}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button type="button" className="btn btn-ghost btn-icon ai-keyfield__toggle" onClick={() => setReveal((v) => !v)} aria-label={reveal ? 'Hide access key' : 'Show access key'} aria-pressed={reveal}>
                    {reveal ? <IconEyeOff /> : <IconEye />}
                  </button>
                </div>
                <span className="app-hint muted">
                  Stored encrypted and never shown again.
                  {config.hasKey && (
                    <>
                      {' '}
                      <button type="button" className="ai-linkbtn" onClick={() => setForm((f) => (f ? { ...f, apiKey: '' } : f))}>Keep current key</button>
                    </>
                  )}
                </span>
              </div>

              <div className="field">
                <label htmlFor={id('reasoning')}>Thinking</label>
                <select id={id('reasoning')} className="input" value={form.reasoning} onChange={(e) => set({ reasoning: e.target.value as ReasoningMode })}>
                  {REASONING.map((r) => (
                    <option key={r.value} value={r.value}>{r.label}</option>
                  ))}
                </select>
                <span className="app-hint muted">{REASONING.find((r) => r.value === form.reasoning)?.hint}</span>
              </div>

              <div className="field">
                <label htmlFor={id('timeout')}>Wait for the first word (seconds)</label>
                <input id={id('timeout')} className="input" type="number" min={10} max={900} value={form.timeout} onChange={(e) => set({ timeout: e.target.value })} />
                <span className="app-hint muted">A request is stopped if nothing arrives in this time. A cold model can need minutes to load.</span>
              </div>

              <div className="field">
                <label htmlFor={id('conc')}>Requests at the same time</label>
                <input id={id('conc')} className="input" type="number" min={1} max={16} value={form.maxConcurrent} onChange={(e) => set({ maxConcurrent: e.target.value })} />
                <span className="app-hint muted">Extra requests are told the model is busy instead of queueing.</span>
              </div>
            </div>

            {saveError && (
              <p className="app-alert app-alert--danger" role="alert">
                <IconAlert size={16} />
                <span>{saveError}</span>
              </p>
            )}

            {test && (
              <p
                className={`app-alert ${'error' in test || !test.ok ? 'app-alert--danger' : 'app-alert--success'}`}
                role="status"
                data-testid="shared-test-result"
              >
                {'error' in test || !test.ok ? <IconAlert size={16} /> : <IconCheck size={16} />}
                <span>
                  {'error' in test ? test.error : test.message}
                  {'latencyMs' in test && test.latencyMs !== null && ` (${secs(test.latencyMs)})`}
                </span>
              </p>
            )}

            <div className="ai-actions">
              <button type="submit" className="btn btn-primary" disabled={saving || !dirty}>
                {saving && <Spinner size={14} />}
                Save
              </button>
              <button type="button" className="btn" onClick={() => void runTest()} disabled={testing || !form.endpoint.trim()}>
                {testing && <Spinner size={14} />}
                {testing ? 'Testing… this can take a minute' : 'Test connection'}
              </button>
              {dirty && (
                <span className="ai-unsaved" role="status">
                  <span className="ai-unsaved__dot" aria-hidden="true" /> Unsaved changes
                </span>
              )}
            </div>
          </form>

          <section className="card ai-card" aria-labelledby={id('access')} data-testid="shared-ai-access">
            <h2 id={id('access')} className="ai-card__h">
              Which companies can use it {companies && <span className="app-count">{allowedCount} of {companies.length}</span>}
            </h2>
            {!config.usable && <p className="app-hint muted">Companies can be allowed now, but can only choose the model once it is switched on and ready.</p>}
            {companies && companies.length === 0 && <p className="app-hint muted">No companies yet.</p>}
            <ul className="ai-access">
              {(companies ?? []).map((c) => {
                const u = usage.get(c.id);
                return (
                  <li key={c.id} className="ai-access__row">
                    <label className="ai-switch">
                      <input
                        type="checkbox"
                        role="switch"
                        checked={c.sharedAiAllowed}
                        disabled={pending.has(c.id)}
                        onChange={(e) => void setAllowed(c, e.target.checked)}
                        aria-label={`Allow ${c.name} to use the shared model`}
                      />
                      <span className="ai-switch__track" aria-hidden="true" />
                      <span className="ai-switch__label">
                        <strong>{c.name}</strong>
                        <span className="app-hint muted">
                          {u ? `${u.requests} requests in 30 days${u.errors ? `, ${u.errors} failed` : ''}` : 'No requests in 30 days'}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>

          <AiActivityLog scope="platform" />
        </div>
      )}
    </PageShell>
  );
}
