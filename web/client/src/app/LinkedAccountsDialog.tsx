import { useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import { accountsApi, rememberAccounts, type LinkedAccount } from './accounts';
import { describeError } from './errors';
import { PasswordField } from './PasswordField';
import { ROLE_LABEL, ROLE_TONE } from './roles';
import { Badge } from './ui/Badge';
import { IconAlert, IconBuilding } from './ui/icons';
import { Modal } from './ui/Modal';
import { Spinner } from './ui/Spinner';
import { useToast } from './ui/Toast';

interface Props {
  open: boolean;
  accounts: LinkedAccount[];
  onClose: () => void;
  onChange: (accounts: LinkedAccount[]) => void;
  onSwitch: (account: LinkedAccount) => void;
}

function describeLinkError(e: unknown): string {
  if (e instanceof ApiError && e.code === 'invalid_credentials') {
    return 'Incorrect company, username or password for that account.';
  }

  return describeError(e, 'Could not link that account.');
}

export function LinkedAccountsDialog({ open, accounts, onClose, onChange, onSwitch }: Props) {
  const toast = useToast();
  const [company, setCompany] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (busy) {
      return;
    }

    setPassword('');
    setError(null);
    onClose();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) {
      return;
    }

    if (!company.trim() || !username.trim() || !password) {
      setError('Enter the company, username and password of the other account.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const next = await accountsApi.link({ company: company.trim().toLowerCase(), username: username.trim(), password });
      rememberAccounts(next);
      onChange(next);
      toast.show({ kind: 'success', message: 'Company linked. You can now switch between them from the account menu.' });
      setCompany('');
      setUsername('');
    } catch (err) {
      setError(describeLinkError(err));
    } finally {
      setPassword('');
      setBusy(false);
    }
  };

  const unlink = async (a: LinkedAccount) => {
    setBusy(true);
    setError(null);
    try {
      await accountsApi.unlink(a.userId);
      onChange(await accountsApi.list());
    } catch (err) {
      setError(describeError(err, 'Could not unlink that account.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Linked companies"
      description="Use one sign-in for several companies. Each company keeps its own role, password and documents."
      dismissable={!busy}
    >
      <ul className="app-linked-list" aria-label="Your companies">
        {accounts.map((a) => (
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
            {a.current ? (
              <Badge tone="neutral">Current</Badge>
            ) : (
              <span className="app-linked-item__actions">
                <button type="button" className="btn btn-sm" disabled={busy || !a.available} onClick={() => onSwitch(a)} title={a.available ? undefined : 'Disabled, or it needs a new password. Sign in to it directly first.'}>
                  Switch
                </button>
                <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => void unlink(a)} aria-label={`Unlink ${a.companyName}`}>
                  Unlink
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>

      <form className="app-linked-form" onSubmit={(e) => void submit(e)} noValidate>
        <h3 className="app-linked-form__title">Link another company</h3>
        <p className="muted app-hint">Enter the sign-in details of your account in the other company. You are only linked if they are correct.</p>
        <div className="field">
          <label htmlFor="link-company">Company</label>
          <input id="link-company" className="input" value={company} onChange={(e) => setCompany(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor="link-username">Username</label>
          <input id="link-username" className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" />
        </div>
        <PasswordField label="Password" name="link-password" value={password} onChange={setPassword} autoComplete="current-password" required />
        <div className="app-form-error" aria-live="assertive" aria-atomic="true">
          {error && (
            <p className="app-alert app-alert--danger" role="alert">
              <IconAlert size={16} />
              <span>{error}</span>
            </p>
          )}
        </div>
        <div className="app-linked-form__actions">
          <button type="button" className="btn" onClick={close} disabled={busy}>
            Close
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy && <Spinner size={14} />}
            Link company
          </button>
        </div>
      </form>
    </Modal>
  );
}
