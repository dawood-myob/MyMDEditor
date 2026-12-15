import { useId, useRef, useState } from 'react';
import { aiApi, type SearchTestResult } from '../app/aiEndpoints';
import { describeError } from '../app/errors';
import { Badge } from '../app/ui/Badge';
import { ConfirmDialog } from '../app/ui/ConfirmDialog';
import { IconAlert, IconCheck, IconEye, IconEyeOff, IconInfo } from '../app/ui/icons';
import { Spinner } from '../app/ui/Spinner';
import { useToast } from '../app/ui/Toast';
import type { AiWebSettings, SearchProviderConfig, SearchProviderId } from '../api/types';
import { relativeTime } from './AiSettingsManager';

export const SEARCH_META: Record<SearchProviderId, { mono: string; help: string }> = {
  tavily: {
    mono: 'T',
    help: 'Create an API key at app.tavily.com (keys start with tvly-). Tavily is also used to read pages that only show their content with JavaScript.',
  },
  brave: { mono: 'B', help: 'Create a subscription token for the Search plan in the Brave Search API dashboard (brave.com/search/api).' },
  serper: { mono: 'S', help: 'Create an API key at serper.dev. It returns Google search results.' },
  exa: { mono: 'E', help: 'Create an API key in the Exa dashboard (dashboard.exa.ai).' },
};

/** Keeps the previous object for every provider that did not change, so an unsaved draft in another card is not reset. */
export function mergeWeb(prev: AiWebSettings, next: AiWebSettings): AiWebSettings {
  const search = next.search.map((n) => {
    const old = prev.search.find((p) => p.provider === n.provider);
    return old && JSON.stringify(old) === JSON.stringify(n) ? old : n;
  });
  return { reading: next.reading, defaultSearch: next.defaultSearch, search };
}

