import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LoginPage from '../../pages/LoginPage';
import { UserMenu } from '../UserMenu';
import { readRememberedCompanies, rememberCompanies, REMEMBERED_COMPANIES_KEY, type LinkedAccount } from '../accounts';
import { apiError, installFetch, makeUser, renderWithProviders, type MockHandler } from '../test-utils';

const acct = (over: Partial<LinkedAccount>): LinkedAccount => ({
  userId: 'u-1',
  companyId: 'c-1',
  companySlug: 'acme',
  companyName: 'Acme Corp',
  username: 'jdoe',
  displayName: 'Jane Doe',
  role: 'admin',
  current: true,
  available: true,
  ...over,
});

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('mdhub.theme', 'light');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('remembered companies', () => {
  it('keeps the most recent first, without duplicates, capped at 8', () => {
    for (let i = 1; i <= 10; i++) {
      rememberCompanies([{ slug: `c${i}`, name: `Company ${i}` }]);
    }

    rememberCompanies([{ slug: 'c5', name: 'Company Five' }]);
    const list = readRememberedCompanies();
    expect(list).toHaveLength(8);
    expect(list[0]).toEqual({ slug: 'c5', name: 'Company Five' });
    expect(list.filter((c) => c.slug === 'c5')).toHaveLength(1);
  });

  it('ignores corrupt storage and stores no credentials', () => {
    localStorage.setItem(REMEMBERED_COMPANIES_KEY, '{nope');
    expect(readRememberedCompanies()).toEqual([]);
    rememberCompanies([{ slug: 'a', name: 'A' }]);
    expect(localStorage.getItem(REMEMBERED_COMPANIES_KEY)).not.toMatch(/password|token/i);
  });
});

