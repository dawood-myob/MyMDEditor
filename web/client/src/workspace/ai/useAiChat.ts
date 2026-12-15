import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AiAction, AiStatus, ChatProviderId } from '../../api/types';
import { describeChatError, isAbort } from './chatErrors';
import { chatKey, clearChat, loadChat, loadProviderPref, saveChat, saveProviderPref, trimHistory, type ChatMessage, type MessageContext, type ProposalState } from './chatStore';
import { streamChat, type ChatRequest } from './stream';
import { mergeTiming } from './timing';

export const MAX_INPUT_CHARS = 8000;
const SAVE_DEBOUNCE_MS = 500;
const CONTINUE_PROMPT =
  'Your previous answer stopped before it was finished. Continue exactly where it stopped, without repeating anything already written. If you were inside an <mdhub_edit> block, carry on inside it and close it with </mdhub_edit>.';

export interface SendOptions {
  action?: AiAction;
  /** send the live editor selection with the request (default true when there is one) */
  useSelection?: boolean;
}

interface RunOptions extends SendOptions {
  /** the unfinished assistant message to keep writing into (its hidden follow-up prompt is not shown) */
  resume?: ChatMessage;
}

export interface EditorContext {
  documentId: string | null;
  /** live document text, or null when no document is open / not loaded */
  documentText: () => string | null;
  /** current non-empty selection, or null */
  selection: () => { from: number; to: number; text: string } | null;
}

const newId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export interface AiChat {
  messages: ChatMessage[];
  streaming: boolean;
  provider: ChatProviderId | null;
  setProvider: (p: ChatProviderId) => void;
  /** the "search the web" toggle; only effective when a company admin has set up a search provider */
  webSearch: boolean;
  webSearchAvailable: boolean;
  setWebSearch: (on: boolean) => void;
  send: (text: string, opts?: SendOptions) => void;
  stop: () => void;
  /** keep writing an answer that was cut off or stopped, into the same message */
  continueAnswer: () => void;
  regenerate: () => void;
  clear: () => void;
  setProposal: (messageId: string, index: number, state: ProposalState | null) => void;
  /** set when the server says the feature is not configured (the panel shows the empty state) */
  notConfigured: boolean;
}

/**
 * Conversation state for one (user, document): persistence, provider choice, and the streaming request lifecycle.
 * Nothing here touches the editor; edit proposals are applied by the panel after an explicit click.
 */
