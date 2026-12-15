import { api } from '../api/client';
import type { AiLogs, AiProviderConfig, AiProviderId, AiSettings, AiSource, AiStatus, ReasoningMode, SearchProviderConfig, SearchProviderId, SharedLlmConfig } from '../api/types';

export interface AiProviderInput {
  apiKey?: string;
  clearKey?: boolean;
  model?: string;
  endpoint?: string | null;
  apiVersion?: string | null;
  enabled?: boolean;
}

export interface AiTestResult { ok: boolean; message: string; latencyMs: number | null; model: string }

export interface AiSettingsPatch { enabled?: boolean; source?: AiSource; defaultProvider?: AiProviderId | null; guidelines?: string }

export interface SearchProviderInput { apiKey?: string; clearKey?: boolean; enabled?: boolean }
export interface AiWebPatch { reading?: boolean; defaultSearch?: SearchProviderId | null }
export interface SearchTestResult { ok: boolean; message: string; latencyMs: number | null; results: number }

export interface SharedLlmInput {
  enabled?: boolean;
  name?: string;
  endpoint?: string;
  model?: string;
  apiKey?: string;
  clearKey?: boolean;
  reasoning?: ReasoningMode;
  firstResponseTimeoutSeconds?: number;
  maxConcurrent?: number;
}

export interface SharedLlmState {
  config: SharedLlmConfig;
  activeRequests: number;
  usageByCompany: { companyId: string; requests: number; errors: number }[];
}

export interface SharedTestResult { ok: boolean; message: string; latencyMs: number | null; model: string; models: string[] }

const providerUrl = (p: AiProviderId) => `/api/ai/providers/${encodeURIComponent(p)}`;
const searchUrl = (p: SearchProviderId) => `/api/ai/search/${encodeURIComponent(p)}`;

export const aiApi = {
  status: () => api.get<AiStatus>('/api/ai/status'),
  settings: () => api.get<AiSettings>('/api/ai/settings'),
  logs: (limit = 50) => api.get<AiLogs>(`/api/ai/logs?limit=${limit}`),
  updateSettings: (patch: AiSettingsPatch) => api.put<AiSettings>('/api/ai/settings', patch),
  saveProvider: (p: AiProviderId, input: AiProviderInput) => api.put<AiProviderConfig>(providerUrl(p), input),
  test: (p: AiProviderId, input: AiProviderInput) => api.post<AiTestResult>(`${providerUrl(p)}/test`, input),
  updateWeb: (patch: AiWebPatch) => api.put<AiSettings>('/api/ai/web', patch),
  saveSearch: (p: SearchProviderId, input: SearchProviderInput) => api.put<SearchProviderConfig>(searchUrl(p), input),
  deleteSearch: (p: SearchProviderId) => api.del(searchUrl(p)),
  testSearch: (p: SearchProviderId, input: SearchProviderInput) => api.post<SearchTestResult>(`${searchUrl(p)}/test`, input),
};

/** Platform administrators only: the model Cortexa hosts for companies. */
export const sharedAiApi = {
  get: () => api.get<SharedLlmState>('/api/platform/ai/shared'),
  save: (input: SharedLlmInput) => api.put<SharedLlmConfig>('/api/platform/ai/shared', input),
  test: (input: SharedLlmInput) => api.post<SharedTestResult>('/api/platform/ai/shared/test', input),
  logs: (limit = 30) => api.get<AiLogs>(`/api/platform/ai/logs?limit=${limit}`),
};