function SearchCard({ cfg, isDefault, onSaved }: { cfg: SearchProviderConfig; isDefault: boolean; onSaved: () => Promise<void> }) {
  const meta = SEARCH_META[cfg.provider];
  const toast = useToast();
  const uid = useId();
  const id = (s: string) => `${uid}-${s}`;
  const [apiKey, setApiKey] = useState('');
  const [enabled, setEnabled] = useState(cfg.enabled);
  const [replacing, setReplacing] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<SearchTestResult | { error: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const keyRef = useRef<HTMLInputElement>(null);

  // reset the drafts during render when the saved config changes, so no frame shows a stale (or typed) key
  const [seen, setSeen] = useState(cfg);
  if (seen !== cfg) {
    setSeen(cfg);
    setApiKey('');
    setEnabled(cfg.enabled);
    setReplacing(false);
    setReveal(false);
  }

  const key = apiKey.trim();
  const keyEditable = !cfg.hasKey || replacing;
  const dirty = key !== '' || enabled !== cfg.enabled;

  const validateKey = (): string | null => (key !== '' && (key.length < 8 || key.length > 500) ? 'API keys are 8 to 500 characters long.' : null);

  const save = async () => {
    const invalid = validateKey();
    if (invalid) {
      setError(invalid);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await aiApi.saveSearch(cfg.provider, { ...(key ? { apiKey: key } : {}), enabled });
      await onSaved();
      toast.success(`${cfg.label} settings saved.`);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setSaving(false);
    }
  };

  const runTest = async () => {
    const invalid = validateKey();
    if (invalid) {
      setError(invalid);
      return;
    }

    setTesting(true);
    setTest(null);
    setError(null);
    try {
      setTest(await aiApi.testSearch(cfg.provider, key ? { apiKey: key } : {}));
      // a test of the stored key is remembered by the server; show it on the badge
      if (!key) await onSaved();
    } catch (e) {
      setTest({ error: describeError(e) });
    } finally {
      setTesting(false);
    }
  };

  const removeKey = async () => {
    await aiApi.deleteSearch(cfg.provider);
    await onSaved();
    setConfirmRemove(false);
    toast.success(`${cfg.label} key removed.`);
  };

  const status = !cfg.hasKey
    ? ({ tone: 'neutral', label: 'Not configured' } as const)
    : cfg.enabled
      ? ({ tone: 'success', label: 'Enabled' } as const)
      : ({ tone: 'warning', label: 'Configured' } as const);
  const canTest = (cfg.hasKey || key !== '') && !testing;

  return (
    <section className="card ai-card" aria-labelledby={id('title')} data-testid={`ai-search-${cfg.provider}`}>
      <header className="ai-card__head">
        <span className="ai-mono" aria-hidden="true">{meta.mono}</span>
        <div className="ai-card__title">
          <h3 id={id('title')} className="ai-card__h">{cfg.label}</h3>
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
        <label className="ai-switch" title={cfg.hasKey ? undefined : 'Add an API key to enable this search service'}>
          <input type="checkbox" role="switch" checked={enabled} onChange={(e) => { setEnabled(e.target.checked); setError(null); }} aria-label={`Enable ${cfg.label} search`} />
          <span className="ai-switch__track" aria-hidden="true" />
          <span className="ai-switch__label">Enabled</span>
        </label>
      </header>

      <p className="app-hint muted ai-help">{meta.help}</p>

      <div className="field">
        <label htmlFor={id('key')}>API key</label>
        <div className="ai-keyrow">
          <div className="ai-keyfield">
            <input
              id={id('key')}
              ref={keyRef}
              className="input"
              type={reveal && keyEditable ? 'text' : 'password'}
              value={apiKey}
              onChange={(e) => { setApiKey(e.target.value); setError(null); }}
              placeholder={cfg.hasKey && !replacing ? (cfg.keyHint ?? '...') : 'Paste your API key'}
              disabled={!keyEditable}
              autoComplete="off"
              spellCheck={false}
            />
            {keyEditable && (
              <button type="button" className="btn btn-ghost btn-icon ai-keyfield__toggle" onClick={() => setReveal((v) => !v)} aria-label={reveal ? 'Hide API key' : 'Show API key'} aria-pressed={reveal}>
                {reveal ? <IconEyeOff /> : <IconEye />}
              </button>
            )}
          </div>
          {cfg.hasKey && !replacing && (
            <>
              <button type="button" className="btn" onClick={() => { setReplacing(true); setTimeout(() => keyRef.current?.focus(), 0); }}>
                Replace key
              </button>
              <button type="button" className="btn btn-danger" onClick={() => setConfirmRemove(true)}>
                Remove key
              </button>
            </>
          )}
          {cfg.hasKey && replacing && (
            <button type="button" className="btn" onClick={() => { setReplacing(false); setReveal(false); setApiKey(''); }}>
              Keep current key
            </button>
          )}
        </div>
        <span className="app-hint muted">
          Stored encrypted and never shown again{cfg.hasKey && cfg.keyHint ? ` (current key ends ${cfg.keyHint.replace(/^\.+/, '…')})` : ''}.
        </span>
      </div>

      {error && (
        <p className="app-alert app-alert--danger" role="alert">
          <IconAlert size={16} />
          <span>{error}</span>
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
        <div className="ai-testresult" role="status" aria-live="polite" data-testid={`ai-search-test-${cfg.provider}`}>
          {testing && <span className="muted">Testing connection…</span>}
          {!testing && test && 'error' in test && <span className="ai-result ai-result--bad"><IconAlert size={14} /> Test failed: {test.error}</span>}
          {!testing && test && 'ok' in test && test.ok && (
            <span className="ai-result ai-result--ok">
              <IconCheck size={14} /> Search works - {test.results} {test.results === 1 ? 'result' : 'results'}
              {test.latencyMs != null ? ` · ${test.latencyMs} ms` : ''}
            </span>
          )}
          {!testing && test && 'ok' in test && !test.ok && <span className="ai-result ai-result--bad"><IconAlert size={14} /> Test failed: {test.message}</span>}
        </div>
      </div>

      <ConfirmDialog
        open={confirmRemove}
        title={`Remove the ${cfg.label} key?`}
        message="The stored key is deleted. The AI can no longer search the web with this service until a new key is added."
        confirmLabel="Remove key"
        tone="danger"
        onConfirm={removeKey}
        onCancel={() => setConfirmRemove(false)}
      />
    </section>
  );
}

export interface AiWebAccessProps {
  web: AiWebSettings;
  /** receives the new web settings; the parent keeps every other part of its settings untouched */
  onChange: (web: AiWebSettings) => void;
}

/** Company admin: let the AI read pasted links and search the web with the company's own search API keys. */
export function AiWebAccess({ web, onChange }: AiWebAccessProps) {
  const uid = useId();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const usable = web.search.filter((p) => p.hasKey && p.enabled);

  const refresh = async () => {
    try {
      const fresh = await aiApi.settings();
      if (fresh.web) onChange(mergeWeb(web, fresh.web));
    } catch {
      // the change itself was saved; the cards catch up on the next load
    }
  };

  const patch = async (p: { reading?: boolean; defaultSearch?: SearchProviderId | null }) => {
    setBusy(true);
    setError(null);
    try {
      const next = await aiApi.updateWeb(p);
      if (next.web) onChange(mergeWeb(web, next.web));
      toast.success('Web access settings saved.');
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ai-stack" data-testid="ai-web-access">
      <section className="card ai-card" aria-labelledby={`${uid}-web`}>
        <h2 id={`${uid}-web`} className="ai-card__h">Web access</h2>
        <p className="app-hint muted">
          Let the AI use the internet so people can paste a link and ask for a document about it, or search the web while they write.
        </p>
        <div className="ai-general">
          <label className="ai-switch ai-switch--master">
            <input type="checkbox" role="switch" checked={web.reading} disabled={busy} onChange={(e) => void patch({ reading: e.target.checked })} />
            <span className="ai-switch__track" aria-hidden="true" />
            <span className="ai-switch__label">
              <strong>Let the AI read links people paste into the chat</strong>
              <span className="app-hint muted">No key needed. Cortexa fetches up to three public pages per message; private and internal addresses are never opened.</span>
            </span>
          </label>
          <div className="field ai-default">
            <label htmlFor={`${uid}-default`}>Default search service</label>
            <select
              id={`${uid}-default`}
              className="input"
              value={web.defaultSearch ?? ''}
              disabled={busy || usable.length === 0}
              onChange={(e) => void patch({ defaultSearch: (e.target.value || null) as SearchProviderId | null })}
            >
              <option value="">{usable.length === 0 ? 'Add and enable a search key first' : 'Automatic (first available)'}</option>
              {usable.map((p) => (
                <option key={p.provider} value={p.provider}>{p.label}</option>
              ))}
            </select>
          </div>
        </div>
        <p className="app-alert app-alert--info ai-note">
          <IconInfo size={16} />
          <span>
            Searching is chosen per message with the “Search the web” switch in the AI panel. Only the text of that question is sent to the search service, never the document. Pasted links are fetched by the Cortexa server, and page text is passed to your AI provider as reference material.
          </span>
        </p>
        {error && (
          <p className="app-alert app-alert--danger" role="alert">
            <IconAlert size={16} />
            <span>{error}</span>
          </p>
        )}
      </section>

      <div className="ai-providers">
        {web.search.map((p) => (
          <SearchCard key={p.provider} cfg={p} isDefault={web.defaultSearch === p.provider} onSaved={refresh} />
        ))}
      </div>
    </div>
  );
}
