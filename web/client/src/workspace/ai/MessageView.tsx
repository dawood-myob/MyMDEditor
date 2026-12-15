import { memo, useMemo } from 'react';
import type { ChatMessage } from './chatStore';
import { QUICK_ACTIONS } from './actions';
import { Elapsed } from './Elapsed';
import { editsOf, parseAssistantText, type Segment } from './editProtocol';
import { MarkdownView } from './MarkdownView';
import { ProposalCard } from './ProposalCard';
import { SlowStartHint } from './SlowStartHint';
import { describeTiming } from './timing';
import { targetTextOf, type ApplyMode } from './applyEdit';
import { IconAlert, IconClock, IconCopy, IconRefresh, IconSparkles, IconStop } from '../ui/icons';

export type EditSegment = Extract<Segment, { type: 'edit' }>;

export interface MessageViewProps {
  message: ChatMessage;
  /** last message of the conversation */
  isLast: boolean;
  /** this message is receiving tokens right now */
  streaming: boolean;
  canApply: boolean;
  applyBlockedReason: string | null;
  /** current document text, used as the diff base for proposals */
  docText: string;
  providerLabel: (id: string | undefined) => string;
  onApply: (message: ChatMessage, edit: EditSegment, mode: ApplyMode) => void;
  onCopyEdit: (edit: EditSegment) => void;
  onDismiss: (message: ChatMessage, edit: EditSegment) => void;
  onCopyMessage: (message: ChatMessage) => void;
  onRegenerate: () => void;
  /** stops the running request */
  onStop: () => void;
  /** keeps writing an answer that was cut off */
  onContinue: () => void;
}

const actionLabel = (id: string | undefined) => QUICK_ACTIONS.find((a) => a.id === id)?.label;

