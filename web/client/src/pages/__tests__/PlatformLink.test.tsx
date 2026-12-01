import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlatformAccount } from '../../app/accounts';
import { installFetch, makeUser, type MockHandler } from '../../app/test-utils';
import { ToastProvider } from '../../app/ui/Toast';
import { UsersManager } from '../UsersManager';

const COMPANY = 'c-1';
const me = makeUser('editor', { id: 'u-1', username: 'dawood', displayName: 'Dawood Ali' });

const pa = (over: Partial<PlatformAccount>): PlatformAccount => ({
  userId: 'u-1',
  companyId: 'c-1',
  companySlug: 'appitome',
  companyName: 'Appitome',
  username: 'dawood',
  displayName: 'Dawood Ali',
  role: 'admin',
  disabled: false,
  linkGroup: null,
  ...over,
});

function setup(users: PlatformAccount[], extra: Record<string, MockHandler> = {}, canLink = true) {
  const mock = installFetch({
    [`GET /api/companies/${COMPANY}/users`]: { body: { users: [me] } },
    'GET /api/platform/accounts': { body: { users } },
    ...extra,
  });
  render(
    <ToastProvider>
      <UsersManager companyId={COMPANY} canManage canLink={canLink} currentUserId="someone-else" />
    </ToastProvider>,
  );
  return mock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('platform administrator account linking', () => {
  it('only offers the action when linking is allowed', async () => {
    setup([pa({})], {}, false);
    await screen.findByTestId('user-row-dawood');
    expect(screen.queryByRole('button', { name: /Linked companies/ })).not.toBeInTheDocument();
  });

  it('links a user to an account in another company', async () => {
    const mock = setup([pa({}), pa({ userId: 'u-2', companyId: 'c-2', companySlug: 'decompany', companyName: 'DeCompany', username: 'dawoodali' })], {
      'POST /api/platform/accounts/link': { body: { ok: true } },
    });
    fireEvent.click(await screen.findByRole('button', { name: /Linked companies/ }));
    const dialog = await screen.findByRole('dialog');
    const select = await within(dialog).findByLabelText('Account in another company');
    const options = Array.from((select as HTMLSelectElement).options).map((o) => o.textContent);
    expect(options.some((o) => o?.includes('DeCompany') && o.includes('@dawoodali'))).toBe(true);
    expect(options.some((o) => o?.startsWith('Appitome'))).toBe(false);

    const link = within(dialog).getByRole('button', { name: /Link accounts/ });
    expect(link).toBeDisabled();
    fireEvent.change(select, { target: { value: 'u-2' } });
    fireEvent.click(link);
    await waitFor(() => expect(mock.calls.some((c) => c.url === '/api/platform/accounts/link')).toBe(true));
    expect(mock.calls.find((c) => c.url === '/api/platform/accounts/link')!.body).toEqual({ userIds: ['u-1', 'u-2'] });
  });

  it('shows linked accounts and unlinks one', async () => {
    const mock = setup(
      [pa({ linkGroup: 'g' }), pa({ userId: 'u-2', companyId: 'c-2', companySlug: 'decompany', companyName: 'DeCompany', username: 'dawoodali', linkGroup: 'g' })],
      { 'DELETE /api/platform/accounts/u-2': { status: 204 } },
    );
    fireEvent.click(await screen.findByRole('button', { name: /Linked companies/ }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('This user')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unlink DeCompany' }));
    await waitFor(() => expect(mock.calls.some((c) => c.method === 'DELETE' && c.url === '/api/platform/accounts/u-2')).toBe(true));
  });
});
