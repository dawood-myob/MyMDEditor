import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import type { AiSettings, SearchProviderConfig, SearchProviderId } from '../../api/types';
import { apiError, installFetch, makeUser, renderWithProviders, type MockHandler } from '../../app/test-utils';
import { mergeWeb } from '../AiWebAccess';

vi.mock('../../workspace/WorkspacePage', () => ({ default: () => <div>Workspace stub</div> }));

const LABELS: Record<SearchProviderId, string> = { tavily: 'Tavily', brave: 'Brave Search', serper: 'Serper (Google)', exa: 'Exa' };

const search = (p: SearchProviderId, over: Partial<SearchProviderConfig> = {}): SearchProviderConfig => ({
  provider: p,
  label: LABELS[p],
  enabled: false,
  hasKey: false,
  keyHint: null,
  updatedAt: null,
  lastTest: null,
  ...over,
});

const settings = (web?: Partial<NonNullable<AiSettings['web']>>): AiSettings => ({
  enabled: true,
  source: 'own',
  shared: { allowed: false, available: false, name: null, model: null, reason: null },
  defaultProvider: null,
  guidelines: '',
  providers: [],
  usage: { requests30d: 0, byProvider: {} },
  web: { reading: true, defaultSearch: null, search: (['tavily', 'brave', 'serper', 'exa'] as const).map((p) => search(p)), ...web },
});

function routes(s: AiSettings, extra: Record<string, MockHandler> = {}) {
  return {
    'GET /api/auth/me': { body: { user: makeUser('admin') } },
    'GET /api/ai/settings': { body: s },
    ...extra,
  };
}

const card = (p: string) => within(screen.getByTestId(`ai-search-${p}`));

