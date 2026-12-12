import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import type { AiProviderConfig, AiSettings, User } from '../../api/types';
import { apiError, installFetch, makeUser, renderWithProviders, type MockHandler } from '../../app/test-utils';

vi.mock('../../workspace/WorkspacePage', () => ({ default: () => <div>Workspace stub</div> }));

const provider = (p: AiProviderConfig['provider'], over: Partial<AiProviderConfig> = {}): AiProviderConfig => ({
  provider: p,
  label: p === 'openai' ? 'OpenAI' : p === 'anthropic' ? 'Claude (Anthropic)' : 'Microsoft Copilot (Azure OpenAI)',
  enabled: false,
  hasKey: false,
  keyHint: null,
  model: p === 'openai' ? 'gpt-4.1' : p === 'anthropic' ? 'claude-sonnet-4-5' : '',
  endpoint: null,
  apiVersion: null,
  updatedAt: null,
  lastTest: null,
  ...over,
});

const settings = (over: Partial<AiSettings> = {}): AiSettings => ({
  enabled: true,
  source: 'own',
  shared: { allowed: false, available: false, name: null, model: null, reason: null },
  defaultProvider: 'openai',
  guidelines: 'Be brief.',
  providers: [
    provider('openai', { hasKey: true, keyHint: '...a1b2', enabled: true, lastTest: { ok: true, at: new Date(Date.now() - 5 * 60_000).toISOString(), message: 'ok', latencyMs: 300 } }),
    provider('anthropic'),
    provider('copilot'),
  ],
  usage: { requests30d: 7, byProvider: { openai: 7 } },
  ...over,
});

function routes(me: User | null, extra: Record<string, MockHandler> = {}) {
  return {
    'GET /api/auth/me': me ? { body: { user: me } } : apiError(401, 'unauthorized', 'Not signed in'),
    'GET /api/ai/settings': { body: settings() },
    ...extra,
  };
}

