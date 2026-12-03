import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api/client';
import { readRememberedCompanies, rememberCompanies } from '../app/accounts';
import { useAuth } from '../app/auth';
import { Brand } from '../app/Brand';
import { BRAND } from '../brand';
import { describeError } from '../app/errors';
import { PasswordField } from '../app/PasswordField';
import { useTheme } from '../app/theme';
import { IconAlert, IconMoon, IconSun } from '../app/ui/icons';
import { Spinner } from '../app/ui/Spinner';

export const LAST_COMPANY_KEY = 'mdhub.lastCompany';

function readLastCompany(): string {
  try {
    return localStorage.getItem(LAST_COMPANY_KEY) ?? '';
  } catch {
    return '';
  }
}

export function describeLoginError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'invalid_credentials') {
      return 'Incorrect company, username or password. Please check them and try again.';
    }

    if (e.code === 'account_locked') {
      const d = e.details as { retryAfterSeconds?: number; retryAfter?: number } | undefined;
      const seconds = d?.retryAfterSeconds ?? d?.retryAfter;
      const wait = typeof seconds === 'number' && seconds > 0 ? `about ${Math.max(1, Math.ceil(seconds / 60))} minute(s)` : 'about 15 minutes';
      return `This account is temporarily locked after too many failed sign-in attempts. Try again in ${wait}, or ask an administrator to reset your password.`;
    }

    if (e.code === 'rate_limited') {
      return 'Too many sign-in attempts from your network. Please wait a minute and try again.';
    }
  }

  return describeError(e, 'Could not sign in. Please try again.');
}

const PLATFORM = '__platform';
const OTHER = '__other';

export default function LoginPage() {
  const { login } = useAuth();
  const { theme, toggle } = useTheme();
  const [remembered] = useState(readRememberedCompanies);
  const [company, setCompany] = useState(() => {
    const last = readLastCompany();
    return remembered.length === 0 || remembered.some((c) => c.slug === last) ? last : '';
  });
  // With remembered companies the field is a dropdown; "Another company" switches back to free text
  const [typing, setTyping] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rememberedCompany] = useState(company);
  const showDropdown = remembered.length > 0 && !typing;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) {
      return;
    }

    if (!username.trim() || !password) {
      setError('Enter your username and password.');
      return;
    }

    setBusy(true);
    setError(null);
    const slug = company.trim().toLowerCase();
    try {
      const user = await login(slug, username.trim(), password);
      try {
        localStorage.setItem(LAST_COMPANY_KEY, slug);
      } catch {
        // storage unavailable: not remembering the company is harmless
      }

      if (user.companySlug) {
        rememberCompanies([{ slug: user.companySlug, name: user.companyName ?? user.companySlug }]);
      }
    } catch (err) {
      setError(describeLoginError(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="app-center app-login">
      <button
        type="button"
        className="btn btn-ghost btn-icon app-login__theme"
        onClick={toggle}
        aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      >
        {theme === 'dark' ? <IconSun /> : <IconMoon />}
      </button>
      <section className="app-auth-card card" aria-labelledby="login-title">
        <div className="app-auth-card__head">
          <Brand size={40} />
          <h1 id="login-title" className="app-auth-card__title">
            Sign in
          </h1>
          <p className="muted">{BRAND.tagline}</p>
        </div>

        <form onSubmit={(e) => void onSubmit(e)} noValidate>
          <div className="field">
            <label htmlFor="login-company">Company</label>
            {showDropdown ? (
              <select
                id="login-company"
                className="input"
                name="company"
                value={company === '' ? PLATFORM : company}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === OTHER) {
                    setTyping(true);
                    setCompany('');
                  } else {
                    setCompany(v === PLATFORM ? '' : v);
                  }
                }}
                aria-describedby="login-company-hint"
              >
                {remembered.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name === c.slug ? c.name : `${c.name} (${c.slug})`}
                  </option>
                ))}
                <option value={PLATFORM}>Platform administrator (no company)</option>
                <option value={OTHER}>Another company…</option>
              </select>
            ) : (
              <input
                id="login-company"
                className="input"
                name="company"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                autoComplete="organization"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus={!rememberedCompany}
                aria-describedby="login-company-hint"
              />
            )}
            <span id="login-company-hint" className="app-hint muted">
              {showDropdown ? 'Companies you have used on this device' : 'Leave empty if you are the platform administrator'}
              {typing && remembered.length > 0 && (
                <>
                  {' · '}
                  <button type="button" className="app-linkbtn" onClick={() => setTyping(false)}>
                    Choose from list
                  </button>
                </>
              )}
            </span>
          </div>

          <div className="field">
            <label htmlFor="login-username">Username</label>
            <input
              id="login-username"
              className="input"
              name="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus={!!rememberedCompany}
              required
            />
          </div>

          <PasswordField
            label="Password"
            name="password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            required
          />

          <div className="app-form-error" aria-live="assertive" aria-atomic="true">
            {error && (
              <p className="app-alert app-alert--danger" role="alert">
                <IconAlert size={16} />
                <span>{error}</span>
              </p>
            )}
          </div>

          <button type="submit" className="btn btn-primary app-btn-block" disabled={busy}>
            {busy && <Spinner size={14} />}
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <p className="app-login__links">
          <Link to="/request-access">Need an account? Request access</Link>
        </p>
      </section>
      <nav className="app-login__foot" aria-label="More">
        <Link to="/">Home</Link>
        <Link to="/how-to-use">How to use</Link>
        <Link to="/privacy">Privacy</Link>
      </nav>
    </main>
  );
}

