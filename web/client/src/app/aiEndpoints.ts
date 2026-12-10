import { api } from '../api/client';
import type { AiLogs, AiProviderConfig, AiProviderId, AiSettings, AiStatus } from '../api/types';

export interface AiProviderInput {
  apiKey?: string;
  clearKey?: boolean;
  model?: string;
  endpoint?: string | null;
  apiVersion?: string | null;
  enabled?: boolean;
}

export interface AiTestResult { ok: boolean; message: string; latencyMs: number | null; model: string }

export interface AiSettingsPatch { enabled?: boolean; defaultProvider?: AiProviderId | null; guidelines?: string }

const providerUrl = (p: AiProviderId) => `/api/ai/providers/${encodeURIComponent(p)}`;

export const aiApi = {
  status: () => api.get<AiStatus>('/api/ai/status'),
  settings: () => api.get<AiSettings>('/api/ai/settings'),
  logs: (limit = 50) => api.get<AiLogs>(`/api/ai/logs?limit=${limit}`),
  updateSettings: (patch: AiSettingsPatch) => api.put<AiSettings>('/api/ai/settings', patch),
  saveProvider: (p: AiProviderId, input: AiProviderInput) => api.put<AiProviderConfig>(providerUrl(p), input),
  test: (p: AiProviderId, input: AiProviderInput) => api.post<AiTestResult>(`${providerUrl(p)}/test`, input),
};
