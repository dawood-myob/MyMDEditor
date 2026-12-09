import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeUser } from '../../../app/test-utils';
import { WorkspaceBus } from '../../state/bus';
import { WorkspaceHeader } from '../WorkspaceHeader';

const h = vi.hoisted(() => ({ ws: null as unknown }));

vi.mock('../../state/WorkspaceContext', () => ({ useWorkspace: () => h.ws }));
vi.mock('../../../app/theme', () => ({ useTheme: () => ({ theme: 'light', toggle: vi.fn() }) }));
vi.mock('../../../app/UserMenu', () => ({ UserMenu: () => null }));
vi.mock('../../ai/AiButton', () => ({ AiButton: () => null }));
vi.mock('../../layout/ViewMenu', () => ({ ViewMenu: () => null }));
vi.mock('../../search/SearchBox', () => ({ SearchBox: () => null }));
vi.mock('../TransferMenus', () => ({ ExportMenu: () => null, ImportMenu: () => null }));

function setup(documentId: string | null, view?: 'dashboard' | 'explorer') {
  const bus = new WorkspaceBus();
  const openDocument = vi.fn();
  h.ws = { user: makeUser('editor'), documentId, currentDoc: null, tree: { status: 'ready' }, openDocument, bus };
  const events: string[] = [];
  bus.on('browse-files', () => events.push('browse-files'));
  bus.on('show-dashboard', () => events.push('show-dashboard'));
  render(
    <MemoryRouter>
      <WorkspaceHeader ctl={null} view={view} />
    </MemoryRouter>,
  );
  return { openDocument, events };
}

afterEach(cleanup);

describe('Dashboard | Explorer view switcher', () => {
  it('marks the dashboard as current when no document is open', () => {
    setup(null, 'dashboard');
    expect(screen.getByTestId('home-button')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('explorer-button')).not.toHaveAttribute('aria-current');
    expect(screen.getByText('Overview')).toBeInTheDocument();
  });

  it('marks the explorer as current while browsing and names the location', () => {
    setup(null, 'explorer');
    expect(screen.getByTestId('explorer-button')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('home-button')).not.toHaveAttribute('aria-current');
    expect(screen.getByText('All documents')).toBeInTheDocument();
    expect(screen.queryByText('Dashboard', { selector: 'span.muted' })).toBeNull();
  });

  it('treats an open document as the explorer view when no view is given', () => {
    setup('d1');
    expect(screen.getByTestId('explorer-button')).toHaveAttribute('aria-current', 'page');
  });

  it('Dashboard returns to the dashboard and closes the document', () => {
    const { openDocument, events } = setup(null, 'explorer');
    fireEvent.click(screen.getByTestId('home-button'));
    expect(events).toEqual(['show-dashboard']);
    expect(openDocument).toHaveBeenCalledWith(null);
  });

  it('Explorer asks the workspace to show the file tree', () => {
    const { openDocument, events } = setup(null, 'dashboard');
    fireEvent.click(screen.getByTestId('explorer-button'));
    expect(events).toEqual(['browse-files']);
    expect(openDocument).not.toHaveBeenCalled();
  });
});
