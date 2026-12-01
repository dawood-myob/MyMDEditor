import { useMemo, useState } from 'react';
import { diffLines, diffStats } from '../lib/diff';
import { IconCheck, IconCopy } from '../ui/icons';
import type { ProposalState } from './chatStore';
import { DiffView } from './DiffView';
import type { EditScope } from './editProtocol';
import type { ApplyMode } from './applyEdit';
import { MarkdownView } from './MarkdownView';

const SCOPE_LABEL: Record<EditScope, string> = {
  selection: 'Replaces the selection',
  document: 'Rewrites the document',
  insert: 'New text to insert',
};

export interface ProposalCardProps {
  scope: EditScope;
  content: string;
  /** false while the closing tag has not streamed in yet */
  complete: boolean;
  /** text the proposal replaces right now ('' for inserts) */
  target: string;
  state?: ProposalState;
  canApply: boolean;
  /** set when Apply is currently not possible (editor hidden, answer still streaming); shown as the tooltip */
  applyBlockedReason: string | null;
  onApply: (mode: ApplyMode) => void;
  onCopy: () => void;
  onDismiss: () => void;
}

/** One `<mdhub_edit>` proposal: diff/preview toggle, line counts and the explicit Apply / Copy / Dismiss actions. */
export function ProposalCard(p: ProposalCardProps) {
  const [view, setView] = useState<'changes' | 'result'>('changes');
  const lines = useMemo(() => (p.complete ? diffLines(p.target, p.content) : []), [p.complete, p.target, p.content]);
  const stats = useMemo(() => diffStats(lines), [lines]);
  const scopeLabel = SCOPE_LABEL[p.scope];

  if (!p.complete) {
    const tail = p.content.split('\n').slice(-8).join('\n');
    return (
      <section className="ai-proposal is-drafting" aria-label="Drafting changes" aria-busy="true">
        <header className="ai-proposal-head">
          <span className="ai-proposal-title">
            <span className="ai-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            Drafting changes…
          </span>
          <span className="ai-proposal-scope">{scopeLabel}</span>
        </header>
        <pre className="ai-proposal-live">{tail || ' '}</pre>
      </section>
    );
  }

  if (p.state) {
    return (
      <section className={`ai-proposal is-${p.state}`} aria-label={`Suggested change, ${p.state}`}>
        <header className="ai-proposal-head">
          <span className="ai-proposal-title">
            {p.state === 'applied' && <IconCheck size={14} />}
            {p.state === 'applied' ? 'Applied to the document' : 'Dismissed'}
          </span>
          <span className="ai-proposal-scope">{scopeLabel}</span>
          <button type="button" className="ws-iconbtn" aria-label="Copy suggested text" title="Copy suggested text" onClick={p.onCopy}>
            <IconCopy size={14} />
          </button>
        </header>
      </section>
    );
  }

  const insertScope = p.scope === 'insert';
  const nothingToApply = !p.canApply;

  return (
    <section className="ai-proposal" aria-label="Suggested change" data-testid="ai-proposal">
      <header className="ai-proposal-head">
        <span className="ai-proposal-title">Suggested change</span>
        <span className="ai-proposal-scope">{scopeLabel}</span>
        <span className="ai-proposal-counts" aria-label={`${stats.added} lines added, ${stats.removed} lines removed`}>
          <span className="ai-count-add">+{stats.added}</span> <span className="ai-count-del">−{stats.removed}</span>
        </span>
      </header>
      <div className="ai-proposal-tabs" role="tablist" aria-label="Suggested change view">
        <button type="button" role="tab" aria-selected={view === 'changes'} className={view === 'changes' ? 'is-active' : ''} onClick={() => setView('changes')}>
          Changes
        </button>
        <button type="button" role="tab" aria-selected={view === 'result'} className={view === 'result' ? 'is-active' : ''} onClick={() => setView('result')}>
          Result
        </button>
      </div>
      {view === 'changes' ? (
        <DiffView before={p.target} after={p.content} label={`Changes: ${scopeLabel}`} />
      ) : (
        <MarkdownView text={p.content} className="ai-proposal-result" />
      )}
      <div className="ai-proposal-actions">
        {!nothingToApply && !insertScope && (
          <button type="button" className="btn btn-primary" onClick={() => p.onApply('apply')} disabled={!!p.applyBlockedReason} title={p.applyBlockedReason ?? undefined}>
            Apply
          </button>
        )}
        {!nothingToApply && insertScope && (
          <>
            <button type="button" className="btn btn-primary" onClick={() => p.onApply('cursor')} disabled={!!p.applyBlockedReason} title={p.applyBlockedReason ?? undefined}>
              Insert at cursor
            </button>
            <button type="button" className="btn" onClick={() => p.onApply('append')} disabled={!!p.applyBlockedReason} title={p.applyBlockedReason ?? undefined}>
              Append
            </button>
          </>
        )}
        <button type="button" className="btn" onClick={p.onCopy}>
          <IconCopy size={14} /> Copy
        </button>
        <button type="button" className="btn btn-ghost" onClick={p.onDismiss}>
          Dismiss
        </button>
      </div>
    </section>
  );
}
