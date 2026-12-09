import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../app/auth';
import '../styles/workspace.css';
import '../styles/dashboard.css';
import '../styles/emptyart.css';
import { AiStatusProvider } from './ai/AiStatusContext';
import { DashboardView } from './dashboard/DashboardView';
import { WorkspaceHeader } from './header/WorkspaceHeader';
import { DockHost } from './layout/DockHost';
import type { DockController } from './layout/DockController';
import { useDockSnapshot } from './layout/DockContext';
import { MobileLayout } from './layout/MobileLayout';
import { useMediaQuery } from './layout/useMediaQuery';
import { DialogProvider } from './ui/Dialogs';
import { ToastProvider } from './ui/Toast';
import { WorkspaceProvider, useWorkspace } from './state/WorkspaceContext';

/** With no document open the dashboard covers the dock, which stays mounted (hidden) so it keeps its real size. */
function Main({ narrow, home, userId, focus, onController, ctl }: { narrow: boolean; home: boolean; userId: string; focus: boolean; onController: (c: DockController | null) => void; ctl: DockController | null }) {
  const { documentId } = useWorkspace();
  const revealed = useRef<DockController | null>(null);
  useEffect(() => {
    // a document must never open into a layout that shows no content (editor and preview both hidden)
    if (!ctl || documentId === null || revealed.current === ctl) return;
    revealed.current = ctl;
    if (!ctl.isVisible('editor') && !ctl.isVisible('preview')) ctl.showPanel('editor');
  }, [documentId, ctl]);
  return (
    <main className="ws-main">
      {narrow ? (
        <MobileLayout />
      ) : (
        <>
          <div className={`ws-dock-wrap${home ? ' is-covered' : ''}`}>
            <DockHost key={userId} userId={userId} focus={focus} onController={onController} />
          </div>
          {home && (
            <div className="ws-dashboard-layer">
              <DashboardView />
            </div>
          )}
        </>
      )}
      {focus && !narrow && (
        <button type="button" className="btn ws-exit-focus" onClick={() => ctl?.exitFocus()}>
          Exit focus mode (Esc)
        </button>
      )}
    </main>
  );
}

/** Owns which view is showing (dashboard or workspace) so the header switcher and the main area always agree. */
function Frame({ narrow, userId, focus, ctl, onController }: { narrow: boolean; userId: string; focus: boolean; ctl: DockController | null; onController: (c: DockController | null) => void }) {
  const { documentId, openDocument, bus } = useWorkspace();
  const [browse, setBrowse] = useState(false);
  const home = documentId === null && !browse;
  useEffect(() => {
    const offBrowse = bus.on('browse-files', () => {
      setBrowse(true);
      ctl?.revealPanel('explorer');
    });
    const offHome = bus.on('show-dashboard', () => setBrowse(false));
    return () => {
      offBrowse();
      offHome();
    };
  }, [bus, ctl]);

  // Alt+1 / Alt+2 switch views (never with Ctrl/Meta, so AltGr typing and editor shortcuts are untouched)
  useEffect(() => {
    if (narrow) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
      if (e.code === 'Digit1') {
        e.preventDefault();
        bus.emit('show-dashboard');
        openDocument(null);
      } else if (e.code === 'Digit2') {
        e.preventDefault();
        bus.emit('browse-files');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [narrow, bus, openDocument]);

  return (
    <>
      <WorkspaceHeader ctl={narrow ? null : ctl} view={home ? 'dashboard' : 'explorer'} />
      <Main narrow={narrow} home={home} userId={userId} focus={focus} onController={onController} ctl={ctl} />
    </>
  );
}

function Shell() {
  const { user } = useAuth();
  const narrow = useMediaQuery('(max-width: 899px)');
  const [ctl, setCtl] = useState<DockController | null>(null);
  const onController = useCallback((c: DockController | null) => setCtl(c), []);
  const snap = useDockSnapshot(ctl);
  const focus = snap.ui.preset === 'focus';

  // Esc: leave a maximised panel first, then Focus mode (ignored while a menu/dialog/search panel handled the key)
  useEffect(() => {
    if (!ctl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('.ws-modal-backdrop, .ws-menu')) return;
      if (ctl.exitMaximize()) {
        e.preventDefault();
      } else if (ctl.getSnapshot().ui.preset === 'focus') {
        e.preventDefault();
        ctl.exitFocus();
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ctl]);

  if (!user) return null;

  return (
    <WorkspaceProvider user={user}>
      <AiStatusProvider>
        <div className={`ws-root${focus ? ' is-focus' : ''}`} data-testid="workspace">
          <Frame narrow={narrow} userId={user.id} focus={focus} onController={onController} ctl={ctl} />
        </div>
      </AiStatusProvider>
    </WorkspaceProvider>
  );
}

/** Route target for `/` and `/d/:documentId`. */
export default function WorkspacePage() {
  return (
    <ToastProvider>
      <DialogProvider>
        <Shell />
      </DialogProvider>
    </ToastProvider>
  );
}
