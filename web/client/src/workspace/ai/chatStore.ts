import type { AiAction, AiChatMessage } from '../../api/types';
import { parseWebSources, type WebActivity, type WebFailure, type WebSource } from './stream';
import type { Timing } from './timing';

export type ProposalState = 'applied' | 'dismissed';

/** What the request was about, recorded so a proposal can be diffed/applied against the right text later. */
export interface MessageContext {
  documentId: string | null;
  selection: { from: number; to: number; text: string } | null;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  action?: AiAction;
  provider?: string;
  model?: string;
  error?: { code: string; message: string } | null;
  /** the provider stopped because the reply hit the output-length limit */
  truncated?: boolean;
  /** how long the answer took (all runs, when it was continued) */
  timing?: Timing;
  context?: MessageContext;
  /** state of each edit proposal in an assistant message, keyed by the proposal index */
  proposals?: Record<string, ProposalState>;
  /** pages read and search results used for this answer, and what could not be read */
  web?: { sources: WebSource[]; failures: WebFailure[]; query: string | null };
  /** only while the server is reading links / searching; never persisted */
  webActivity?: WebActivity;
}

export const MAX_STORED_MESSAGES = 30;
export const MAX_HISTORY_TURNS = 16;
const MAX_STORED_CHARS = 400_000;
const MAX_HISTORY_CHARS = 150_000;
const COMPACT_OVER = 2_000;

export const chatKey = (userId: string, documentId: string | null | undefined) => `mdhub.ai.chat.v1.${userId}.${documentId || 'general'}`;
export const providerKey = (userId: string) => `mdhub.ai.provider.v1.${userId}`;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function sanitize(raw: unknown): ChatMessage | null {
  if (!isRecord(raw) || (raw.role !== 'user' && raw.role !== 'assistant') || typeof raw.content !== 'string') {
    return null;
  }

  const msg: ChatMessage = {
    id: typeof raw.id === 'string' ? raw.id : `m${Math.random().toString(36).slice(2)}`,
    role: raw.role,
    content: raw.content,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
  };
  if (typeof raw.action === 'string') {
    msg.action = raw.action as AiAction;
  }

  if (typeof raw.provider === 'string') {
    msg.provider = raw.provider;
  }

  if (typeof raw.model === 'string') {
    msg.model = raw.model;
  }

  if (raw.truncated === true) {
    msg.truncated = true;
  }

  if (isRecord(raw.timing) && typeof raw.timing.totalMs === 'number' && Number.isFinite(raw.timing.totalMs)) {
    const { firstMs, tokens } = raw.timing;
    msg.timing = {
      totalMs: raw.timing.totalMs,
      firstMs: typeof firstMs === 'number' && Number.isFinite(firstMs) ? firstMs : null,
      tokens: typeof tokens === 'number' && Number.isFinite(tokens) ? tokens : null,
    };
  }

  if (isRecord(raw.error) && typeof raw.error.code === 'string') {
    msg.error = { code: raw.error.code, message: typeof raw.error.message === 'string' ? raw.error.message : '' };
  }

  if (isRecord(raw.context)) {
    const sel = raw.context.selection;
    msg.context = {
      documentId: typeof raw.context.documentId === 'string' ? raw.context.documentId : null,
      selection:
        isRecord(sel) && typeof sel.from === 'number' && typeof sel.to === 'number' && typeof sel.text === 'string'
          ? { from: sel.from, to: sel.to, text: sel.text }
          : null,
    };
  }

  if (isRecord(raw.proposals)) {
    const proposals: Record<string, ProposalState> = {};
    for (const [k, v] of Object.entries(raw.proposals)) {
      if (v === 'applied' || v === 'dismissed') {
        proposals[k] = v;
      }
    }

    msg.proposals = proposals;
  }

  if (isRecord(raw.web)) {
    const found = parseWebSources(raw.web);
    if (found.sources.length > 0 || found.failures.length > 0) {
      msg.web = found;
    }
  }

  return msg;
}

export function loadChat(key: string): ChatMessage[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.map(sanitize).filter((m): m is ChatMessage => m !== null).slice(-MAX_STORED_MESSAGES);
  } catch {
    return [];
  }
}

const sizeOf = (m: ChatMessage) => m.content.length + (m.context?.selection?.text.length ?? 0);

export function saveChat(key: string, messages: readonly ChatMessage[]): void {
  try {
    if (messages.length === 0) {
      window.localStorage.removeItem(key);
      return;
    }

    let list = messages.slice(-MAX_STORED_MESSAGES);
    let total = list.reduce((n, m) => n + sizeOf(m), 0);
    while (list.length > 1 && total > MAX_STORED_CHARS) {
      total -= sizeOf(list[0]);
      list = list.slice(1);
    }

    for (;;) {
      try {
        window.localStorage.setItem(key, JSON.stringify(list));
        return;
      } catch (e) {
        if (list.length <= 1) {
          throw e;
        }

        list = list.slice(Math.ceil(list.length / 2));
      }
    }
  } catch {
    // storage unavailable or full: the conversation simply is not persisted
  }
}

export function clearChat(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

const EDIT_BLOCK = /<mdhub_edit\b[^>]*>([\s\S]*?)(?:<\/mdhub_edit>|$)/g;

/** Large edit blocks of older answers are replaced by a short marker; the model does not need to see them again. */
function compactEdits(content: string): string {
  return content.replace(EDIT_BLOCK, (whole, inner: string) => (inner.length > COMPACT_OVER ? '[an earlier proposed edit was omitted]' : whole));
}

/**
 * Builds the `messages` array for the API: only the last ~16 turns, never starting with an assistant message,
 * without failed/empty turns, bounded in size and with old large proposals compacted.
 */
export function trimHistory(messages: readonly ChatMessage[], maxTurns = MAX_HISTORY_TURNS): AiChatMessage[] {
  const usable = messages.filter((m) => m.content.trim() !== '' && !(m.role === 'assistant' && m.error));
  let tail = usable.slice(-maxTurns);
  while (tail.length > 0 && tail[0].role === 'assistant') {
    tail = tail.slice(1);
  }

  const lastAssistants = new Set(tail.filter((m) => m.role === 'assistant').slice(-1));
  let out: AiChatMessage[] = tail.map((m) => ({
    role: m.role,
    content: m.role === 'assistant' && !lastAssistants.has(m) ? compactEdits(m.content) : m.content,
  }));

  let total = out.reduce((n, m) => n + m.content.length, 0);
  while (out.length > 1 && total > MAX_HISTORY_CHARS) {
    total -= out[0].content.length;
    out = out.slice(1);
    while (out.length > 1 && out[0].role === 'assistant') {
      total -= out[0].content.length;
      out = out.slice(1);
    }
  }

  return out;
}

export function loadProviderPref(userId: string): string | null {
  try {
    return window.localStorage.getItem(providerKey(userId));
  } catch {
    return null;
  }
}

export function saveProviderPref(userId: string, provider: string): void {
  try {
    window.localStorage.setItem(providerKey(userId), provider);
  } catch {
    // ignore
  }
}