const card = (p: string) => within(screen.getByTestId(`ai-provider-${p}`));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AdminAiPage', () => {
  it('renders the three providers with status badges, hints and usage', async () => {
    installFetch(routes(makeUser('admin')));
    renderWithProviders(<App />, { route: '/admin/ai' });
    expect(await screen.findByRole('heading', { name: /AI Assistant/ })).toBeInTheDocument();
    await screen.findByTestId('ai-provider-openai');

    expect(card('openai').getByText('Enabled', { selector: '.app-badge' })).toBeInTheDocument();
    expect(card('openai').getByText('Default')).toBeInTheDocument();
    expect(card('openai').getByText(/Last test passed 5 minutes ago/)).toBeInTheDocument();
    expect(card('openai').getByLabelText('API key')).toHaveAttribute('placeholder', '...a1b2');
    expect(card('openai').getByLabelText('API key')).toBeDisabled();
    expect(card('openai').getByRole('button', { name: 'Replace key' })).toBeInTheDocument();
    expect(card('openai').getByRole('button', { name: 'Remove key' })).toBeInTheDocument();
    expect(card('anthropic').getByText('Not configured')).toBeInTheDocument();
    expect(card('copilot').getByLabelText('Deployment name')).toBeInTheDocument();
    expect(card('copilot').getByLabelText('Endpoint')).toHaveAttribute('placeholder', 'https://<resource>.openai.azure.com');
    expect(card('copilot').getByText(/Microsoft 365 Copilot has no API-key access/)).toBeInTheDocument();
    expect(await screen.findByDisplayValue('Be brief.')).toBeInTheDocument();
    expect(screen.getByTestId('ai-usage')).toHaveTextContent('7 requests in the last 30 days');
    expect(document.querySelector('datalist option[value="gpt-4.1-mini"]')).not.toBeNull();
    expect(screen.getByRole('link', { name: /Users/ })).toHaveAttribute('href', '/admin/users');
  });

  it('lets admins review recent AI requests (timing, outcome, errors) on demand', async () => {
    const at = new Date(Date.now() - 2 * 60_000).toISOString();
    const entry = { id: 1, at, user: 'editor', provider: 'anthropic', model: 'claude-sonnet-5-5', action: null, status: 'ok', truncated: true, durationMs: 31800, firstTokenMs: 1200, inputTokens: 900, outputTokens: 4096, inputChars: 4000, outputChars: 9000, errorCode: null, errorMessage: null };
    const failed = { ...entry, id: 2, status: 'error', truncated: false, firstTokenMs: null, outputTokens: null, errorCode: 'ai_timeout', errorMessage: 'The provider took too long to respond.' };
    const mock = installFetch(routes(makeUser('admin'), {
      'GET /api/ai/logs?limit=50': { body: { entries: [failed, entry], summary: { total: 2, ok: 1, error: 1, aborted: 0, truncated: 1, avgFirstTokenMs: 1200, avgDurationMs: 31800 } } },
    }));
    renderWithProviders(<App />, { route: '/admin/ai' });
    const log = await screen.findByTestId('ai-log');
    expect(mock.calls.some((c) => c.url.includes('/api/ai/logs'))).toBe(false);

    fireEvent.click(within(log).getByText('Recent AI requests'));
    expect(await within(log).findByText('The provider took too long to respond.')).toBeInTheDocument();
    expect(within(log).getByText('Failed')).toBeInTheDocument();
    expect(within(log).getByText('Cut off')).toBeInTheDocument();
    expect(log).toHaveTextContent('2 requests, 1 failed, 1 cut off');
    expect(log).toHaveTextContent('avg first word 1.2s');
  });

  it('is only available to company admins', async () => {
    for (const role of ['editor', 'viewer'] as const) {
      installFetch(routes(makeUser(role)));
      renderWithProviders(<App />, { route: '/admin/ai' });
      expect(await screen.findByText(/don't have access/i)).toBeInTheDocument();
      cleanup();
    }

    installFetch(routes(makeUser('superadmin'), { 'GET /api/platform/companies': { body: { companies: [] } } }));
    renderWithProviders(<App />, { route: '/admin/ai' });
    await screen.findByRole('heading', { name: 'Companies' });
    expect(screen.getByTestId('location')).toHaveTextContent('/platform');
  });

  it('saves a new key without ever echoing the stored one and keeps Save disabled until dirty', async () => {
    const saved = provider('anthropic', { hasKey: true, keyHint: '...wxyz', enabled: true });
    const mock = installFetch(routes(makeUser('admin'), {
      'PUT /api/ai/providers/anthropic': { body: saved },
      'PUT /api/ai/providers/openai': { body: provider('openai') },
    }));
    renderWithProviders(<App />, { route: '/admin/ai' });
    await screen.findByTestId('ai-provider-anthropic');

    const save = card('anthropic').getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    fireEvent.change(card('anthropic').getByLabelText('API key'), { target: { value: 'sk-ant-secret-wxyz' } });
    expect(card('anthropic').getByText('Unsaved changes')).toBeInTheDocument();
    expect(save).toBeEnabled();

    fireEvent.click(card('anthropic').getByRole('button', { name: 'Show API key' }));
    expect(card('anthropic').getByLabelText('API key')).toHaveAttribute('type', 'text');
    fireEvent.click(card('anthropic').getByRole('button', { name: 'Hide API key' }));
    expect(card('anthropic').getByLabelText('API key')).toHaveAttribute('type', 'password');

    fireEvent.click(card('anthropic').getByRole('switch', { name: 'Enable Claude (Anthropic)' }));
    fireEvent.click(save);
    await waitFor(() => expect(card('anthropic').getByText('Enabled', { selector: '.app-badge' })).toBeInTheDocument());

    const put = mock.calls.find((c) => c.method === 'PUT' && c.url === '/api/ai/providers/anthropic')!;
    expect(put.body).toEqual({ model: 'claude-sonnet-4-5', endpoint: null, enabled: true, apiKey: 'sk-ant-secret-wxyz' });
    expect(card('anthropic').getByLabelText('API key')).toHaveValue('');
    expect(document.body.textContent).not.toContain('sk-ant-secret-wxyz');

    // saving another field of an existing key never sends or shows a key
    fireEvent.click(card('openai').getByRole('button', { name: /Advanced/ }));
    fireEvent.change(card('openai').getByLabelText(/Custom base URL/), { target: { value: 'https://llm.example.com/v1' } });
    fireEvent.click(card('openai').getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mock.calls.some((c) => c.url === '/api/ai/providers/openai')).toBe(true));
    const putOpenai = mock.calls.find((c) => c.url === '/api/ai/providers/openai')!;
    expect(putOpenai.body).toEqual({ model: 'gpt-4.1', endpoint: 'https://llm.example.com/v1', enabled: true });
    expect(putOpenai.body).not.toHaveProperty('apiKey');
  });

  it('removes a key after confirmation', async () => {
    const mock = installFetch(routes(makeUser('admin'), { 'PUT /api/ai/providers/openai': { body: provider('openai') } }));
    renderWithProviders(<App />, { route: '/admin/ai' });
    await screen.findByTestId('ai-provider-openai');
    fireEvent.click(card('openai').getByRole('button', { name: 'Remove key' }));
    fireEvent.click(await screen.findByTestId('confirm-button'));
    await waitFor(() => expect(card('openai').getByText('Not configured')).toBeInTheDocument());
    expect(mock.calls.find((c) => c.method === 'PUT' && c.url === '/api/ai/providers/openai')!.body).toEqual({ clearKey: true });
  });

  it('tests the unsaved form values and shows success and failure inline', async () => {
    let n = 0;
    const mock = installFetch(routes(makeUser('admin'), {
      'POST /api/ai/providers/anthropic/test': () =>
        ++n === 1
          ? { body: { ok: false, message: 'The provider rejected the API key', latencyMs: null, model: 'claude-sonnet-4-5' } }
          : { body: { ok: true, message: 'ok', latencyMs: 321, model: 'claude-sonnet-4-5' } },
    }));
    renderWithProviders(<App />, { route: '/admin/ai' });
    await screen.findByTestId('ai-provider-anthropic');

    const test = card('anthropic').getByRole('button', { name: 'Test connection' });
    expect(test).toBeDisabled();
    fireEvent.change(card('anthropic').getByLabelText('API key'), { target: { value: 'wrong-key-123' } });
    fireEvent.click(test);
    await waitFor(() => expect(screen.getByTestId('ai-test-anthropic')).toHaveTextContent('The provider rejected the API key'));
    expect(mock.calls.find((c) => c.url.endsWith('/anthropic/test'))!.body).toMatchObject({ apiKey: 'wrong-key-123', model: 'claude-sonnet-4-5' });
    expect(screen.getByTestId('ai-test-anthropic')).toHaveAttribute('aria-live', 'polite');

    fireEvent.click(test);
    await waitFor(() => expect(screen.getByTestId('ai-test-anthropic')).toHaveTextContent(/Connection works - claude-sonnet-4-5 · 321 ms/));
  });

  it('requires the Azure endpoint and shows API validation errors inline', async () => {
    installFetch(routes(makeUser('admin'), {
      'PUT /api/ai/providers/copilot': apiError(400, 'validation', 'Endpoint must be https', { field: 'endpoint', provider: 'copilot' }),
    }));
    renderWithProviders(<App />, { route: '/admin/ai' });
    await screen.findByTestId('ai-provider-copilot');
    fireEvent.change(card('copilot').getByLabelText('API key'), { target: { value: 'azure-key-123456' } });
    fireEvent.change(card('copilot').getByLabelText('Deployment name'), { target: { value: 'my-gpt' } });
    fireEvent.click(card('copilot').getByRole('button', { name: 'Save' }));
    expect(await card('copilot').findByText('The endpoint of your Azure OpenAI resource is required.')).toBeInTheDocument();

    fireEvent.change(card('copilot').getByLabelText('Endpoint'), { target: { value: 'http://nope' } });
    fireEvent.click(card('copilot').getByRole('button', { name: 'Save' }));
    expect(await card('copilot').findByText('Endpoint must be https')).toBeInTheDocument();
    expect(card('copilot').getByLabelText('Endpoint')).toHaveAttribute('aria-invalid', 'true');
  });

  it('saves the master switch, default provider and guidelines with a character counter', async () => {
    const mock = installFetch(routes(makeUser('admin'), {
      'PUT /api/ai/settings': (req) => ({ body: settings({ ...(req.body as object), enabled: false }) }),
    }));
    renderWithProviders(<App />, { route: '/admin/ai' });
    const area = await screen.findByRole('textbox', { name: 'Company writing guidelines' });
    expect(screen.getByText('9 / 4000')).toBeInTheDocument();
    fireEvent.change(area, { target: { value: 'Use plain English.' } });
    expect(screen.getByText('18 / 4000')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: /Enable AI Assistant for the company/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(mock.calls.some((c) => c.method === 'PUT' && c.url === '/api/ai/settings')).toBe(true));
    expect(mock.calls.find((c) => c.url === '/api/ai/settings' && c.method === 'PUT')!.body).toEqual({
      enabled: false,
      defaultProvider: 'openai',
      guidelines: 'Use plain English.',
    });
  });

  it('shows an error banner with retry when loading fails', async () => {
    let fail = true;
    installFetch(routes(makeUser('admin'), {
      'GET /api/ai/settings': () => (fail ? apiError(500, 'internal', 'boom') : { body: settings() }),
    }));
    renderWithProviders(<App />, { route: '/admin/ai' });
    expect(await screen.findByRole('alert')).toHaveTextContent(/server ran into a problem/i);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('ai-provider-openai')).toBeInTheDocument();
  });
});