async function open(s: AiSettings, extra: Record<string, MockHandler> = {}) {
  const mock = installFetch(routes(s, extra));
  renderWithProviders(<App />, { route: '/admin/ai' });
  await screen.findByTestId('ai-web-access');
  return mock;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Admin → AI → Web access', () => {
  it('shows the four search services, the link-reading switch and the privacy note', async () => {
    await open(settings());
    for (const p of ['tavily', 'brave', 'serper', 'exa']) {
      expect(card(p).getByText('Not configured')).toBeInTheDocument();
    }
    expect(screen.getByRole('switch', { name: /Let the AI read links/ })).toBeChecked();
    expect(screen.getByText(/never the document/)).toBeInTheDocument();
    expect(screen.getByLabelText('Default search service')).toBeDisabled();
    expect(card('tavily').getByRole('button', { name: 'Test connection' })).toBeDisabled();
  });

  it('is hidden for a server that does not know about web access', async () => {
    const s = settings();
    delete s.web;
    installFetch(routes(s));
    renderWithProviders(<App />, { route: '/admin/ai' });
    await screen.findByRole('heading', { name: 'Company writing guidelines' });
    expect(screen.queryByTestId('ai-web-access')).toBeNull();
  });

  it('saves a key without echoing it, and never shows it again', async () => {
    const secret = 'tvly-secret-abcdef1234';
    const saved = search('tavily', { hasKey: true, keyHint: '...1234', enabled: true });
    let current = settings();
    const mock = await open(current, {
      // the server's view changes once the key is stored; the page refreshes from it
      'GET /api/ai/settings': () => ({ body: current }),
      'PUT /api/ai/search/tavily': () => {
        current = settings({ search: [saved, search('brave'), search('serper'), search('exa')], defaultSearch: 'tavily' });
        return { body: saved };
      },
    });

    const save = card('tavily').getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    fireEvent.change(card('tavily').getByLabelText('API key'), { target: { value: secret } });
    expect(card('tavily').getByText('Unsaved changes')).toBeInTheDocument();
    fireEvent.click(card('tavily').getByRole('switch', { name: 'Enable Tavily search' }));
    fireEvent.click(save);

    await waitFor(() => expect(card('tavily').getByText('Enabled', { selector: '.app-badge' })).toBeInTheDocument());
    expect(card('tavily').getByLabelText('API key')).toHaveValue('');
    expect(card('tavily').getByLabelText('API key')).toBeDisabled();
    expect(card('tavily').getByText('Default')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(secret);
    expect(JSON.stringify(mock.calls.filter((c) => c.method === 'GET'))).not.toContain(secret);
  });

  it('sends the typed key and the enabled flag, and nothing else', async () => {
    const mock = await open(settings(), { 'PUT /api/ai/search/brave': { body: search('brave', { hasKey: true, keyHint: '...wxyz', enabled: true }) } });
    fireEvent.change(card('brave').getByLabelText('API key'), { target: { value: '  brave-key-wxyz  ' } });
    fireEvent.click(card('brave').getByRole('switch', { name: 'Enable Brave Search search' }));
    fireEvent.click(card('brave').getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mock.calls.some((c) => c.method === 'PUT' && c.url === '/api/ai/search/brave')).toBe(true));
    expect(mock.calls.find((c) => c.url === '/api/ai/search/brave')!.body).toEqual({ apiKey: 'brave-key-wxyz', enabled: true });
  });

  it('rejects keys of the wrong length before calling the server and shows server errors inline', async () => {
    const mock = await open(settings(), {
      'PUT /api/ai/search/exa': apiError(400, 'validation', 'The API key looks invalid'),
    });
    fireEvent.change(card('exa').getByLabelText('API key'), { target: { value: 'short' } });
    fireEvent.click(card('exa').getByRole('button', { name: 'Save' }));
    expect(await card('exa').findByText('API keys are 8 to 500 characters long.')).toBeInTheDocument();
    expect(mock.calls.some((c) => c.method === 'PUT')).toBe(false);

    fireEvent.change(card('exa').getByLabelText('API key'), { target: { value: 'long-enough-key' } });
    fireEvent.click(card('exa').getByRole('button', { name: 'Save' }));
    expect(await card('exa').findByText('The API key looks invalid')).toBeInTheDocument();
    expect(card('exa').getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('toggles the key field visibility while typing', async () => {
    await open(settings());
    fireEvent.click(card('serper').getByRole('button', { name: 'Show API key' }));
    expect(card('serper').getByLabelText('API key')).toHaveAttribute('type', 'text');
    fireEvent.click(card('serper').getByRole('button', { name: 'Hide API key' }));
    expect(card('serper').getByLabelText('API key')).toHaveAttribute('type', 'password');
  });

  it('tests the typed key and shows success and failure inline, without saving', async () => {
    let n = 0;
    const mock = await open(settings(), {
      'POST /api/ai/search/tavily/test': () =>
        ++n === 1
          ? { body: { ok: false, message: 'The search service rejected the API key.', latencyMs: null, results: 0 } }
          : { body: { ok: true, message: 'ok', latencyMs: 210, results: 3 } },
    });
    fireEvent.change(card('tavily').getByLabelText('API key'), { target: { value: 'wrong-key-123' } });
    fireEvent.click(card('tavily').getByRole('button', { name: 'Test connection' }));
    await waitFor(() => expect(screen.getByTestId('ai-search-test-tavily')).toHaveTextContent('The search service rejected the API key.'));
    expect(mock.calls.find((c) => c.url.endsWith('/tavily/test'))!.body).toEqual({ apiKey: 'wrong-key-123' });

    fireEvent.click(card('tavily').getByRole('button', { name: 'Test connection' }));
    await waitFor(() => expect(screen.getByTestId('ai-search-test-tavily')).toHaveTextContent('Search works - 3 results · 210 ms'));
    expect(mock.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('shows a network error from the test as a failure', async () => {
    await open(settings(), { 'POST /api/ai/search/brave/test': apiError(429, 'rate_limited', 'Too many requests') });
    fireEvent.change(card('brave').getByLabelText('API key'), { target: { value: 'brave-key-12345' } });
    fireEvent.click(card('brave').getByRole('button', { name: 'Test connection' }));
    await waitFor(() => expect(screen.getByTestId('ai-search-test-brave')).toHaveTextContent(/Test failed: .*Too many requests/));
  });

  it('removes a key after confirmation', async () => {
    const stored = search('serper', { hasKey: true, keyHint: '...9999', enabled: true });
    let current = settings({ search: [search('tavily'), search('brave'), stored, search('exa')], defaultSearch: 'serper' });
    const mock = await open(current, {
      'GET /api/ai/settings': () => ({ body: current }),
      'DELETE /api/ai/search/serper': () => {
        current = settings();
        return { status: 204 };
      },
    });
    expect(card('serper').getByText('Default')).toBeInTheDocument();
    expect(card('serper').getByLabelText('API key')).toHaveAttribute('placeholder', '...9999');
    fireEvent.click(card('serper').getByRole('button', { name: 'Remove key' }));
    fireEvent.click(await screen.findByTestId('confirm-button'));
    await waitFor(() => expect(card('serper').getByText('Not configured')).toBeInTheDocument());
    expect(mock.calls.some((c) => c.method === 'DELETE' && c.url === '/api/ai/search/serper')).toBe(true);
  });

  it('turns link reading off and back on', async () => {
    const mock = await open(settings(), {
      'PUT /api/ai/web': (req) => ({ body: settings({ reading: (req.body as { reading: boolean }).reading }) }),
    });
    const sw = screen.getByRole('switch', { name: /Let the AI read links/ });
    fireEvent.click(sw);
    await waitFor(() => expect(sw).not.toBeChecked());
    expect(mock.calls.find((c) => c.url === '/api/ai/web')!.body).toEqual({ reading: false });
    fireEvent.click(sw);
    await waitFor(() => expect(sw).toBeChecked());
  });

  it('shows an error and keeps the old value when saving the switch fails', async () => {
    await open(settings(), { 'PUT /api/ai/web': apiError(400, 'validation', 'Nothing to change') });
    const sw = screen.getByRole('switch', { name: /Let the AI read links/ });
    fireEvent.click(sw);
    expect(await screen.findByText('Nothing to change')).toBeInTheDocument();
    expect(sw).toBeChecked();
  });

  it('lets the admin choose the default search service among the usable ones only', async () => {
    const usable = search('brave', { hasKey: true, keyHint: '...b', enabled: true });
    const disabled = search('exa', { hasKey: true, keyHint: '...e', enabled: false });
    const web = { search: [search('tavily'), usable, search('serper'), disabled] };
    const mock = await open(settings(web), {
      'PUT /api/ai/web': { body: settings({ ...web, defaultSearch: 'brave' }) },
    });
    const select = screen.getByLabelText('Default search service');
    expect(select).toBeEnabled();
    const options = within(select).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Automatic (first available)', 'Brave Search']);
    fireEvent.change(select, { target: { value: 'brave' } });
    await waitFor(() => expect(mock.calls.find((c) => c.url === '/api/ai/web')?.body).toEqual({ defaultSearch: 'brave' }));
    await waitFor(() => expect(card('brave').getByText('Default')).toBeInTheDocument());
  });
});

describe('mergeWeb', () => {
  it('keeps the same object for a provider that did not change so its draft is not reset', () => {
    const prev = settings().web!;
    const next = { ...prev, search: prev.search.map((p) => (p.provider === 'exa' ? { ...p, hasKey: true, keyHint: '...x' } : { ...p })) };
    const merged = mergeWeb(prev, next);
    expect(merged.search[0]).toBe(prev.search[0]);
    expect(merged.search[3]).not.toBe(prev.search[3]);
    expect(merged.search[3].hasKey).toBe(true);
  });
});
