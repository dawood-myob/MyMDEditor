import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import type { AiSettings, SharedLlmConfig } from '../../api/types';
import { apiError, installFetch, makeCompany, makeUser, renderWithProviders, type MockHandler } from '../../app/test-utils';

vi.mock('../../workspace/WorkspacePage', () => ({ default: () => <div>Workspace stub</div> }));

const settings = (over: Partial<AiSettings> = {}): AiSettings => ({
  enabled: true,
  source: 'own',
  shared: { allowed: true, available: true, name: "Dawood's model", model: 'qwen4:35b-a3b-nvfp4', reason: null },
  defaultProvider: null,
  guidelines: '',
  providers: [],
  usage: { requests30d: 4, byProvider: { shared: 3, openai: 1 } },
  ...over,
});

const config = (over: Partial<SharedLlmConfig> = {}): SharedLlmConfig => ({
  enabled: true,
  name: "Dawood's model",
  endpoint: 'http://192.168.68.66:11434/v1',
  model: 'qwen4:35b-a3b-nvfp4',
  hasKey: false,
  keyHint: null,
  reasoning: 'off',
  firstResponseTimeoutSeconds: 180,
  maxConcurrent: 2,
  usable: true,
  updatedAt: null,
  lastTest: null,
  ...over,
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Company AI source picker', () => {
  const admin = (extra: Record<string, MockHandler> = {}) => ({
    'GET /api/auth/me': { body: { user: makeUser('admin') } },
    'GET /api/ai/settings': { body: settings() },
    ...extra,
  });

  it('switches between the own key and the shared model', async () => {
    const mock = installFetch(admin({ 'PUT /api/ai/settings': { body: settings({ source: 'shared' }) } }));
    renderWithProviders(<App />, { route: '/admin/ai' });
    const own = await screen.findByTestId('ai-source-own');
    const shared = screen.getByTestId('ai-source-shared');
    expect(own).toHaveAttribute('aria-checked', 'true');
    expect(shared).toHaveTextContent("Dawood's model");

    fireEvent.click(shared);
    await waitFor(() => expect(screen.getByTestId('ai-source-shared')).toHaveAttribute('aria-checked', 'true'));
    expect(mock.calls.find((c) => c.method === 'PUT' && c.url === '/api/ai/settings')!.body).toEqual({ source: 'shared' });
    expect(screen.getByTestId('ai-usage')).toHaveTextContent('Cortexa shared model: 3');
  });

  it('disables the shared choice and explains why when the company is not allowed', async () => {
    installFetch(admin({
      'GET /api/ai/settings': { body: settings({ shared: { allowed: false, available: false, name: null, model: null, reason: 'Your platform admin has not enabled the shared model for your company.' } }) },
    }));
    renderWithProviders(<App />, { route: '/admin/ai' });
    const shared = await screen.findByTestId('ai-source-shared');
    expect(shared).toBeDisabled();
    expect(shared).toHaveTextContent('has not enabled the shared model');
  });

  it('warns that nothing falls back to the own key when the shared model went away', async () => {
    installFetch(admin({
      'GET /api/ai/settings': { body: settings({ source: 'shared', shared: { allowed: true, available: false, name: null, model: null, reason: 'The shared model is switched off.' } }) },
    }));
    renderWithProviders(<App />, { route: '/admin/ai' });
    const picker = await screen.findByTestId('ai-source');
    expect(await within(picker).findByRole('alert')).toHaveTextContent(/nothing falls back to your key/);
  });

  it('shows an API error when switching fails', async () => {
    installFetch(admin({ 'PUT /api/ai/settings': apiError(400, 'validation', 'The shared model is not available') }));
    renderWithProviders(<App />, { route: '/admin/ai' });
    fireEvent.click(await screen.findByTestId('ai-source-shared'));
    expect(await screen.findByText('The shared model is not available')).toBeInTheDocument();
    expect(screen.getByTestId('ai-source-own')).toHaveAttribute('aria-checked', 'true');
  });
});