function workingLabel(a: ChatMessage['webActivity']): string {
  if (!a) return 'Working…';
  const parts: string[] = [];
  if (a.reading > 0) parts.push(a.reading === 1 ? 'Reading the link' : `Reading ${a.reading} links`);
  if (a.searching) parts.push('Searching the web');
  return parts.length > 0 ? `${parts.join(' and ')}…` : 'Working…';
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/** What the answer was based on, and what could not be read. Links open in a new tab without passing the referrer. */
function WebSources({ web }: { web: NonNullable<ChatMessage['web']> }) {
  return (
    <div className="ai-web" data-testid="ai-web">
      {web.sources.length > 0 && (
        <div className="ai-sources" role="group" aria-label="Sources">
          <span className="ai-sources-label">{web.query ? 'Web results' : 'Read'}</span>
          {web.sources.map((s, i) => (
            <a key={`${i}-${s.url}`} className="ai-source-chip" href={s.url} target="_blank" rel="noopener noreferrer nofollow" title={s.url}>
              {s.title} <span className="ai-source-host">· {hostOf(s.url)}</span>
            </a>
          ))}
        </div>
      )}
      {web.failures.map((f, i) => (
        <p key={`${i}-${f.url}`} className="ai-web-note" role="status">
          <IconAlert size={13} />
          <span>{f.url === 'web search' ? `Web search: ${f.reason}` : `Could not read ${f.url}: ${f.reason}`}</span>
        </p>
      ))}
    </div>
  );
}

function UserBubble({ message }: { message: ChatMessage }) {
  const label = actionLabel(message.action);
  const sel = message.context?.selection;
  return (
    <div className="ai-msg is-user" data-testid="ai-msg-user">
      <div className="ai-bubble">
        {(label || sel) && (
          <div className="ai-msg-tags">
            {label && <span className="ai-tag">{label}</span>}
            {sel && <span className="ai-tag">Selection · {sel.text.length} chars</span>}
          </div>
        )}
        <p className="ai-user-text">{message.content}</p>
      </div>
    </div>
  );
}

export const MessageView = memo(function MessageView(p: MessageViewProps) {
  const { message } = p;
  const segments = useMemo(() => (message.role === 'assistant' ? parseAssistantText(message.content, { streaming: p.streaming }) : []), [message.content, message.role, p.streaming]);

  if (message.role === 'user') {
    return <UserBubble message={message} />;
  }

  const hasContent = message.content.trim() !== '';
  const edits = editsOf(segments);
  const hasCutOff = edits.some((e) => e.cutOff);
  const badge = [p.providerLabel(message.provider), message.model].filter(Boolean).join(' · ');

  return (
    <div className="ai-msg is-assistant" data-testid="ai-msg-assistant">
      <div className="ai-msg-head">
        <IconSparkles size={13} />
        <span className="ai-msg-who">AI Assistant</span>
        {badge && (
          <span className="ai-tag" title="Provider and model that answered">
            {badge}
          </span>
        )}
      </div>
      <div className="ai-bubble">
        {!hasContent && p.streaming && (
          <div className="ai-thinking" role="status" aria-label="The AI is thinking">
            <span />
            <span />
            <span />
            <div className="ai-thinking-row">
              <span className="ai-thinking-label">{workingLabel(message.webActivity)}</span>
              <Elapsed />
              <button type="button" className="btn ai-stop-btn" onClick={p.onStop} title="Stop the AI (Esc)">
                <IconStop size={12} /> Stop
              </button>
            </div>
            {message.provider === 'shared' && <SlowStartHint />}
          </div>
        )}
        {!hasContent && !p.streaming && !message.error && <p className="muted">No response was received.</p>}
        {message.web && <WebSources web={message.web} />}
        {segments.map((s, i) =>
          s.type === 'text' ? (
            <MarkdownView key={`t${i}`} text={s.text} />
          ) : (
            <ProposalCard
              key={`e${s.index}`}
              scope={s.scope}
              content={s.content}
              complete={s.complete}
              cutOff={s.cutOff}
              hitLimit={message.truncated}
              onStop={p.streaming ? p.onStop : undefined}
              onContinue={p.isLast && !p.streaming ? p.onContinue : undefined}
              target={targetTextOf(s, p.docText, message.context)}
              state={message.proposals?.[String(s.index)]}
              canApply={p.canApply}
              applyBlockedReason={p.applyBlockedReason}
              onApply={(mode) => p.onApply(message, s, mode)}
              onCopy={() => p.onCopyEdit(s)}
              onDismiss={() => p.onDismiss(message, s)}
            />
          ),
        )}
        {message.truncated && !hasCutOff && !p.streaming && !message.error && (
          <div className="ai-cutoff-banner" role="status">
            <IconAlert size={15} />
            <div className="ai-error-body">
              <p>The answer reached the length limit and was cut short.</p>
              {p.isLast && (
                <button type="button" className="btn" onClick={p.onContinue}>
                  <IconRefresh size={14} /> Continue
                </button>
              )}
            </div>
          </div>
        )}
        {message.error && (
          <div className="ai-error" role="alert">
            <IconAlert size={15} />
            <div className="ai-error-body">
              <p>{message.error.message}</p>
              {p.isLast && !p.streaming && (
                <button type="button" className="btn" onClick={p.onRegenerate}>
                  <IconRefresh size={14} /> Try again
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      {!p.streaming && message.timing && (
        <p className="ai-timing" data-testid="ai-timing" title="How long you waited for this answer">
          <IconClock size={12} /> {describeTiming(message.timing)}
        </p>
      )}
      {hasContent && !p.streaming && (
        <div className="ai-msg-actions">
          <button type="button" className="ws-iconbtn" aria-label="Copy message" title="Copy message" onClick={() => p.onCopyMessage(message)}>
            <IconCopy size={14} />
          </button>
          {p.isLast && !message.error && (
            <button type="button" className="ws-iconbtn" aria-label="Regenerate response" title="Regenerate response" onClick={p.onRegenerate}>
              <IconRefresh size={14} />
            </button>
          )}
          {edits.length > 1 && <span className="muted ai-msg-note">{edits.length} suggested changes</span>}
        </div>
      )}
    </div>
  );
});
