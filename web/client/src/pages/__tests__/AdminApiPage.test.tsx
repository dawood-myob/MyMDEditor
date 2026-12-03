import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import type { User } from '../../api/types';
import type { ApiAuditEntry, ApiClient, ApiSettings } from '../../app/apiAccess';
import { apiError, installFetch, makeUser, renderWithProviders, type MockHandler } from '../../app/test-utils';

vi.mock('../../workspace/WorkspacePage', () => ({ default: () => <div>Workspace stub</div> }));

const settings: ApiSettings = {
  baseUrl: 'https://cortexa.example.com',
  tokenIdleMinutes: 30,
  tokenMaxHours: 8,
  rateLimitPerMin: 600,
  scopes: { 'docs:read': 'Read', 'docs:write': 'Write', 'docs:delete': 'Delete' },
};

const client = (over: Partial<ApiClient> = {}): ApiClient => ({
  id: 'k1',
  clientId: 'cxa_c_0123456789abcdef0123',
  name: 'Support bot',
  description: 'Answers tickets',
  scopes: ['docs:read'],
  disabled: false,
  expiresAt: null,
  expired: false,
  secretHint: 'a1b2',
  createdByName: 'Alice',
  createdAt: '2026-01-01T00:00:00.000Z',
  secretRotatedAt: null,
  lastUsedAt: null,
  lastUsedIp: null,
  activeTokens: 0,
  ...over,
});

const entry = (over: Partial<ApiAuditEntry> = {}): ApiAuditEntry => ({
  id: 1,
  clientName: 'Support bot',
  channel: 'mcp',
  action: 'tool:search_documents',
  target: null,
  status: 200,
  ip: '10.0.0.1',
  createdAt: '2026-01-02T10:00:00.000Z',
  ...over,
});

function routes(me: User | null, clients: ApiClient[], extra: Record<string, MockHandler> = {}) {
  return {
    'GET /api/auth/me': me ? { body: { user: me } } : apiError(401, 'unauthorized', 'Not signed in'),
    'GET /api/api-clients': { body: { clients, settings } },
    'GET /api/api-audit': { body: { entries: [entry()] } },
    ...extra,
  };
}

