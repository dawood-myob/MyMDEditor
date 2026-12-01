import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as Y from 'yjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceBus } from '../../state/bus';
import { DockContext } from '../../layout/DockContext';
import type { DockController } from '../../layout/DockController';
import OutlinePanel from '../OutlinePanel';

const h = vi.hoisted(() => ({ ws: null as unknown }));
vi.mock('../../state/WorkspaceContext', () => ({ useWorkspace: () => h.ws }));

function setup(dock: Pick<DockController, 'ensureContentVisible'> | null) {
  const ydoc = new Y.Doc();
  ydoc.getText('content').insert(0, '# Title\n\ntext\n\n## Second\n\nmore\n\n### Third\n');
  const bus = new WorkspaceBus();
  const reveals: Array<{ line: number; from: string }> = [];
  bus.on('reveal', (r) => reveals.push(r));
  h.ws = { documentId: 'doc-1', bus, collab: { session: { ytext: ydoc.getText('content') } } };
  render(
    <DockContext.Provider value={dock as DockController | null}>
      <OutlinePanel />
    </DockContext.Provider>,
  );
  return { bus, reveals };
}

describe('OutlinePanel navigation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('lists the headings and reveals the clicked one at its source line', () => {
    const { reveals } = setup(null);
    expect(screen.getAllByRole('treeitem')).toHaveLength(3);

    fireEvent.click(screen.getByRole('button', { name: 'Second' }));

    expect(reveals).toEqual([{ line: 4, from: 'outline' }]);
  });

  it('reveals immediately when the editor or preview is already on screen', () => {
    const ensure = vi.fn(() => false);
    const { reveals } = setup({ ensureContentVisible: ensure });

    fireEvent.click(screen.getByRole('button', { name: 'Third' }));

    expect(ensure).toHaveBeenCalledOnce();
    expect(reveals).toEqual([{ line: 8, from: 'outline' }]);
  });

  it('brings the content into view first and reveals once the panels have mounted', () => {
    const ensure = vi.fn(() => true);
    const { reveals } = setup({ ensureContentVisible: ensure });

    fireEvent.click(screen.getByRole('button', { name: 'Second' }));
    expect(reveals).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(reveals).toEqual([{ line: 4, from: 'outline' }]);
  });

  it('keeps working when clicking the same heading repeatedly', () => {
    const { reveals } = setup(null);
    const link = screen.getByRole('button', { name: 'Title' });

    fireEvent.click(link);
    fireEvent.click(link);

    expect(reveals).toHaveLength(2);
  });
});