describe('Platform shared AI model page', () => {
  const platform = (extra: Record<string, MockHandler> = {}) => ({
    'GET /api/auth/me': { body: { user: makeUser('superadmin') } },
    'GET /api/platform/ai/shared': {
      body: { config: config(), activeRequests: 1, usageByCompany: [{ companyId: 'company-1', requests: 5, errors: 1 }] },
    },
    'GET /api/platform/companies': {
      body: { companies: [makeCompany({ sharedAiAllowed: true }), makeCompany({ id: 'company-2', name: 'Globex', slug: 'globex' })] },
    },
    ...extra,
  });

  it('is reachable from the companies page and shows the connection and access list', async () => {
    installFetch(platform());
    renderWithProviders(<App />, { route: '/platform' });
    fireEvent.click(await screen.findByRole('link', { name: /Shared AI model/ }));
    expect(await screen.findByRole('heading', { name: /Shared AI model/ })).toBeInTheDocument();
    expect(await screen.findByLabelText('Server address')).toHaveValue('http://192.168.68.66:11434/v1');
    expect(screen.getByLabelText('Model name')).toHaveValue('qwen4:35b-a3b-nvfp4');
    expect(screen.getByLabelText('Display name')).toHaveValue("Dawood's model");
    expect(screen.getByLabelText('Thinking')).toHaveValue('off');
    expect(screen.getByRole('switch', { name: 'Allow Acme Corp to use the shared model' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Allow Globex to use the shared model' })).not.toBeChecked();
    expect(screen.getByTestId('shared-ai-access')).toHaveTextContent('5 requests in 30 days, 1 failed');
  });

  it('is only for platform admins', async () => {
    installFetch({ 'GET /api/auth/me': { body: { user: makeUser('admin') } }, 'GET /api/ai/settings': { body: settings() } });
    renderWithProviders(<App />, { route: '/platform/ai' });
    await screen.findByText(/don't have access/i);
    expect(screen.queryByLabelText('Server address')).toBeNull();
  });

  it('saves changes, sending the key only when one was typed', async () => {
    const mock = installFetch(platform({ 'PUT /api/platform/ai/shared': { body: config({ name: 'Local', hasKey: true, keyHint: '...1234' }) } }));
    renderWithProviders(<App />, { route: '/platform/ai' });
    const name = await screen.findByLabelText('Display name');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();

    fireEvent.change(name, { target: { value: 'Local' } });
    fireEvent.change(screen.getByLabelText('Access key (optional)'), { target: { value: 'secret-key-1234' } });
    fireEvent.click(save);
    await waitFor(() => expect(mock.calls.some((c) => c.method === 'PUT' && c.url === '/api/platform/ai/shared')).toBe(true));
    expect(mock.calls.find((c) => c.method === 'PUT' && c.url === '/api/platform/ai/shared')!.body).toMatchObject({
      name: 'Local',
      endpoint: 'http://192.168.68.66:11434/v1',
      reasoning: 'off',
      firstResponseTimeoutSeconds: 180,
      maxConcurrent: 2,
      apiKey: 'secret-key-1234',
    });
    await waitFor(() => expect(screen.getByLabelText('Access key (optional)')).toHaveValue(''));
    expect(document.body.textContent).not.toContain('secret-key-1234');
  });

  it('tests the connection with the form values and shows the time in seconds', async () => {
    const mock = installFetch(platform({
      'POST /api/platform/ai/shared/test': { body: { ok: true, message: 'Connection works - qwen4:35b-a3b-nvfp4 answered', latencyMs: 1740, model: 'qwen4:35b-a3b-nvfp4', models: ['qwen4:35b-a3b-nvfp4', 'llama3'] } },
    }));
    renderWithProviders(<App />, { route: '/platform/ai' });
    fireEvent.change(await screen.findByLabelText('Server address'), { target: { value: 'http://10.0.0.5:11434/v1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    const result = await screen.findByTestId('shared-test-result');
    expect(result).toHaveTextContent('Connection works');
    expect(result).toHaveTextContent('(1.7s)');
    expect(mock.calls.find((c) => c.url.endsWith('/shared/test'))!.body).toMatchObject({ endpoint: 'http://10.0.0.5:11434/v1' });
    expect(document.querySelector('datalist option[value="llama3"]')).not.toBeNull();
  });

  it('shows a failed test as an error', async () => {
    installFetch(platform({ 'POST /api/platform/ai/shared/test': { body: { ok: false, message: 'Could not reach the server', latencyMs: null, model: '', models: [] } } }));
    renderWithProviders(<App />, { route: '/platform/ai' });
    await screen.findByLabelText('Server address');
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByTestId('shared-test-result')).toHaveTextContent('Could not reach the server');
  });

  it('allows and withdraws a company', async () => {
    const mock = installFetch(platform({
      'PATCH /api/platform/companies/company-2': { body: { company: makeCompany({ id: 'company-2', name: 'Globex', slug: 'globex', sharedAiAllowed: true }) } },
    }));
    renderWithProviders(<App />, { route: '/platform/ai' });
    const sw = await screen.findByRole('switch', { name: 'Allow Globex to use the shared model' });
    fireEvent.click(sw);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Allow Globex to use the shared model' })).toBeChecked());
    expect(mock.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ sharedAiAllowed: true });
  });

  it('lists shared-model requests with tokens per second', async () => {
    const entry = { id: 1, at: new Date().toISOString(), user: 'editor', company: { name: 'Acme Corp', slug: 'acme' }, provider: 'shared', model: 'qwen4', action: null, status: 'ok', truncated: false, durationMs: 4200, firstTokenMs: 900, inputTokens: 10, outputTokens: 80, inputChars: 40, outputChars: 300, tokensPerSec: 24.2, errorCode: null, errorMessage: null };
    installFetch(platform({
      'GET /api/platform/ai/logs?limit=50': { body: { entries: [entry], summary: { total: 1, ok: 1, error: 0, aborted: 0, truncated: 0, avgFirstTokenMs: 900, avgDurationMs: 4200, avgTokensPerSec: 24.2 } } },
    }));
    renderWithProviders(<App />, { route: '/platform/ai' });
    const log = await screen.findByTestId('ai-log');
    fireEvent.click(within(log).getByText('Shared model requests'));
    expect(await within(log).findByText('24.2/s')).toBeInTheDocument();
    expect(log).toHaveTextContent('avg 24.2 tokens/s');
    expect(log).toHaveTextContent('Acme Corp');
    expect(log).toHaveTextContent('4.2s');
  });
});
