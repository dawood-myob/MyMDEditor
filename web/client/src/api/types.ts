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
  /** the platform lets this company use the shared Cortexa AI model */
  sharedAiAllowed: boolean;
  /** uploaded images / files in bytes, and the storage limit that applies to this company */
  attachmentUsedBytes: number;
  attachmentQuotaBytes: number;
  /** false while the server default applies */
  attachmentQuotaCustom: boolean;
  createdAt: string;
}

export type StorageKind = 'image' | 'file' | 'audio' | 'video';

export interface StorageUsage {
  usedBytes: number;
  quotaBytes: number;
  quotaCustom: boolean;
  fileCount: number;
  maxFileBytes: number;
}

export interface StoredFile {
  id: string;
  name: string;
  mime: string;
  kind: StorageKind;
  size: number;
  url: string;
  createdAt: string;
  createdByName: string | null;
  /** documents that currently link to this file */
  references: number;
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
/** `shared` is the Cortexa-hosted model that the platform administrator offers to companies. */
export type ChatProviderId = AiProviderId | 'shared';
export type AiSource = 'own' | 'shared';
export type ReasoningMode = 'default' | 'off' | 'low' | 'medium' | 'high';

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

export type SearchProviderId = 'tavily' | 'brave' | 'serper' | 'exa';

export interface SearchProviderConfig {
  provider: SearchProviderId;
  label: string;
  enabled: boolean;
  hasKey: boolean;
  keyHint: string | null;
  updatedAt: string | null;
  lastTest: { ok: boolean; at: string; message: string; latencyMs: number | null } | null;
}

export interface AiWebSettings {
  /** the AI may read links people paste into the chat (no key needed) */
  reading: boolean;
  defaultSearch: SearchProviderId | null;
  search: SearchProviderConfig[];
}

export interface AiSettings {
  enabled: boolean;
  source: AiSource;
  defaultProvider: AiProviderId | null;
  guidelines: string;
  providers: AiProviderConfig[];
  /** absent when talking to a server that predates web access */
  web?: AiWebSettings;
  shared: { allowed: boolean; available: boolean; name: string | null; model: string | null; reason: string | null };
  usage: { requests30d: number; byProvider: Record<string, number> };
}

export interface AiLogEntry {
  id: number;
  at: string;
  user: string | null;
  company: { name: string; slug: string } | null;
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
  tokensPerSec: number | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface AiLogs {
  entries: AiLogEntry[];
  summary: {
    total: number;
    ok: number;
    error: number;
    aborted: number;
    truncated: number;
    avgFirstTokenMs: number | null;
    avgDurationMs: number | null;
    avgTokensPerSec: number | null;
  };
}

export interface AiStatus {
  available: boolean;
  source: AiSource;
  defaultProvider: ChatProviderId | null;
  providers: { provider: ChatProviderId; label: string; model: string }[];
  canConfigure: boolean;
  /** why AI is unavailable when it is not simply a missing key */
  reason: string | null;
  /** `search` is the provider a Web toggle would use, or null when the company has not set one up */
  web?: { reading: boolean; search: { provider: SearchProviderId; label: string } | null };
}

export interface SharedLlmConfig {
  enabled: boolean;
  name: string;
  endpoint: string | null;
  model: string;
  hasKey: boolean;
  keyHint: string | null;
  reasoning: ReasoningMode;
  firstResponseTimeoutSeconds: number;
  maxConcurrent: number;
  usable: boolean;
  updatedAt: string | null;
  lastTest: { ok: boolean; at: string; message: string; latencyMs: number | null } | null;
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