describe('UserMenu company switcher', () => {
  const assign = vi.fn();

  function setup(accounts: LinkedAccount[], extra: Record<string, MockHandler> = {}) {
    vi.stubGlobal('location', { ...window.location, assign });
    const mock = installFetch({
      'GET /api/auth/me': { body: { user: makeUser('admin', { username: 'jdoe', displayName: 'Jane Doe' }) } },
      'GET /api/auth/accounts': { body: { accounts } },
      ...extra,
    });
    renderWithProviders(<UserMenu />, { route: '/' });
    return mock;
  }

  const open = async () => fireEvent.click(await screen.findByRole('button', { name: 'Account menu for Jane Doe' }));

  beforeEach(() => assign.mockReset());

  it('offers to link a company but shows no switcher with a single account', async () => {
    setup([acct({})]);
    await open();
    expect(screen.getByRole('menuitem', { name: /Link another company/ })).toBeInTheDocument();
    expect(screen.queryByText('Switch company')).not.toBeInTheDocument();
  });

  it('lists linked companies, marks the current one and remembers them for the login page', async () => {
    setup([acct({}), acct({ userId: 'u-2', companyId: 'c-2', companySlug: 'globex', companyName: 'Globex', current: false })]);
    await open();
    const globex = await screen.findByRole('menuitem', { name: /Globex/ });
    expect(screen.getByRole('menuitem', { name: /Acme Corp/ })).toHaveAttribute('aria-current', 'true');
    expect(globex).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('menuitem', { name: /Manage linked companies/ })).toBeInTheDocument();
    await waitFor(() => expect(readRememberedCompanies().map((c) => c.slug).sort()).toEqual(['acme', 'globex']));
  });

  it('switches without a password and reloads the app', async () => {
    const mock = setup([acct({}), acct({ userId: 'u-2', companyId: 'c-2', companySlug: 'globex', companyName: 'Globex', current: false })], {
      'POST /api/auth/accounts/switch': { body: { user: makeUser('editor') } },
    });
    await open();
    fireEvent.click(await screen.findByRole('menuitem', { name: /Globex/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    const call = mock.calls.find((c) => c.url === '/api/auth/accounts/switch')!;
    expect(call.method).toBe('POST');
  });

  it('disables accounts that are not available', async () => {
    setup([acct({}), acct({ userId: 'u-2', companyId: 'c-2', companySlug: 'globex', companyName: 'Globex', current: false, available: false })]);
    await open();
    expect(await screen.findByRole('menuitem', { name: /Globex/ })).toBeDisabled();
  });

  it('shows a clear error when the credentials for linking are wrong', async () => {
    setup([acct({})], { 'POST /api/auth/accounts/link': apiError(401, 'invalid_credentials', 'Invalid credentials') });
    await open();
    fireEvent.click(screen.getByRole('menuitem', { name: /Link another company/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Company'), { target: { value: 'globex' } });
    fireEvent.change(within(dialog).getByLabelText('Username'), { target: { value: 'jdoe' } });
    fireEvent.change(within(dialog).getByLabelText('Password'), { target: { value: 'wrong-password' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /^Link/ }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Incorrect company, username or password/);
  });

  it('links a company with valid credentials', async () => {
    const linked = [acct({}), acct({ userId: 'u-2', companyId: 'c-2', companySlug: 'globex', companyName: 'Globex', current: false })];
    const mock = setup([acct({})], { 'POST /api/auth/accounts/link': { body: { accounts: linked } } });
    await open();
    fireEvent.click(screen.getByRole('menuitem', { name: /Link another company/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Company'), { target: { value: ' Globex ' } });
    fireEvent.change(within(dialog).getByLabelText('Username'), { target: { value: 'jdoe' } });
    fireEvent.change(within(dialog).getByLabelText('Password'), { target: { value: 'Correct-Pass-1234' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /^Link/ }));
    expect(await within(dialog).findByText('Globex')).toBeInTheDocument();
    const call = mock.calls.find((c) => c.url === '/api/auth/accounts/link')!;
    expect(call.body).toEqual({ company: 'globex', username: 'jdoe', password: 'Correct-Pass-1234' });
  });
});

describe('LoginPage company dropdown', () => {
  const renderLogin = () => {
    installFetch({ 'GET /api/auth/me': apiError(401, 'unauthorized', 'Not signed in') });
    return renderWithProviders(<LoginPage />, { route: '/login' });
  };

  it('keeps the plain text field when no company has been used on this device', async () => {
    renderLogin();
    const field = await screen.findByLabelText('Company');
    expect(field.tagName).toBe('INPUT');
  });

  it('shows remembered companies in a dropdown with platform and "another company" options', async () => {
    rememberCompanies([{ slug: 'globex', name: 'Globex' }, { slug: 'acme', name: 'Acme Corp' }]);
    renderLogin();
    const select = (await screen.findByLabelText('Company')) as HTMLSelectElement;
    expect(select.tagName).toBe('SELECT');
    const labels = Array.from(select.options).map((o) => o.textContent);
    expect(labels).toEqual(expect.arrayContaining(['Acme Corp (acme)', 'Globex (globex)', 'Platform administrator (no company)', 'Another company…']));
  });

  it('switches to a text field for another company and back to the list', async () => {
    rememberCompanies([{ slug: 'acme', name: 'Acme Corp' }]);
    renderLogin();
    fireEvent.change(await screen.findByLabelText('Company'), { target: { value: '__other' } });
    expect((await screen.findByLabelText('Company')).tagName).toBe('INPUT');
    fireEvent.click(screen.getByRole('button', { name: 'Choose from list' }));
    expect((await screen.findByLabelText('Company')).tagName).toBe('SELECT');
  });

  it('signs in as platform administrator with an empty company', async () => {
    rememberCompanies([{ slug: 'acme', name: 'Acme Corp' }]);
    const mock = installFetch({
      'GET /api/auth/me': apiError(401, 'unauthorized', 'Not signed in'),
      'POST /api/auth/login': { body: { user: makeUser('superadmin', { companyId: null, companySlug: null, companyName: null }) } },
    });
    renderWithProviders(<LoginPage />, { route: '/login' });
    fireEvent.change(await screen.findByLabelText('Company'), { target: { value: '__platform' } });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'root' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Root-Pass-12345' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(mock.calls.some((c) => c.url === '/api/auth/login')).toBe(true));
    const call = mock.calls.find((c) => c.url === '/api/auth/login')!;
    expect((call.body as { company?: string }).company ?? '').toBe('');
  });
});
