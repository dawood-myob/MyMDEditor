import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BRAND } from '../../brand';
import { BrandMark } from '../../app/Brand';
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

export function Breadcrumb() {
  const { currentDoc, documentId, tree } = useWorkspace();
  if (!documentId) {
    return (
      <nav className="ws-breadcrumb" aria-label="Current document">
        <span className="muted">Dashboard</span>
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

export function WorkspaceHeader({ ctl }: { ctl: DockController | null }) {
  const { user, documentId, openDocument, bus } = useWorkspace();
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
      <button
        type="button"
        className={`ws-iconbtn ws-homebtn${documentId ? '' : ' is-on'}`}
        aria-label="Dashboard"
        aria-current={documentId ? undefined : 'page'}
        title="Dashboard"
        onClick={() => {
          bus.emit('show-dashboard');
          openDocument(null);
        }}
        data-testid="home-button"
      >
        <IconHome size={16} />
      </button>
      {ctl && (
        <button type="button" className="btn ws-menubtn ws-explorerbtn" title="Show the Explorer to browse folders and documents" onClick={() => bus.emit('browse-files')} data-testid="explorer-button">
          <IconFolder size={15} /> <span className="ws-menubtn-label">Explorer</span>
        </button>
      )}
      <Breadcrumb />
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
