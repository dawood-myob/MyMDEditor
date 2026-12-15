import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import type { ChatProviderId } from '../../api/types';
import { copyText } from '../../app/utils';
import '../../styles/ai.css';
import { useDocText } from '../state/useDocText';
import { useWorkspace } from '../state/WorkspaceContext';
import { useDialogs } from '../ui/Dialogs';
import { IconSparkles, IconTrash } from '../ui/icons';
import { useToast } from '../ui/Toast';
import { buildActionPrompt, EXAMPLE_PROMPTS, type QuickAction } from './actions';
import { useAiStatus } from './AiStatusContext';
import { planEdit, type ApplyEnv, type ApplyMode } from './applyEdit';
import { parseAssistantText } from './editProtocol';
import { Composer, QuickActionsBar } from './Composer';
import { MessageView, type EditSegment } from './MessageView';
import type { ChatMessage } from './chatStore';
import { useAiChat, type EditorContext } from './useAiChat';

function NotAvailable({ canConfigure, failed, reason, onRetry }: { canConfigure: boolean; failed: boolean; reason?: string | null; onRetry: () => void }) {
  if (failed) {
    return (
      <div className="ws-empty ai-empty" data-testid="ai-unavailable">
        <IconSparkles size={28} />
        <p className="ws-empty-title">Couldn't check the AI Assistant</p>
        <p className="muted">The server did not answer. Check your connection and try again.</p>
        <div className="ws-empty-actions">
          <button type="button" className="btn" onClick={onRetry}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="ws-empty ai-empty" data-testid="ai-unavailable">
      <IconSparkles size={28} />
      <p className="ws-empty-title">AI isn't set up for your company yet</p>
      {reason && <p className="muted">{reason}</p>}
      {canConfigure ? (
        <>
          <p className="muted">Add an API key for OpenAI, Claude or Azure OpenAI to let your team draft and improve documents with AI.</p>
          <div className="ws-empty-actions">
            <Link to="/admin/ai" className="btn btn-primary">
              Set up the AI Assistant
            </Link>
          </div>
        </>
      ) : (
        <p className="muted">Ask your company admin to enable it.</p>
      )}
    </div>
  );
}

/** Plain-text version of a message for the clipboard: the conversational text plus the proposed texts. */
function plainText(m: ChatMessage): string {
  return parseAssistantText(m.content)
    .map((s) => (s.type === 'text' ? s.text.trim() : s.content))
    .filter(Boolean)
    .join('\n\n');
}

export default function AiPanel() {
  const { user, canEdit, bus, collab, documentId } = useWorkspace();
  const { status, loading, refresh } = useAiStatus();
  const toast = useToast();
  const dialogs = useDialogs();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [text, setText] = useState('');
  const [sel, setSel] = useState(bus.selection);
  const [selectionOff, setSelectionOff] = useState(false);
  const [editorOn, setEditorOn] = useState(!!bus.editor);
  const [busy, setBusy] = useState(false);
  const [announce, setAnnounce] = useState('');

  const ytext = collab.session?.documentId === documentId ? collab.session?.ytext ?? null : null;
  const docText = useDocText(ytext, 400);

  // -- context --------------------------------------------------------------------------------------------------

  const selectionRange = useMemo(() => ({ from: Math.min(sel.from, sel.to), to: Math.max(sel.from, sel.to) }), [sel]);
  const hasSelection = !!documentId && editorOn && selectionRange.to > selectionRange.from;
  const useSelection = hasSelection && !selectionOff;

  useEffect(() => bus.on('selection', setSel), [bus]);
  // the editor panel (re)mounts without an event; a cheap poll keeps the "can apply" state honest
  useEffect(() => {
    const t = window.setInterval(() => setEditorOn(!!bus.editor), 700);
    setEditorOn(!!bus.editor);
    return () => window.clearInterval(t);
  }, [bus, documentId]);
  useEffect(() => setSelectionOff(false), [selectionRange.from, selectionRange.to, documentId]);

  const ctx = useMemo<EditorContext>(
    () => ({
      documentId,
      documentText: () => {
        const s = collab.session;
        return s && s.documentId === documentId && (collab.synced || collab.everSynced) ? s.ytext.toString() : null;
      },
      selection: () => {
        const h = bus.editor;
        const r = bus.selection;
        const from = Math.min(r.from, r.to);
        const to = Math.max(r.from, r.to);
        if (!h || !documentId || from === to || to > h.view.state.doc.length) return null;
        return { from, to, text: h.view.state.sliceDoc(from, to) };
      },
    }),
    [documentId, collab.session, collab.synced, collab.everSynced, bus],
  );

  const chat = useAiChat(user.id, ctx, status, refresh);

  // -- open / focus ---------------------------------------------------------------------------------------------

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const focus = () => {
      bus.aiFocusPending = false;
      void refresh();
      window.setTimeout(() => inputRef.current?.focus(), 30);
    };
    if (bus.aiFocusPending) focus();
    return bus.on('ai-focus', focus);
  }, [bus, refresh]);

  // -- scrolling --------------------------------------------------------------------------------------------------

  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [chat.messages]);

  const onScroll = () => {
    const el = listRef.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  useEffect(() => {
    setAnnounce(chat.streaming ? 'The AI is writing a response…' : chat.messages.length > 0 ? 'Response complete.' : '');
  }, [chat.streaming]); // eslint-disable-line react-hooks/exhaustive-deps

  // -- sending ----------------------------------------------------------------------------------------------------

  const sendText = useCallback(() => {
    const t = text.trim();
    if (!t || chat.streaming) return;
    stick.current = true;
    chat.send(t, { action: 'custom', useSelection: !selectionOff });
    setText('');
  }, [text, chat, selectionOff]);

  const runAction = useCallback(
    (a: QuickAction, language?: string) => {
      if (chat.streaming) return;
      if (!documentId) {
        toast.info('Open a document to use quick actions.');
        return;
      }

      stick.current = true;
      chat.send(buildActionPrompt(a, useSelection, language), { action: a.id, useSelection: !selectionOff });
    },
    [chat, useSelection, selectionOff, documentId, toast],
  );

  const runExample = (prompt: string) => {
    stick.current = true;
    chat.send(prompt, { action: 'custom', useSelection: !selectionOff });
  };

  // -- applying a proposal ----------------------------------------------------------------------------------------

  const applyBlockedReason = !documentId
    ? 'Open a document to apply changes'
    : !editorOn
      ? 'Show the Editor panel to apply changes'
      : !collab.everSynced
        ? 'The document is still loading'
        : collab.readOnly
          ? 'This document is read-only'
          : null;

  const applyProposal = useCallback(
    async (msg: ChatMessage, edit: EditSegment, mode: ApplyMode) => {
      const handle = bus.editor;
      if (!canEdit || !handle || !documentId || !collab.everSynced || collab.readOnly) {
        toast.error('Open the document in the Editor to apply changes.');
        return;
      }

      if (busy) return;
      setBusy(true);
      try {
        const envOf = (): ApplyEnv => {
          const st = handle.view.state;
          const m = st.selection.main;
          return { doc: st.doc.toString(), selection: { from: m.from, to: m.to }, cursor: m.head };
        };

        let useCurrent = false;
        const first = planEdit(edit, msg.context, envOf(), mode);
        if (!first.ok) {
          if (first.reason === 'unchanged') {
            toast.info('Nothing to change: the document already matches this suggestion.');
            return;
          }

          if (first.reason === 'target-moved' && first.fallback) {
            const n = first.fallback.to - first.fallback.from;
            const ok = await dialogs.confirm({
              title: 'The text has changed',
              message: `The text this suggestion was written for is no longer in the document. Replace your current selection (${n} characters) with it instead?`,
              confirmLabel: 'Replace selection',
            });
            if (!ok) return;
            useCurrent = true;
          } else {
            toast.error('The text this suggestion refers to is no longer in the document. Select the text and ask again.');
            return;
          }
        }

        try {
          await api.post(`/api/documents/${documentId}/versions`, { label: 'Before AI edit' });
        } catch {
          const go = await dialogs.confirm({
            title: "Couldn't save a safety snapshot",
            message: 'A copy of the document before the AI edit could not be saved. Apply the change anyway? You can still undo it with Ctrl+Z.',
            confirmLabel: 'Apply anyway',
          });
          if (!go) return;
        }

        if (bus.editor !== handle) {
          toast.error('The editor was closed. Open the document and try again.');
          return;
        }

        // the document may have changed while the snapshot was being taken, so plan again against the live text
        const plan = planEdit(edit, msg.context, envOf(), mode, useCurrent);
        if (!plan.ok) {
          toast.error(plan.reason === 'unchanged' ? 'Nothing to change: the document already matches this suggestion.' : 'The text this suggestion refers to is no longer in the document.');
          return;
        }

        // one transaction, its own undo step: Ctrl+Z reverts exactly this AI edit
        handle.undoManager.stopCapturing();
        handle.view.dispatch({ changes: plan.changes, selection: { anchor: plan.caret }, scrollIntoView: true, userEvent: 'input.ai' });
        handle.undoManager.stopCapturing();
        const depth = handle.undoDepth();
        chat.setProposal(msg.id, edit.index, 'applied');
        toast.show('success', 'Applied to the document.', {
          duration: 10000,
          action: {
            label: 'Undo',
            onSelect: () => {
              if (bus.editor === handle && handle.undoDepth() === depth) {
                handle.undo();
                chat.setProposal(msg.id, edit.index, null);
              } else {
                toast.info('The document changed since. Use Ctrl+Z in the editor to step back.');
              }
            },
          },
        });
      } finally {
        setBusy(false);
      }
    },
    [bus, canEdit, documentId, collab.everSynced, collab.readOnly, dialogs, toast, chat, busy],
  );

  const copy = useCallback(
    async (value: string) => {
      if (await copyText(value)) toast.success('Copied to the clipboard.');
      else toast.error('Could not copy to the clipboard.');
    },
    [toast],
  );

  const providerLabel = useCallback(
    (id: string | undefined) => (id ? (status?.providers.find((p) => p.provider === id)?.label ?? id) : ''),
    [status],
  );

  const clearChat = async () => {
    if (chat.messages.length === 0) return;
    const ok = await dialogs.confirm({ title: 'Clear conversation?', message: 'This removes the conversation for this document from this browser.', confirmLabel: 'Clear', danger: true });
    if (ok) chat.clear();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && chat.streaming) {
      e.preventDefault();
      e.stopPropagation();
      chat.stop();
    }
  };

  // -- render -----------------------------------------------------------------------------------------------------

  if (!status) {
    return loading ? (
      <div className="ai-panel" aria-busy="true">
        <div className="ws-skeleton">
          {[55, 90, 70, 80].map((w, i) => (
            <div key={i} className="ws-skeleton-row" style={{ width: `${w}%` }} />
          ))}
        </div>
      </div>
    ) : (
      <div className="ai-panel">
        <NotAvailable canConfigure={false} failed onRetry={() => void refresh()} />
      </div>
    );
  }

  if (!status.available || chat.notConfigured) {
    return (
      <div className="ai-panel">
        <NotAvailable canConfigure={status.canConfigure} failed={false} reason={status.reason} onRetry={() => void refresh()} />
      </div>
    );
  }

  const lastIdx = chat.messages.length - 1;
  const quickDisabled = chat.streaming || !documentId;

  return (
    <div className="ai-panel" data-testid="ai-panel" onKeyDown={onKeyDown}>
      <div className="ai-toolbar">
        {status.providers.length > 1 ? (
          <label className="ai-provider">
            <span className="sr-only">AI provider</span>
            <select className="input" aria-label="AI provider" value={chat.provider ?? ''} onChange={(e) => chat.setProvider(e.target.value as ChatProviderId)} disabled={chat.streaming}>
              {status.providers.map((p) => (
                <option key={p.provider} value={p.provider}>
                  {p.label} · {p.model}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="ai-provider-static" title="Provider and model">
            {status.providers[0]?.label} · {status.providers[0]?.model}
          </span>
        )}
        <button type="button" className="ws-iconbtn" aria-label="Clear conversation" title="Clear conversation" onClick={() => void clearChat()} disabled={chat.messages.length === 0}>
          <IconTrash size={15} />
        </button>
      </div>

      {!canEdit && <p className="ai-note">Read-only access: you can ask questions and copy suggestions, but not apply them.</p>}

      <div ref={listRef} className="ai-messages" role="log" aria-label="Conversation with the AI Assistant" aria-live="off" tabIndex={0} onScroll={onScroll}>
        {chat.messages.length === 0 ? (
          <div className="ai-intro" data-testid="ai-intro">
            <IconSparkles size={26} />
            <h3>Draft from a prompt</h3>
            <p className="muted">
              {documentId ? 'Ask for a rewrite, a summary or new text. Suggestions are shown as a diff, and nothing changes until you press Apply.' : 'Ask for ideas or a first draft. Open a document to let the AI edit it.'}
            </p>
            <div className="ai-examples">
              {EXAMPLE_PROMPTS.map((p) => (
                <button key={p} type="button" className="ai-example" onClick={() => runExample(p)}>
                  {p}
                </button>
              ))}
            </div>
          </div>
        ) : (
          chat.messages.map((m, i) => (
            <MessageView
              key={m.id}
              message={m}
              isLast={i === lastIdx}
              streaming={chat.streaming && i === lastIdx && m.role === 'assistant'}
              canApply={canEdit}
              applyBlockedReason={chat.streaming && i === lastIdx ? 'Wait for the answer to finish' : applyBlockedReason}
              docText={docText}
              providerLabel={providerLabel}
              onApply={(msg, edit, mode) => void applyProposal(msg, edit, mode)}
              onCopyEdit={(edit) => void copy(edit.content)}
              onDismiss={(msg, edit) => chat.setProposal(msg.id, edit.index, 'dismissed')}
              onCopyMessage={(msg) => void copy(plainText(msg))}
              onRegenerate={chat.regenerate}
              onStop={chat.stop}
              onContinue={chat.continueAnswer}
            />
          ))
        )}
      </div>
      <div className="sr-only" role="status" aria-live="polite">
        {announce}
      </div>

      <div className="ai-footer">
        <div className="ai-context" aria-label="What the AI can see">
          {documentId ? (
            <>
              <span className="ai-ctx-chip" title="The live text of the open document is sent with every request">
                Whole document{docText ? ` · ${docText.length.toLocaleString()} chars` : ''}
              </span>
              {hasSelection && (
                <button type="button" className={`ai-ctx-chip is-toggle${useSelection ? ' is-on' : ''}`} aria-pressed={useSelection} onClick={() => setSelectionOff((v) => !v)} title="Quick actions and questions focus on the selected text. Click to ignore the selection.">
                  Selection ({selectionRange.to - selectionRange.from} chars)
                </button>
              )}
            </>
          ) : (
            <span className="ai-ctx-chip">No document open · general drafting (copy only)</span>
          )}
          {chat.webSearchAvailable && (
            <button
              type="button"
              className={`ai-ctx-chip is-toggle${chat.webSearch ? ' is-on' : ''}`}
              aria-pressed={chat.webSearch}
              disabled={chat.streaming}
              onClick={() => chat.setWebSearch(!chat.webSearch)}
              title={`Search the web with ${status.web?.search?.label ?? 'your search provider'} for your next questions. Only the text of your question is sent to the search service, never the document.`}
            >
              Search the web
            </button>
          )}
        </div>
        <QuickActionsBar disabled={quickDisabled} disabledReason={chat.streaming ? 'Wait for the answer to finish' : 'Open a document to use quick actions'} hasSelection={useSelection} onPick={runAction} />
        <Composer value={text} onChange={setText} onSend={sendText} onStop={chat.stop} onPickAction={(a) => {
            if (a.needsLanguage) {
              setText('Translate into ');
              window.setTimeout(() => inputRef.current?.focus(), 0);
            } else {
              runAction(a);
            }
          }} streaming={chat.streaming} disabled={false} inputRef={inputRef} />
      </div>
    </div>
  );
}