export function useAiChat(userId: string, ctx: EditorContext, status: AiStatus | null, onNotConfigured?: () => void): AiChat {
  const key = chatKey(userId, ctx.documentId);
  const [store, setStore] = useState(() => ({ key, messages: loadChat(key) }));
  const [streaming, setStreaming] = useState(false);
  const [notConfigured, setNotConfigured] = useState(false);
  const [pref, setPref] = useState<string | null>(() => loadProviderPref(userId));
  // deliberately not remembered: every search sends the question to a third-party search service, so it is chosen per session
  const [webPref, setWebSearch] = useState(false);
  const webSearchAvailable = !!status?.web?.search;
  const webSearch = webPref && webSearchAvailable;
  const abortRef = useRef<AbortController | null>(null);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const messagesRef = useRef<ChatMessage[]>(store.messages);

  // switching document (or user) swaps the conversation; derived state, so no flash of the old chat
  if (store.key !== key) {
    setStore({ key, messages: loadChat(key) });
  }

  const messages = store.key === key ? store.messages : [];
  messagesRef.current = messages;

  useEffect(() => {
    if (store.key !== key) return;
    const t = window.setTimeout(() => saveChat(store.key, store.messages), SAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [store]);

  // flush on leave so a quick reload never loses the last answer
  const latest = useRef(store);
  latest.current = store;
  useEffect(() => {
    const flush = () => saveChat(latest.current.key, latest.current.messages);
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  // a running answer belongs to one conversation
  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [key],
  );

  const update = useCallback(
    (fn: (list: ChatMessage[]) => ChatMessage[]) => {
      setStore((s) => (s.key === key ? { key, messages: fn(s.messages) } : s));
    },
    [key],
  );

  const providers = status?.providers ?? [];
  const provider = useMemo<ChatProviderId | null>(() => {
    if (pref && providers.some((p) => p.provider === pref)) return pref as ChatProviderId;
    if (status?.defaultProvider && providers.some((p) => p.provider === status.defaultProvider)) return status.defaultProvider;
    return providers[0]?.provider ?? null;
  }, [pref, providers, status?.defaultProvider]);

  const setProvider = useCallback(
    (p: ChatProviderId) => {
      setPref(p);
      saveProviderPref(userId, p);
    },
    [userId],
  );

  const run = useCallback(
    (base: ChatMessage[], userMsg: ChatMessage, opts: RunOptions) => {
      const c = ctxRef.current;
      const resumed = opts.resume;
      const selection = resumed ? (resumed.context?.selection ?? null) : opts.useSelection === false ? null : c.selection();
      const documentText = c.documentText();
      const context: MessageContext = resumed?.context ?? { documentId: c.documentId, selection };
      const user: ChatMessage = resumed ? userMsg : { ...userMsg, context };
      // the answer keeps the context it was written for: proposals are diffed and applied against it
      const assistant: ChatMessage = resumed ? { ...resumed, truncated: false, error: null } : { id: newId(), role: 'assistant', content: '', createdAt: Date.now(), context };
      const history = trimHistory([...base, user]);

      const req: ChatRequest = { messages: history };
      if (provider) req.provider = provider;
      if (c.documentId) req.documentId = c.documentId;
      if (documentText !== null) req.documentContent = documentText;
      if (selection) req.selection = selection.text;
      if (opts.action) req.action = opts.action;
      // only free-form questions search; quick actions work on the document and never touch the web
      if (webSearch && !resumed && (!opts.action || opts.action === 'custom')) req.webSearch = true;

      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setNotConfigured(false);
      setStreaming(true);
      update(() => (resumed ? base.map((m) => (m.id === assistant.id ? assistant : m)) : [...base, user, assistant]));

      let pending = '';
      let timer: number | null = null;
      const startedAt = Date.now();
      let firstMs: number | null = null;
      let tokens: number | null = null;
      const flush = () => {
        timer = null;
        if (!pending) return;
        const chunk = pending;
        pending = '';
        update((list) => list.map((m) => (m.id === assistant.id ? { ...m, content: m.content + chunk } : m)));
      };

      const finish = (patch: Partial<ChatMessage>) => {
        if (timer !== null) window.clearTimeout(timer);
        flush();
        // timing is for this person's wait, including a failed or stopped request: it shows how long they waited
        const timing = mergeTiming(assistant.timing, { totalMs: Date.now() - startedAt, firstMs, tokens });
        update((list) => list.map((m) => (m.id === assistant.id ? { ...m, ...patch, webActivity: undefined, timing } : m)));
        if (abortRef.current === ctrl) {
          abortRef.current = null;
          setStreaming(false);
        }
      };

      void streamChat(req, ctrl.signal, {
        onMeta: (meta) => update((list) => list.map((m) => (m.id === assistant.id ? { ...m, provider: meta.provider, model: meta.model } : m))),
        onWeb: (webActivity) => update((list) => list.map((m) => (m.id === assistant.id ? { ...m, webActivity } : m))),
        onSources: (found) =>
          update((list) =>
            list.map((m) => {
              if (m.id !== assistant.id) return m;
              const has = found.sources.length > 0 || found.failures.length > 0;
              return { ...m, webActivity: undefined, web: has ? found : m.web };
            }),
          ),
        onDelta: (text) => {
          firstMs ??= Date.now() - startedAt;
          pending += text;
          if (timer === null) timer = window.setTimeout(flush, 40);
        },
        onDone: (usage) => {
          tokens = typeof usage?.outputTokens === 'number' ? usage.outputTokens : null;
        },
        onTruncated: () => {
          if (timer !== null) window.clearTimeout(timer);
          flush();
          update((list) => list.map((m) => (m.id === assistant.id ? { ...m, truncated: true } : m)));
        },
      })
        .then(() => finish({}))
        .catch((err: unknown) => {
          if (isAbort(err)) {
            finish({});
            // stopped before any text arrived: nothing worth keeping
            update((list) => list.filter((m) => m.id !== assistant.id || m.content !== '' || m.error));
            return;
          }

          const info = describeChatError(err);
          if (info.notConfigured) {
            setNotConfigured(true);
            onNotConfigured?.();
          }

          finish({ error: { code: info.code, message: info.message } });
        });
    },
    [provider, webSearch, update, onNotConfigured],
  );

  const send = useCallback(
    (text: string, opts: SendOptions = {}) => {
      const content = text.trim();
      if (!content || abortRef.current) return;
      run(messagesRef.current, { id: newId(), role: 'user', content: content.slice(0, MAX_INPUT_CHARS), createdAt: Date.now(), action: opts.action }, opts);
    },
    [run],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const continueAnswer = useCallback(() => {
    if (abortRef.current) return;
    const list = messagesRef.current;
    const last = list[list.length - 1];
    if (!last || last.role !== 'assistant' || last.content.trim() === '') return;
    run(list, { id: newId(), role: 'user', content: CONTINUE_PROMPT, createdAt: Date.now() }, { resume: last });
  }, [run]);

  const regenerate = useCallback(() => {
    if (abortRef.current) return;
    const list = messagesRef.current;
    let i = list.length - 1;
    while (i >= 0 && list[i].role !== 'user') i--;
    if (i < 0) return;
    const last = list[i];
    run(list.slice(0, i), { ...last, id: newId(), createdAt: Date.now() }, { action: last.action });
  }, [run]);

  const clear = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setNotConfigured(false);
    clearChat(key);
    update(() => []);
  }, [key, update]);

  const setProposal = useCallback(
    (messageId: string, index: number, state: ProposalState | null) => {
      update((list) =>
        list.map((m) => {
          if (m.id !== messageId) return m;
          const proposals = { ...(m.proposals ?? {}) };
          if (state) proposals[String(index)] = state;
          else delete proposals[String(index)];
          return { ...m, proposals };
        }),
      );
    },
    [update],
  );

  return { messages, streaming, provider, setProvider, webSearch, webSearchAvailable, setWebSearch, send, stop, continueAnswer, regenerate, clear, setProposal, notConfigured };
}
