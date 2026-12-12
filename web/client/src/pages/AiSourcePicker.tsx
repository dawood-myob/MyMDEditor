import { useId, useState } from 'react';
import { aiApi } from '../app/aiEndpoints';
import { describeError } from '../app/errors';
import { IconAlert, IconCheck } from '../app/ui/icons';
import { useToast } from '../app/ui/Toast';
import type { AiSettings, AiSource } from '../api/types';

/** The company chooses who pays for and runs its AI: its own provider key, or the model Cortexa hosts. */
export function AiSourcePicker({ settings, onChange }: { settings: AiSettings; onChange: (next: AiSettings) => void }) {
  const uid = useId();
  const toast = useToast();
  const [busy, setBusy] = useState<AiSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { shared } = settings;

  const choose = async (source: AiSource) => {
    if (source === settings.source || busy) {
      return;
    }

    setBusy(source);
    setError(null);
    try {
      onChange(await aiApi.updateSettings({ source }));
      toast.success(source === 'shared' ? 'Your company now uses the Cortexa shared model.' : 'Your company now uses its own AI key.');
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(null);
    }
  };

  const sharedHint = shared.available
    ? `${shared.name ?? 'Shared model'}${shared.model ? ` · ${shared.model}` : ''}. Hosted by Cortexa: no API key needed and no per-request cost to you.`
    : (shared.reason ?? 'The shared model is not available for your company.');

  return (
    <section className="card ai-card" aria-labelledby={`${uid}-src`} data-testid="ai-source">
      <h2 id={`${uid}-src`} className="ai-card__h">Where should AI run?</h2>
      <div className="ai-source" role="radiogroup" aria-labelledby={`${uid}-src`}>
        <button
          type="button"
          role="radio"
          aria-checked={settings.source === 'own'}
          className={`ai-source__opt${settings.source === 'own' ? ' is-on' : ''}`}
          onClick={() => void choose('own')}
          disabled={busy !== null}
          data-testid="ai-source-own"
        >
          <span className="ai-source__title">
            {settings.source === 'own' && <IconCheck size={14} />} Use our own key
          </span>
          <span className="app-hint muted">OpenAI, Claude or Azure OpenAI with your company&apos;s API key (set up below). Usage is billed by that provider.</span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={settings.source === 'shared'}
          className={`ai-source__opt${settings.source === 'shared' ? ' is-on' : ''}`}
          onClick={() => void choose('shared')}
          disabled={busy !== null || !shared.available}
          data-testid="ai-source-shared"
        >
          <span className="ai-source__title">
            {settings.source === 'shared' && <IconCheck size={14} />} Use the Cortexa shared model
          </span>
          <span className="app-hint muted">{sharedHint}</span>
        </button>
      </div>
      {settings.source === 'shared' && !shared.available && (
        <p className="app-alert app-alert--danger" role="alert">
          <IconAlert size={16} />
          <span>{shared.reason ?? 'The shared model is not available.'} AI is paused for your company until it is back or you switch to your own key; nothing falls back to your key automatically.</span>
        </p>
      )}
      {error && (
        <p className="app-alert app-alert--danger" role="alert">
          <IconAlert size={16} />
          <span>{error}</span>
        </p>
      )}
    </section>
  );
}