const row = (name: string) => within(screen.getByTestId(`api-client-${name}`));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AdminApiPage', () => {
  it('lists clients with status, access, token counts and activity', async () => {
    installFetch(
      routes(makeUser('admin'), [
        client({ activeTokens: 2, lastUsedAt: '2026-01-02T09:00:00.000Z', scopes: ['docs:read', 'docs:write'] }),
        client({ id: 'k2', name: 'Old script', clientId: 'cxa_c_ffffffffffffffffffff', disabled: true }),
        client({ id: 'k3', name: 'Expired job', clientId: 'cxa_c_eeeeeeeeeeeeeeeeeeee', expired: true, expiresAt: '2025-01-01T00:00:00.000Z' }),
      ]),
    );
    renderWithProviders(<App />, { route: '/admin/api' });
    expect(await screen.findByRole('heading', { level: 1, name: /API access/ })).toBeInTheDocument();
    await screen.findByTestId('api-client-Support bot');

    expect(screen.getByText(/30 minutes without use/)).toBeInTheDocument();
    expect(row('Support bot').getByText('cxa_c_0123456789abcdef0123')).toBeInTheDocument();
    expect(row('Support bot').getByText('Active')).toBeInTheDocument();
    expect(row('Support bot').getByText('2 active tokens')).toBeInTheDocument();
    expect(row('Support bot').getByText('Read')).toBeInTheDocument();
    expect(row('Support bot').getByText('Write')).toBeInTheDocument();
    expect(row('Support bot').queryByText('Delete', { selector: '.app-badge' })).toBeNull();
    expect(row('Old script').getByText('Disabled')).toBeInTheDocument();
    expect(row('Old script').getByRole('button', { name: /Enable/ })).toBeInTheDocument();
    expect(row('Expired job').getByText('Expired')).toBeInTheDocument();
    expect(row('Old script').getByRole('button', { name: /Revoke tokens/ })).toBeDisabled();
    expect(await screen.findByText('tool:search_documents')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Users/ })).toHaveAttribute('href', '/admin/users');
    expect(screen.getByRole('link', { name: /API access/ })).toHaveAttribute('href', '/admin/api');
  });

  it('is only available to company admins', async () => {
    for (const role of ['editor', 'viewer'] as const) {
      installFetch(routes(makeUser(role), []));
      renderWithProviders(<App />, { route: '/admin/api' });
      expect(await screen.findByText(/don't have access/i)).toBeInTheDocument();
      cleanup();
    }

    installFetch(routes(makeUser('superadmin'), [], { 'GET /api/platform/companies': { body: { companies: [] } } }));
    renderWithProviders(<App />, { route: '/admin/api' });
    await screen.findByRole('heading', { name: 'Companies' });
    expect(screen.getByTestId('location')).toHaveTextContent('/platform');
  });

  it('shows an empty state with a way to create the first client', async () => {
    installFetch(routes(makeUser('admin'), []));
    renderWithProviders(<App />, { route: '/admin/api' });
    expect(await screen.findByText('No API clients yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create the first client' }));
    expect(await screen.findByRole('dialog', { name: 'New API client' })).toBeInTheDocument();
  });

  it('shows a retryable error when the list cannot be loaded', async () => {
    let fail = true;
    installFetch(
      routes(makeUser('admin'), [], {
        'GET /api/api-clients': () => (fail ? apiError(500, 'internal', 'boom') : { body: { clients: [client()], settings } }),
      }),
    );
    renderWithProviders(<App />, { route: '/admin/api' });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('api-client-Support bot')).toBeInTheDocument();
  });

  it('creates a client and shows the secret once, requiring confirmation before closing', async () => {
    const created = client({ id: 'k9', name: 'Agent', clientId: 'cxa_c_aaaaaaaaaaaaaaaaaaaa', scopes: ['docs:read', 'docs:write'] });
    const mock = installFetch(
      routes(makeUser('admin'), [], {
        'POST /api/api-clients': { status: 201, body: { client: created, clientSecret: 'cxa_s_supersecretvalue' } },
      }),
    );
    renderWithProviders(<App />, { route: '/admin/api' });
    await screen.findByText('No API clients yet');
    fireEvent.click(screen.getAllByRole('button', { name: /New API client/ })[0]);

    const dialog = await screen.findByRole('dialog', { name: 'New API client' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create client' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Give the client a name/);
    expect(mock.calls.some((c) => c.method === 'POST')).toBe(false);

    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: '  Agent  ' } });
    fireEvent.click(within(dialog).getByRole('radio', { name: /Read and write/ }));
    fireEvent.change(within(dialog).getByLabelText('Client expiry'), { target: { value: '90' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create client' }));

    const secretDialog = await screen.findByRole('dialog', { name: 'API client created' });
    expect(within(secretDialog).getByTestId('credential-client-secret')).toHaveTextContent('cxa_s_supersecretvalue');
    expect(within(secretDialog).getByTestId('credential-client-id')).toHaveTextContent('cxa_c_aaaaaaaaaaaaaaaaaaaa');
    expect(within(secretDialog).getAllByText(/cxa_s_supersecretvalue/).length).toBeGreaterThan(1);
    expect(mock.calls.find((c) => c.method === 'POST')!.body).toEqual({
      name: 'Agent',
      description: '',
      scopes: ['docs:read', 'docs:write'],
      expiresInDays: 90,
    });

    const done = within(secretDialog).getByRole('button', { name: 'Done' });
    expect(done).toBeDisabled();
    fireEvent.click(within(secretDialog).getByRole('checkbox'));
    expect(done).toBeEnabled();
    fireEvent.click(done);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.textContent).not.toContain('cxa_s_supersecretvalue');
    expect(screen.getByTestId('api-client-Agent')).toBeInTheDocument();
    expect(screen.queryByText('No API clients yet')).toBeNull();
  });

  it('shows server validation errors inside the dialog and keeps it open', async () => {
    installFetch(
      routes(makeUser('admin'), [], {
        'POST /api/api-clients': apiError(409, 'conflict', 'You have reached the limit of 50 API clients'),
      }),
    );
    renderWithProviders(<App />, { route: '/admin/api' });
    await screen.findByText('No API clients yet');
    fireEvent.click(screen.getAllByRole('button', { name: /New API client/ })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'New API client' });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'X' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create client' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/limit of 50/);
    expect(within(dialog).getByRole('button', { name: 'Create client' })).toBeEnabled();
  });

  it('edits a client, keeping the current expiry unless it is changed', async () => {
    const mock = installFetch(
      routes(makeUser('admin'), [client()], {
        'PATCH /api/api-clients/k1': { body: { client: client({ name: 'Support agent', scopes: ['docs:read', 'docs:write', 'docs:delete'] }) } },
      }),
    );
    renderWithProviders(<App />, { route: '/admin/api' });
    await screen.findByTestId('api-client-Support bot');
    fireEvent.click(row('Support bot').getByRole('button', { name: /Edit/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Edit API client' });
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Support bot');
    expect(within(dialog).getByRole('radio', { name: /Read only/ })).toBeChecked();
    expect(within(dialog).getByLabelText('Client expiry')).toHaveValue('keep');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Support agent' } });
    fireEvent.click(within(dialog).getByRole('radio', { name: /Full access/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(screen.getByTestId('api-client-Support agent')).toBeInTheDocument());
    expect(mock.calls.find((c) => c.method === 'PATCH')!.body).toEqual({
      name: 'Support agent',
      description: 'Answers tickets',
      scopes: ['docs:read', 'docs:write', 'docs:delete'],
    });
    expect(row('Support agent').getByText('Delete', { selector: '.app-badge' })).toBeInTheDocument();
  });

  it('disables and re-enables a client', async () => {
    let disabled = false;
    const mock = installFetch(
      routes(makeUser('admin'), [client({ activeTokens: 1 })], {
        'PATCH /api/api-clients/k1': (req) => {
          disabled = (req.body as { disabled: boolean }).disabled;
          return { body: { client: client({ disabled, activeTokens: 0 }) } };
        },
      }),
    );
    renderWithProviders(<App />, { route: '/admin/api' });
    await screen.findByTestId('api-client-Support bot');
    fireEvent.click(row('Support bot').getByRole('button', { name: /Disable/ }));
    await waitFor(() => expect(row('Support bot').getByText('Disabled')).toBeInTheDocument());
    expect(mock.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ disabled: true });
    fireEvent.click(row('Support bot').getByRole('button', { name: /Enable/ }));
    await waitFor(() => expect(row('Support bot').getByText('Active')).toBeInTheDocument());
  });

  it('rotates a secret after confirmation and shows the new one once', async () => {
    const mock = installFetch(
      routes(makeUser('admin'), [client()], {
        'POST /api/api-clients/k1/rotate': { body: { client: client({ secretHint: 'zz99' }), clientSecret: 'cxa_s_rotatedsecret' } },
      }),
    );
    renderWithProviders(<App />, { route: '/admin/api' });
    await screen.findByTestId('api-client-Support bot');
    fireEvent.click(row('Support bot').getByRole('button', { name: /Rotate secret/ }));
    expect(await screen.findByText(/stop working immediately/)).toBeInTheDocument();
    expect(mock.calls.some((c) => c.method === 'POST')).toBe(false);
    fireEvent.click(screen.getByTestId('confirm-button'));

    const dialog = await screen.findByRole('dialog', { name: 'New secret created' });
    expect(within(dialog).getByTestId('credential-client-secret')).toHaveTextContent('cxa_s_rotatedsecret');
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.textContent).not.toContain('cxa_s_rotatedsecret');
    expect(row('Support bot').getByText(/ends in …zz99/)).toBeInTheDocument();
  });

  it('revokes tokens and deletes a client after confirmation', async () => {
    const mock = installFetch(
      routes(makeUser('admin'), [client({ activeTokens: 3 }), client({ id: 'k2', name: 'Other', clientId: 'cxa_c_bbbbbbbbbbbbbbbbbbbb' })], {
        'POST /api/api-clients/k1/revoke-tokens': { body: { revoked: 3 } },
        'DELETE /api/api-clients/k2': { status: 204 },
      }),
    );
    renderWithProviders(<App />, { route: '/admin/api' });
    await screen.findByTestId('api-client-Support bot');

    fireEvent.click(row('Support bot').getByRole('button', { name: /Revoke tokens/ }));
    fireEvent.click(await screen.findByTestId('confirm-button'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mock.calls.some((c) => c.method === 'POST' && c.url === '/api/api-clients/k1/revoke-tokens')).toBe(true);
    expect(row('Support bot').queryByText(/active token/)).toBeNull();

    fireEvent.click(row('Other').getByRole('button', { name: /Delete/ }));
    fireEvent.click(await screen.findByTestId('confirm-button'));
    await waitFor(() => expect(screen.queryByTestId('api-client-Other')).toBeNull());
    expect(screen.getByTestId('api-client-Support bot')).toBeInTheDocument();
  });

  it('keeps a confirm dialog open with the error when the action fails', async () => {
    installFetch(
      routes(makeUser('admin'), [client()], {
        'DELETE /api/api-clients/k1': apiError(500, 'internal', 'Something broke'),
      }),
    );
    renderWithProviders(<App />, { route: '/admin/api' });
    await screen.findByTestId('api-client-Support bot');
    fireEvent.click(row('Support bot').getByRole('button', { name: /Delete/ }));
    fireEvent.click(await screen.findByTestId('confirm-button'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/ran into a problem/);
    expect(screen.getByTestId('api-client-Support bot')).toBeInTheDocument();
  });

  it('filters recent activity by client', async () => {
    const mock = installFetch(
      routes(makeUser('admin'), [client()], {
        'GET /api/api-audit': (req) =>
          req.url.includes('clientId=k1')
            ? { body: { entries: [entry({ id: 2, action: 'GET /api/v1/me', channel: 'rest' })] } }
            : { body: { entries: [entry()] } },
      }),
    );
    renderWithProviders(<App />, { route: '/admin/api' });
    await screen.findByText('tool:search_documents');
    fireEvent.change(screen.getByLabelText('Show activity for'), { target: { value: 'k1' } });
    expect(await screen.findByText('GET /api/v1/me')).toBeInTheDocument();
    expect(mock.calls.some((c) => c.url.includes('clientId=k1'))).toBe(true);
    expect(screen.queryByText('tool:search_documents')).toBeNull();
  });

  it('downloads a developer pack with this company\'s address and no secrets', async () => {
    installFetch(routes(makeUser('admin'), [client()]));
    let saved: Blob | null = null;
    const create = vi.fn((b: Blob) => {
      saved = b;
      return 'blob:pack';
    });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    renderWithProviders(<App />, { route: '/admin/api' });
    await screen.findByTestId('api-client-Support bot');
    fireEvent.click(screen.getByRole('button', { name: /Download \(\.md\)/ }));

    expect(create).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalled();
    const text = await (saved as unknown as Blob).text();
    expect(text).toContain('# Cortexa developer pack');
    expect(text).toContain('https://cortexa.example.com/mcp');
    expect(text).toContain('https://cortexa.example.com/api/v1/oauth/token');
    expect(text).toContain('30 minutes without use');
    expect(text).toContain('If-Match');
    expect(text).not.toMatch(/cxa_s_[0-9a-f]{6}/);
    click.mockRestore();
  });

  it('offers copy-paste connection examples using the configured address', async () => {
    installFetch(routes(makeUser('admin'), [client()]));
    renderWithProviders(<App />, { route: '/admin/api' });
    await screen.findByTestId('api-client-Support bot');
    fireEvent.click(screen.getByText('How to connect (REST and AI agents)'));
    expect(screen.getByLabelText('Get an access token').textContent).toContain('https://cortexa.example.com/api/v1/oauth/token');
    expect(screen.getByLabelText('MCP server for AI agents').textContent).toContain('https://cortexa.example.com/mcp');
  });
});
