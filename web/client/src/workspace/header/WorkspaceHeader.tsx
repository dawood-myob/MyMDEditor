import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BRAND } from '../../brand';
import { BrandMark } from '../../app/Brand';
import { m, spring } from '../../motion';
import { useTheme } from '../../app/theme';
import { UserMenu } from '../../app/UserMenu';
import { AiButton } from '../ai/AiButton';
import type { DockController } from '../layout/DockController';
import { ViewMenu } from '../layout/ViewMenu';
import { SearchBox } from '../search/SearchBox';
import { useWorkspace } from '../state/WorkspaceContext';
import { IconBook, IconFolder, IconHelp, IconHome, IconMoon, IconSun } from '../ui/icons';
import { ShortcutsDialog } from './ShortcutsDialog';
import { ExportMenu, ImportMenu } from './TransferMenus';

export type WorkspaceView = 'dashboard' | 'explorer';

export function Breadcrumb({ view = 'dashboard' }: { view?: WorkspaceView }) {
  const { currentDoc, documentId, tree } = useWorkspace();
  if (!documentId) {
    return (
      <nav className="ws-breadcrumb" aria-label="Current location">
        <span className="muted">{view === 'dashboard' ? 'Overview' : 'All documents'}</span>
      </nav>
    );
  }

  if (!currentDoc) {
    return (
      <nav className="ws-breadcrumb" aria-label="Current document">
        <span className="muted">{tree.status === 'ready' ? 'Document unavailable' : 'Loading…'}</span>
      </nav>
    );
  }

  const segments = currentDoc.path.split('/').filter(Boolean);
  return (
    <nav className="ws-breadcrumb" aria-label="Current document" data-testid="breadcrumb">
      <ol>
        {segments.map((s, i) => (
          <li key={i} aria-current={i === segments.length - 1 ? 'page' : undefined} className={i === segments.length - 1 ? 'is-current' : undefined}>
            {s}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function WorkspaceHeader({ ctl, view }: { ctl: DockController | null; view?: WorkspaceView }) {
  const { user, documentId, openDocument, bus } = useWorkspace();
  const current: WorkspaceView = view ?? (documentId ? 'explorer' : 'dashboard');
  const { theme, toggle } = useTheme();
  const [help, setHelp] = useState(false);
  const company = user.companyName;

  return (
    <header className="ws-header" role="banner">
      <div className="ws-brand" title={BRAND.name}>
        <BrandMark size={22} />
        <span className="ws-brand-name">{BRAND.name}</span>
        {company && <span className="ws-company" data-testid="company-name">{company}</span>}
      </div>
      <nav className="ws-viewnav" aria-label="Workspace views">
        <button
          type="button"
          className={`ws-viewtab${current === 'dashboard' ? ' is-active' : ''}`}
          aria-current={current === 'dashboard' ? 'page' : undefined}
          title="Dashboard: recent work, summary and knowledge map (Alt+1)"
          onClick={() => {
            bus.emit('show-dashboard');
            openDocument(null);
          }}
          data-testid="home-button"
        >
          {current === 'dashboard' && <m.span layoutId="ws-viewpill" className="ws-viewpill" transition={spring} />}
          <span className="ws-viewtab-in">
            <IconHome size={15} /> <span>Dashboard</span>
          </span>
        </button>
        <button
          type="button"
          className={`ws-viewtab${current === 'explorer' ? ' is-active' : ''}`}
          aria-current={current === 'explorer' ? 'page' : undefined}
          title="Explorer: browse folders and documents (Alt+2)"
          onClick={() => bus.emit('browse-files')}
          data-testid="explorer-button"
        >
          {current === 'explorer' && <m.span layoutId="ws-viewpill" className="ws-viewpill" transition={spring} />}
          <span className="ws-viewtab-in">
            <IconFolder size={15} /> <span>Explorer</span>
          </span>
        </button>
      </nav>
      <Breadcrumb view={current} />
      <SearchBox />
      <div className="ws-header-actions">
        <ViewMenu ctl={ctl} />
        <AiButton ctl={ctl} />
        <ImportMenu />
        <ExportMenu />
        <button type="button" className="ws-iconbtn" aria-label="Toggle theme" title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} onClick={toggle} data-testid="theme-toggle">
          {theme === 'dark' ? <IconSun size={16} /> : <IconMoon size={16} />}
        </button>
        <Link className="ws-iconbtn" to="/how-to-use" target="_blank" rel="noopener" aria-label="Open the user guide in a new tab" title="User guide" data-testid="guide-link">
          <IconBook size={16} />
        </Link>
        <button type="button" className="ws-iconbtn" aria-label="Keyboard shortcuts" title="Keyboard shortcuts" onClick={() => setHelp(true)} data-testid="help-button">
          <IconHelp size={16} />
        </button>
        <UserMenu />
      </div>
      {help && <ShortcutsDialog onClose={() => setHelp(false)} />}
    </header>
  );
}
