import { api } from '../api/client';

export type ApiScope = 'docs:read' | 'docs:write' | 'docs:delete';

export interface ApiClient {
  id: string;
  clientId: string;
  name: string;
  description: string;
  scopes: ApiScope[];
  disabled: boolean;
  expiresAt: string | null;
  expired: boolean;
  secretHint: string;
  createdByName: string | null;
  createdAt: string;
  secretRotatedAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  activeTokens: number;
}

export interface ApiSettings {
  baseUrl: string;
  tokenIdleMinutes: number;
  tokenMaxHours: number;
  rateLimitPerMin: number;
  scopes: Record<ApiScope, string>;
}

export interface ApiAuditEntry {
  id: number;
  clientName: string;
  channel: 'rest' | 'mcp' | 'token' | string;
  action: string;
  target: string | null;
  status: number;
  ip: string | null;
  createdAt: string;
}

export interface NewApiClientInput {
  name: string;
  description?: string;
  scopes: ApiScope[];
  expiresInDays?: number | null;
}

export interface ApiClientPatch {
  name?: string;
  description?: string;
  scopes?: ApiScope[];
  disabled?: boolean;
  expiresInDays?: number | null;
}

export interface ClientWithSecret {
  client: ApiClient;
  clientSecret: string;
}

export const ACCESS_PRESETS: Array<{ id: string; label: string; description: string; scopes: ApiScope[] }> = [
  { id: 'read', label: 'Read only', description: 'Search and read documents. Cannot change anything.', scopes: ['docs:read'] },
  { id: 'write', label: 'Read and write', description: 'Also create documents and edit them. Cannot delete.', scopes: ['docs:read', 'docs:write'] },
  { id: 'full', label: 'Full access', description: 'Also delete documents and folders.', scopes: ['docs:read', 'docs:write', 'docs:delete'] },
];

/** The preset that exactly matches a scope list, or an empty string for a custom combination. */
export function presetFor(scopes: readonly ApiScope[]): string {
  const sorted = [...scopes].sort().join(',');
  return ACCESS_PRESETS.find((p) => [...p.scopes].sort().join(',') === sorted)?.id ?? '';
}

export const SCOPE_LABEL: Record<ApiScope, string> = { 'docs:read': 'Read', 'docs:write': 'Write', 'docs:delete': 'Delete' };

export const apiAccess = {
  list: () => api.get<{ clients: ApiClient[]; settings: ApiSettings }>('/api/api-clients'),
  create: (input: NewApiClientInput) => api.post<ClientWithSecret>('/api/api-clients', input),
  update: (id: string, patch: ApiClientPatch) =>
    api.patch<{ client: ApiClient }>(`/api/api-clients/${encodeURIComponent(id)}`, patch).then((r) => r.client),
  rotate: (id: string) => api.post<ClientWithSecret>(`/api/api-clients/${encodeURIComponent(id)}/rotate`),
  revokeTokens: (id: string) => api.post<{ revoked: number }>(`/api/api-clients/${encodeURIComponent(id)}/revoke-tokens`).then((r) => r.revoked),
  remove: (id: string) => api.del(`/api/api-clients/${encodeURIComponent(id)}`),
  audit: (clientId?: string) =>
    api.get<{ entries: ApiAuditEntry[] }>(`/api/api-audit?limit=100${clientId ? `&clientId=${encodeURIComponent(clientId)}` : ''}`).then((r) => r.entries),
};

/** Ready-to-paste examples for the Client ID shown to the administrator. */
export function snippets(baseUrl: string, clientId: string, secret = '<client secret>') {
  return {
    token: `curl -s -X POST ${baseUrl}/api/v1/oauth/token \\\n  -d grant_type=client_credentials \\\n  -d client_id=${clientId} \\\n  -d client_secret=${secret}`,
    call: `curl -s ${baseUrl}/api/v1/search?q=onboarding \\\n  -H "Authorization: Bearer <access_token>"`,
    mcp: JSON.stringify({ mcpServers: { cortexa: { url: `${baseUrl}/mcp`, headers: { Authorization: 'Bearer <access_token>' } } } }, null, 2),
  };
}
