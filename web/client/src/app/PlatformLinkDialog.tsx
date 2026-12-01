import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from '../api/types';
import { platformAccountsApi, type PlatformAccount } from './accounts';
import { describeError } from './errors';
import { ROLE_LABEL, ROLE_TONE } from './roles';
import { Badge } from './ui/Badge';
import { IconAlert, IconBuilding } from './ui/icons';
import { Modal } from './ui/Modal';
import { Spinner } from './ui/Spinner';
import { useToast } from './ui/Toast';

interface Props {
  user: User | null;
  onClose: () => void;
}

const label = (a: PlatformAccount) => `${a.companyName} · ${a.displayName || a.username} (@${a.username})`;

/** Platform administrators link one person's accounts across companies, so they can switch without passwords. */
export function PlatformLinkDialog({ user, onClose }: Props) {
  const toast = useToast();
  const [accounts, setAccounts] = useState<PlatformAccount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState('');

  const load = useCallback(async () => {
    setError(null);
    try {
      setAccounts(await platformAccountsApi.list());
    } catch (e) {
      setError(describeError(e, 'Could not load accounts.'));
    }
  }, []);

  useEffect(() => {
    setAccounts(null);
    setTarget('');
    if (user) {
      void load();
    }
  }, [user, load]);

  const { me, group, candidates } = useMemo(() => {
    const self = accounts?.find((a) => a.userId === user?.id) ?? null;
    const members = self?.linkGroup ? (accounts ?? []).filter((a) => a.linkGroup === self.linkGroup) : self ? [self] : [];
    const taken = new Set(members.map((m) => m.companyId));
    const free = (accounts ?? []).filter((a) => !taken.has(a.companyId) && !a.disabled);
    return { me: self, group: members, candidates: free };
  }, [accounts, user]);

  const run = async (action: () => Promise<unknown>, success?: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
      setTarget('');
      if (success) {
        toast.success(success);
      }
    } catch (e) {
      setError(describeError(e, 'That did not work.'));
    } finally {
      setBusy(false);
    }
  };

  if (!user) {
    return null;
  }

  const name = user.displayName || user.username;

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title="Linked companies"
      description={`Link ${name} to the same person's account in another company, so they can switch company without signing in again. No passwords are shared.`}
      dismissable={!busy}
    >
      {!accounts && !error && (
        <p className="muted">
          <Spinner size={14} /> Loading…
        </p>
      )}

      {accounts && me && (
        <>
          <ul className="app-linked-list" aria-label="Linked accounts">
            {group.map((a) => (
              <li key={a.userId} className="app-linked-item">
                <span className="app-linked-item__icon" aria-hidden="true">
                  <IconBuilding size={16} />
                </span>
                <span className="app-linked-item__text">
                  <strong>{a.companyName}</strong>
                  <span className="muted">
                    @{a.username} · {a.companySlug}
                  </span>
                </span>
                <Badge tone={ROLE_TONE[a.role]}>{ROLE_LABEL[a.role]}</Badge>
                {a.userId === user.id ? (
                  <Badge tone="neutral">This user</Badge>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={busy}
                    onClick={() => void run(() => platformAccountsApi.unlink(a.userId), `${a.companyName} was unlinked.`)}
                    aria-label={`Unlink ${a.companyName}`}
                  >
                    Unlink
                  </button>
                )}
              </li>
            ))}
          </ul>

          <div className="app-linked-form">
            <h3 className="app-linked-form__title">Link another account</h3>
            {candidates.length === 0 ? (
              <p className="muted app-hint">There are no other companies with an account that can be linked.</p>
            ) : (
              <div className="field">
                <label htmlFor="platform-link-target">Account in another company</label>
                <select id="platform-link-target" className="input" value={target} onChange={(e) => setTarget(e.target.value)} disabled={busy}>
                  <option value="">Choose an account…</option>
                  {candidates.map((a) => (
                    <option key={a.userId} value={a.userId}>
                      {label(a)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="app-form-error" aria-live="assertive" aria-atomic="true">
              {error && (
                <p className="app-alert app-alert--danger" role="alert">
                  <IconAlert size={16} />
                  <span>{error}</span>
                </p>
              )}
            </div>
            <div className="app-linked-form__actions">
              <button type="button" className="btn" onClick={onClose} disabled={busy}>
                Close
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !target}
                onClick={() => void run(() => platformAccountsApi.link([user.id, target]), 'Accounts linked.')}
              >
                {busy && <Spinner size={14} />} Link accounts
              </button>
            </div>
          </div>
        </>
      )}

      {!accounts && error && (
        <p className="app-alert app-alert--danger" role="alert">
          <IconAlert size={16} />
          <span>{error}</span>
        </p>
      )}
    </Modal>
  );
}
