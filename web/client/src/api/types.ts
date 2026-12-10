export type Role = 'superadmin' | 'admin' | 'editor' | 'viewer';

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  companyId: string | null;
  companyName: string | null;
  companySlug: string | null;
  mustChangePassword: boolean;
  disabled: boolean;
  createdAt: string;
}

export interface Company {
  id: string;
  name: string;
  slug: string;
  disabled: boolean;
  userCount: number;
  documentCount: number;
  createdAt: string;
}

export interface Folder { id: string; parentId: string | null; name: string; createdAt: string }

export interface DocumentMeta {
  id: string;
  folderId: string | null;
  name: string;
  size: number;
  createdAt: string;
  updatedAt: string;
  updatedByName: string | null;
}

export interface DocumentFull extends DocumentMeta { path: string; content: string }

export interface VersionMeta {
  id: string;
  documentId: string;
  createdAt: string;
  authorName: string | null;
  label: string | null;
  kind: 'auto' | 'manual' | 'restore' | 'import';
  size: number;
}

export interface VersionFull extends VersionMeta { content: string }

export interface SearchHit { documentId: string; name: string; path: string; snippet: string }

export interface TreeResponse { folders: Folder[]; documents: DocumentMeta[] }

export type AiProviderId = 'openai' | 'anthropic' | 'copilot';

export interface AiProviderConfig {
  provider: AiProviderId;
  label: string;
  enabled: boolean;
  hasKey: boolean;
  keyHint: string | null;
  model: string;
  endpoint: string | null;
  apiVersion: string | null;
  updatedAt: string | null;
  lastTest: { ok: boolean; at: string; message: string; latencyMs: number | null } | null;
}

export interface AiSettings {
  enabled: boolean;
  defaultProvider: AiProviderId | null;
  guidelines: string;
  providers: AiProviderConfig[];
  usage: { requests30d: number; byProvider: Record<string, number> };
}

export interface AiLogEntry {
  id: number;
  at: string;
  user: string | null;
  provider: string;
  model: string;
  action: string | null;
  status: 'ok' | 'error' | 'aborted';
  truncated: boolean;
  durationMs: number | null;
  firstTokenMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  inputChars: number;
  outputChars: number;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface AiLogs {
  entries: AiLogEntry[];
  summary: { total: number; ok: number; error: number; aborted: number; truncated: number; avgFirstTokenMs: number | null; avgDurationMs: number | null };
}

export interface AiStatus {
  available: boolean;
  defaultProvider: AiProviderId | null;
  providers: { provider: AiProviderId; label: string; model: string }[];
  canConfigure: boolean;
}

export type AiAction =
  | 'improve' | 'fix' | 'shorten' | 'expand' | 'simplify' | 'tone-professional' | 'tone-friendly'
  | 'summarize' | 'outline' | 'translate' | 'continue' | 'table' | 'custom';

export interface AiChatMessage { role: 'user' | 'assistant'; content: string }

/** Snippet match markers (private-use characters) */
export const MATCH_START = '\uE000';
export const MATCH_END = '\uE001';

export interface DashboardDoc {
  id: string;
  name: string;
  path: string;
  folderId: string | null;
  updatedAt: string;
  updatedByName: string | null;
  /** last edited by the signed-in user */
  mine: boolean;
  words: number;
  size: number;
  excerpt: string;
  headings: string[];
}

export interface DashboardBrief { id: string; name: string; path: string }

export interface DashboardData {
  generatedAt: string;
  stats: {
    documents: number;
    folders: number;
    words: number;
    headings: number;
    links: number;
    storageBytes: number;
    editedLast7Days: number;
    createdLast7Days: number;
    contributorsLast30Days: number;
  };
  recent: DashboardDoc[];
  activity: Array<{ date: string; count: number }>;
  feed: Array<{ id: string; documentId: string; name: string; path: string; authorName: string | null; kind: string; createdAt: string }>;
  topics: Array<{ term: string; score: number; documents: number }>;
  links: Array<{ from: string; to: string }>;
  insights: {
    empty: DashboardBrief[];
    stale: Array<DashboardBrief & { updatedAt: string }>;
    unlinked: DashboardBrief[];
    emptyCount: number;
    staleCount: number;
    unlinkedCount: number;
  };
}
