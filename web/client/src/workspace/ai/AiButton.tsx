import { useCallback, useEffect } from 'react';
import type { DockController } from '../layout/DockController';
import { useDockSnapshot } from '../layout/DockContext';
import { useWorkspace } from '../state/WorkspaceContext';
import { IconSparkles } from '../ui/icons';

const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);

/** Header button + Ctrl/Cmd+Shift+A: shows, focuses or hides the AI Assistant panel (opens the "AI" tab on narrow screens). */
export function AiButton({ ctl }: { ctl: DockController | null }) {
  const { bus } = useWorkspace();
  useDockSnapshot(ctl);

  const open = ctl ? ctl.isVisible('ai') && ctl.isPanelActive('ai') : false;

  const toggle = useCallback(() => {
    if (!ctl) {
      bus.emit('ai-open');
      bus.emit('ai-focus');
      return;
    }

    if (ctl.isVisible('ai') && ctl.isPanelActive('ai')) {
      ctl.hidePanel('ai');
      return;
    }

    ctl.showPanel('ai');
    bus.emit('ai-focus');
  }, [ctl, bus]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || !e.shiftKey || e.key.toLowerCase() !== 'a') return;
      if (!(isMac ? e.metaKey : e.ctrlKey)) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);

  const shortcut = `${isMac ? '⌘' : 'Ctrl'}+Shift+A`;
  return (
    <button
      type="button"
      className={`ws-menubtn ws-aibtn${open ? ' is-on' : ''}`}
      aria-pressed={open}
      aria-label="AI Assistant"
      aria-keyshortcuts={isMac ? 'Meta+Shift+A' : 'Control+Shift+A'}
      title={`AI Assistant (${shortcut})`}
      onClick={toggle}
      data-testid="ai-button"
    >
      <IconSparkles size={15} /> <span className="ws-menubtn-label">AI</span>
    </button>
  );
}
