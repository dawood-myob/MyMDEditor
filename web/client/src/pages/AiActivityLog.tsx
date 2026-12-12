import { useCallback, useEffect, useState } from 'react';
import { aiApi, sharedAiApi } from '../app/aiEndpoints';
import { describeError } from '../app/errors';
import { IconAlert } from '../app/ui/icons';
import { Spinner } from '../app/ui/Spinner';
import type { AiLogEntry, AiLogs } from '../api/types';
import { relativeTime } from '../workspace/lib/format';

const secs = (ms: number | null) => (ms === null ? '-' : `${(ms / 1000).toFixed(1)}s`);

function outcome(e: AiLogEntry): { label: string; tone: 'ok' | 'warn' | 'bad' } {
  if (e.status === 'error') return { label: 'Failed', tone: 'bad' };
  if (e.status === 'aborted') return { label: e.firstTokenMs === null ? 'Stopped (no answer yet)' : 'Stopped', tone: 'warn' };
  if (e.truncated) return { label: 'Cut off', tone: 'warn' };
  return { label: 'OK', tone: 'ok' };
}

/**
 * Admin-only review of recent AI requests: outcome, speed, size and errors. Prompts and answers are deliberately not
 * recorded, so this is safe to share when investigating slow or failing answers.
 */
export function AiActivityLog({ scope = 'company' }: { scope?: 'company' | 'platform' }) {
  const platform = scope === 'platform';
  const [open, setOpen] = useState(false);
  const [logs, setLogs] = useState<AiLogs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setLogs(await (platform ? sharedAiApi.logs(50) : aiApi.logs(50)));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, [platform]);

  useEffect(() => {
    if (open && !logs && !loading) void load();
  }, [open, logs, loading, load]);

  const s = logs?.summary;

  return (
    <details className="card ai-card ai-log" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)} data-testid="ai-log">
      <summary className="ai-card__h ai-log__summary">{platform ? 'Shared model requests' : 'Recent AI requests'}</summary>
      {loading && !logs && (
        <p className="app-hint muted" role="status">
          <Spinner size={14} /> Loading...
        </p>
      )}
      {error && (
        <p className="app-alert app-alert--danger" role="alert">
          <IconAlert size={16} />
          <span>{error}</span>
          <button type="button" className="btn" onClick={() => void load()}>Retry</button>
        </p>
      )}
      {logs && s && (
        <>
          <p className="app-hint muted ai-log__stats">
            Last 30 days: {s.total} requests, {s.error} failed, {s.truncated} cut off, {s.aborted} stopped
            {s.avgFirstTokenMs !== null && <> · avg first word {secs(s.avgFirstTokenMs)}</>}
            {s.avgDurationMs !== null && <> · avg total {secs(s.avgDurationMs)}</>}
            {s.avgTokensPerSec !== null && s.avgTokensPerSec !== undefined && <> · avg {s.avgTokensPerSec.toFixed(1)} tokens/s</>}
            <button type="button" className="btn btn-ghost ai-log__refresh" onClick={() => void load()} disabled={loading}>Refresh</button>
          </p>
          {logs.entries.length === 0 ? (
            <p className="app-hint muted">No AI requests yet.</p>
          ) : (
            <div className="ai-log__scroll">
              <table className="ai-log__table">
                <caption className="sr-only">Recent AI requests</caption>
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">User</th>
                    {platform && <th scope="col">Company</th>}
                    <th scope="col">Model</th>
                    <th scope="col">Result</th>
                    <th scope="col">First word</th>
                    <th scope="col">Total</th>
                    <th scope="col">Tokens in / out</th>
                    <th scope="col">Speed</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.entries.map((e) => {
                    const o = outcome(e);
                    return (
                      <tr key={e.id}>
                        <td title={new Date(e.at).toLocaleString()}>{relativeTime(e.at)}</td>
                        <td>{e.user ?? '-'}</td>
                        {platform && <td>{e.company?.name ?? '-'}</td>}
                        <td>
                          {e.provider === 'shared' && <span className="muted">Cortexa shared · </span>}
                          {e.model}
                          {e.action && <span className="muted"> · {e.action}</span>}
                        </td>
                        <td>
                          <span className={`ai-log__tag is-${o.tone}`}>{o.label}</span>
                          {e.errorMessage && <div className="ai-log__err">{e.errorMessage}</div>}
                        </td>
                        <td>{secs(e.firstTokenMs)}</td>
                        <td>{secs(e.durationMs)}</td>
                        <td>{e.inputTokens ?? '-'} / {e.outputTokens ?? '-'}</td>
                        <td>{e.tokensPerSec == null ? '-' : `${e.tokensPerSec.toFixed(1)}/s`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </details>
  );
}
