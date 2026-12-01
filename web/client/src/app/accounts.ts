import { api } from '../api/client';
import type { Role, User } from '../api/types';

export interface LinkedAccount {
  userId: string;
  companyId: string;
  companySlug: string;
  companyName: string;
  username: string;
  displayName: string;
  role: Role;
  current: boolean;
  /** false when the account is disabled or still needs a first password change */
  available: boolean;
}

export interface LinkInput {
  company: string;
  username: string;
  password: string;
}

export const accountsApi = {
  list: () => api.get<{ accounts: LinkedAccount[] }>('/api/auth/accounts').then((r) => r.accounts),
  link: (input: LinkInput) => api.post<{ accounts: LinkedAccount[] }>('/api/auth/accounts/link', input).then((r) => r.accounts),
  switchTo: (userId: string) => api.post<{ user: User }>('/api/auth/accounts/switch', { userId }).then((r) => r.user),
  unlink: (userId: string) => api.del(`/api/auth/accounts/${encodeURIComponent(userId)}`),
};

export interface PlatformAccount {
  userId: string;
  companyId: string;
  companySlug: string;
  companyName: string;
  username: string;
  displayName: string;
  role: Role;
  disabled: boolean;
  linkGroup: string | null;
}

/** Platform administrator only: link accounts of one person across companies without their passwords. */
export const platformAccountsApi = {
  list: () => api.get<{ users: PlatformAccount[] }>('/api/platform/accounts').then((r) => r.users),
  link: (userIds: string[]) => api.post<{ ok: true }>('/api/platform/accounts/link', { userIds }),
  unlink: (userId: string) => api.del(`/api/platform/accounts/${encodeURIComponent(userId)}`),
};

export interface RememberedCompany {
  slug: string;
  name: string;
}

export const REMEMBERED_COMPANIES_KEY = 'mdhub.companies';
const MAX_REMEMBERED = 8;

export function readRememberedCompanies(): RememberedCompany[] {
  try {
    const raw = JSON.parse(localStorage.getItem(REMEMBERED_COMPANIES_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) {
      return [];
    }

    return raw
      .filter((c): c is RememberedCompany => !!c && typeof (c as RememberedCompany).slug === 'string' && typeof (c as RememberedCompany).name === 'string')
      .slice(0, MAX_REMEMBERED);
  } catch {
    return [];
  }
}

/** Most recently used first. Only company slugs and names are stored, never credentials. */
export function rememberCompanies(companies: RememberedCompany[]): void {
  const incoming = companies.filter((c) => c.slug);
  if (incoming.length === 0) {
    return;
  }

  const seen = new Set(incoming.map((c) => c.slug));
  const merged = [...incoming, ...readRememberedCompanies().filter((c) => !seen.has(c.slug))].slice(0, MAX_REMEMBERED);
  try {
    localStorage.setItem(REMEMBERED_COMPANIES_KEY, JSON.stringify(merged));
  } catch {
    // storage unavailable: not remembering companies is harmless
  }
}

export const rememberAccounts = (accounts: LinkedAccount[]): void =>
  rememberCompanies(accounts.map((a) => ({ slug: a.companySlug, name: a.companyName })));
