import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { BRAND } from '../brand';
import { useAuth } from '../app/auth';
import { Brand } from '../app/Brand';
import { homeFor } from '../app/nav';
import { useTheme } from '../app/theme';
import { IconMoon, IconSun } from '../app/ui/icons';
import { IconExternal, IconLinkedIn, IconMenu, IconX } from './icons';

const DEFAULT_TITLE = `${BRAND.name} - ${BRAND.tagline.replace(/\.$/, '')}`;

function setMetaDescription(text: string) {
  let el = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!el) {
    el = document.createElement('meta');
    el.name = 'description';
    document.head.appendChild(el);
  }

  el.content = text;
}

interface SiteLayoutProps {
  title?: string;
  description?: string;
  children: ReactNode;
}

/** Shell for every public page: skip link, header with navigation, content and footer. */
export function SiteLayout({ title, description = BRAND.description, children }: SiteLayoutProps) {
  const { user } = useAuth();
  const { theme, toggle } = useTheme();
  const [open, setOpen] = useState(false);
  const { pathname, hash } = useLocation();

  useEffect(() => {
    document.title = title ? `${title} - ${BRAND.name}` : DEFAULT_TITLE;
    setMetaDescription(description);
    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, [title, description]);

  useEffect(() => {
    setOpen(false);
    if (hash) {
      const id = decodeURIComponent(hash.slice(1));
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
    } else {
      window.scrollTo(0, 0);
    }
  }, [pathname, hash]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const navClass = ({ isActive }: { isActive: boolean }) => (isActive ? 'is-active' : undefined);

  return (
    <div className="site">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="site-header">
        <div className="site-header__inner">
          <Link to="/" className="site-header__brand" aria-label={`${BRAND.name} home`}>
            <Brand size={30} />
          </Link>

          <nav id="site-nav" className={`site-nav${open ? ' is-open' : ''}`} aria-label="Main">
            <Link to="/home#how">How it works</Link>
            <Link to="/home#features">Features</Link>
            <NavLink to="/how-to-use" className={navClass}>How to use</NavLink>
            <NavLink to="/developers" className={navClass}>Developers</NavLink>
            <NavLink to="/about" className={navClass}>About</NavLink>
            <div className="site-nav__cta">
              {user ? (
                <Link className="btn btn-primary" to={homeFor(user)}>Open workspace</Link>
              ) : (
                <>
                  <Link className="btn" to="/login">Sign in</Link>
                  <Link className="btn btn-primary" to="/request-access">Request access</Link>
                </>
              )}
            </div>
          </nav>

          <div className="site-header__tools">
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={toggle}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? <IconSun /> : <IconMoon />}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon site-header__menu"
              aria-expanded={open}
              aria-controls="site-nav"
              aria-label={open ? 'Close menu' : 'Open menu'}
              onClick={() => setOpen((o) => !o)}
            >
              {open ? <IconX size={20} /> : <IconMenu size={20} />}
            </button>
          </div>
        </div>
      </header>

      <main id="main" className="site-main" tabIndex={-1}>
        {children}
      </main>

      <footer className="site-footer">
        <div className="site-footer__inner">
          <div className="site-footer__about">
            <Brand size={28} />
            <p>{BRAND.tagline}</p>
            <a className="site-footer__social" href={BRAND.linkedIn} target="_blank" rel="noopener noreferrer">
              <IconLinkedIn size={18} /> Connect on LinkedIn
            </a>
          </div>
          <nav aria-label="Product">
            <h2>Product</h2>
            <Link to="/home#how">How it works</Link>
            <Link to="/home#features">Features</Link>
            <Link to="/how-to-use">How to use</Link>
            <Link to="/developers">Developers (API and MCP)</Link>
          </nav>
          <nav aria-label="Company">
            <h2>Company</h2>
            <Link to="/about">About</Link>
            <Link to="/request-access">Request access</Link>
            <a href={BRAND.ownerSite} target="_blank" rel="noopener noreferrer">
              {BRAND.owner} <IconExternal size={13} />
            </a>
          </nav>
          <nav aria-label="Legal">
            <h2>Legal</h2>
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms of use</Link>
            {!user && <Link to="/login">Sign in</Link>}
          </nav>
        </div>
        <p className="site-footer__legal">
          &copy; {new Date().getFullYear()} {BRAND.owner}. {BRAND.name} is an invitation-only workspace.
        </p>
      </footer>
    </div>
  );
}

/** Heading block used at the top of the text pages. */
export function PageHero({ eyebrow, title, lead }: { eyebrow: string; title: string; lead?: string }) {
  return (
    <section className="site-pagehero">
      <div className="site-container">
        <p className="site-eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        {lead && <p className="site-lead">{lead}</p>}
      </div>
    </section>
  );
}
