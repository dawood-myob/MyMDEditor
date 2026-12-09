import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { m, spring } from '../../motion';
import EditorPanel from '../editor/EditorPanel';
import ExplorerPanel from '../explorer/ExplorerPanel';
import OutlinePanel from '../outline/OutlinePanel';
import PreviewPanel from '../preview/PreviewPanel';
import LazyAiPanel from '../ai/LazyAiPanel';
import { useAiStatus } from '../ai/AiStatusContext';
import { useWorkspace } from '../state/WorkspaceContext';
import { IconEdit, IconEye, IconFolder, IconHome, IconList, IconSparkles } from '../ui/icons';
import { PanelBoundary } from '../ui/PanelBoundary';
import { DashboardView } from '../dashboard/DashboardView';

type MobileTab = 'home' | 'explorer' | 'editor' | 'preview' | 'outline' | 'ai';

interface TabDef { id: MobileTab; label: string; icon: ReactNode; node: ReactNode }

const TABS: TabDef[] = [
  { id: 'explorer', label: 'Files', icon: <IconFolder size={18} />, node: <ExplorerPanel /> },
  { id: 'editor', label: 'Editor', icon: <IconEdit size={18} />, node: <EditorPanel /> },
  { id: 'preview', label: 'Preview', icon: <IconEye size={18} />, node: <PreviewPanel /> },
  { id: 'outline', label: 'Outline', icon: <IconList size={18} />, node: <OutlinePanel /> },
];

const AI_TAB: TabDef = { id: 'ai', label: 'AI', icon: <IconSparkles size={18} />, node: <LazyAiPanel /> };

/** Narrow screens: one panel at a time with a bottom tab bar (no docking). All panels stay mounted so state survives tab switches. */
export function MobileLayout() {
  const { documentId, bus } = useWorkspace();
  const { status } = useAiStatus();
  const [tab, setTab] = useState<MobileTab>(documentId ? 'editor' : 'home');
  const [aiMounted, setAiMounted] = useState(false);
  const last = useRef(documentId);
  const showAi = !!status && (status.available || status.canConfigure);
  const tabs = useMemo(() => {
    const home: TabDef = { id: 'home', label: 'Home', icon: <IconHome size={18} />, node: <DashboardView onNavigate={() => setTab('editor')} onBrowse={() => setTab('explorer')} /> };
    return [home, ...(showAi ? [...TABS, AI_TAB] : TABS)];
  }, [showAi]);

  useEffect(() => {
    if (documentId && documentId !== last.current) setTab('editor');
    if (!documentId && last.current) setTab('home');
    last.current = documentId;
  }, [documentId]);

  // outline clicks jump to the editor
  useEffect(() => bus.on('reveal', ({ from }) => from === 'outline' && setTab('editor')), [bus]);
  useEffect(() => bus.on('ai-open', () => setTab('ai')), [bus]);
  useEffect(() => {
    if (tab === 'ai') setAiMounted(true);
  }, [tab]);

  // the AI tab disappears when the status says it is not usable; never leave the user on a hidden tab
  const active: MobileTab = tab === 'ai' && !showAi ? 'editor' : tab;

  return (
    <div className="ws-mobile" data-testid="mobile-layout">
      <div className="ws-mobile-body">
        {tabs.map((t) =>
          t.id === 'ai' && !aiMounted ? null : (
            <section key={t.id} id={`ws-mobile-${t.id}`} role="tabpanel" aria-label={t.label === 'AI' ? 'AI Assistant' : t.label} hidden={active !== t.id} className="ws-mobile-panel">
              <PanelBoundary name={t.label === 'AI' ? 'AI Assistant' : t.label}>{t.id === 'home' && active !== 'home' ? null : t.node}</PanelBoundary>
            </section>
          ),
        )}
      </div>
      <div className={`ws-mobile-tabs${showAi ? ' has-ai' : ''}`} role="tablist" aria-label="Workspace sections">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={active === t.id}
            aria-controls={`ws-mobile-${t.id}`}
            className={`ws-mobile-tab${active === t.id ? ' is-active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {active === t.id && <m.span layoutId="ws-mobile-pill" className="ws-mobile-pill" transition={spring} />}
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
