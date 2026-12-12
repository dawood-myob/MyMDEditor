import { api } from '../api/client';
import type { AiLogs, AiProviderConfig, AiProviderId, AiSettings, AiSource, AiStatus, ReasoningMode, SharedLlmConfig } from '../api/types';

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

export const aiApi = {
  status: () => api.get<AiStatus>('/api/ai/status'),
  settings: () => api.get<AiSettings>('/api/ai/settings'),
  logs: (limit = 50) => api.get<AiLogs>(`/api/ai/logs?limit=${limit}`),
  updateSettings: (patch: AiSettingsPatch) => api.put<AiSettings>('/api/ai/settings', patch),
  saveProvider: (p: AiProviderId, input: AiProviderInput) => api.put<AiProviderConfig>(providerUrl(p), input),
  test: (p: AiProviderId, input: AiProviderInput) => api.post<AiTestResult>(`${providerUrl(p)}/test`, input),
};

/** Platform administrators only: the model Cortexa hosts for companies. */
export const sharedAiApi = {
  get: () => api.get<SharedLlmState>('/api/platform/ai/shared'),
  save: (input: SharedLlmInput) => api.put<SharedLlmConfig>('/api/platform/ai/shared', input),
  test: (input: SharedLlmInput) => api.post<SharedTestResult>('/api/platform/ai/shared/test', input),
  logs: (limit = 30) => api.get<AiLogs>(`/api/platform/ai/logs?limit=${limit}`),
};
