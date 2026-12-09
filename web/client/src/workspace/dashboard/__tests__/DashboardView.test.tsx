import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardData, DocumentMeta, Folder } from '../../../api/types';
import { makeUser } from '../../../app/test-utils';
import { buildTree } from '../../lib/tree';
import { WorkspaceBus } from '../../state/bus';
import { DialogProvider } from '../../ui/Dialogs';
import { ToastProvider } from '../../ui/Toast';
import { DashboardView } from '../DashboardView';
import { pushRecent } from '../recentStore';

const h = vi.hoisted(() => ({ ws: null as unknown, dash: null as unknown }));

vi.mock('../../state/WorkspaceContext', () => ({ useWorkspace: () => h.ws }));
vi.mock('../useDashboard', () => ({ useDashboard: () => h.dash }));

const folders: Folder[] = [{ id: 'f1', name: 'Product', parentId: null, createdAt: '2026-01-01T00:00:00Z' }];
const docs: DocumentMeta[] = [
  { id: 'd1', name: 'Vision.md', folderId: 'f1', size: 10, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', updatedByName: 'Ann' },
  { id: 'd2', name: 'Notes.md', folderId: null, size: 10, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', updatedByName: 'Bob' },
];

const data = (over: Partial<DashboardData> = {}): DashboardData => ({
  generatedAt: '2026-01-03T00:00:00Z',
  stats: { documents: 2, folders: 1, words: 1234, headings: 4, links: 1, storageBytes: 2048, editedLast7Days: 2, createdLast7Days: 1, contributorsLast30Days: 2 },
  recent: [{ id: 'd1', name: 'Vision.md', path: 'Product/Vision.md', folderId: 'f1', updatedAt: '2026-01-02T00:00:00Z', updatedByName: 'Ann', mine: false, words: 600, size: 10, excerpt: 'Where we are going', headings: ['Vision'] }],
  activity: Array.from({ length: 91 }, (_, i) => ({ date: new Date(Date.UTC(2025, 9, 1 + i)).toISOString().slice(0, 10), count: i % 5 === 0 ? 3 : 0 })),
  feed: [{ id: 'v1', documentId: 'd2', name: 'Notes.md', path: 'Notes.md', authorName: 'Bob', kind: 'auto', createdAt: '2026-01-02T00:00:00Z' }],
  topics: [{ term: 'roadmap', score: 9, documents: 2 }],
  links: [{ from: 'd2', to: 'd1' }],
  insights: { empty: [], stale: [], unlinked: [{ id: 'd2', name: 'Notes.md', path: 'Notes.md' }], emptyCount: 0, staleCount: 0, unlinkedCount: 1 },
  ...over,
});

function setup(role: 'admin' | 'editor' | 'viewer', d: DashboardData | null, extra: Record<string, unknown> = {}) {
  const user = makeUser(role);
  const openDocument = vi.fn();
  const bus = new WorkspaceBus();
  const createDocument = vi.fn(async () => null);
  h.ws = {
    user,
    canEdit: role !== 'viewer',
    openDocument,
    bus,
    tree: { model: buildTree(folders, docs), actions: { createDocument, createFolder: vi.fn(async () => null) } },
    ...extra,
  };
  h.dash = { data: d, loading: false, error: null, reload: vi.fn() };
  const view = render(
    <ToastProvider>
      <DialogProvider>
        <DashboardView />
      </DialogProvider>
    </ToastProvider>,
  );
  return { user, openDocument, bus, createDocument, ...view };
}

describe('DashboardView', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it('shows a loading skeleton before data arrives', () => {
    setup('editor', null);
    expect(screen.getByLabelText('Loading dashboard')).toBeTruthy();
  });

  it('shows the error with a retry', () => {
    setup('editor', null);
    h.dash = { data: null, loading: false, error: 'Boom', reload: vi.fn() };
    cleanup();
    render(
      <ToastProvider>
        <DialogProvider>
          <DashboardView />
        </DialogProvider>
      </ToastProvider>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Boom');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect((h.dash as { reload: () => void }).reload).toHaveBeenCalled();
  });

  it('shows the summary, recent work, map, activity, topics and health', () => {
    setup('editor', data());
    const summary = screen.getByRole('list', { name: 'Summary' });
    expect(within(summary).getByText('1,234')).toBeTruthy();
    expect(within(summary).getByText('Words written')).toBeTruthy();
    expect(screen.getByText('Where we are going')).toBeTruthy();
    expect(screen.getByTestId('mindmap')).toBeTruthy();
    expect(screen.getByRole('img', { name: /changes? on \d+ days? in the last 13 weeks/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'roadmap' })).toBeTruthy();
    expect(screen.getByText('Not linked to anything')).toBeTruthy();
    expect(screen.getByText('Bob', { exact: false })).toBeTruthy();
  });

  it('opens a document from a recent card, the feed and the health list', () => {
    const { openDocument } = setup('editor', data());
    fireEvent.click(screen.getByText('Where we are going'));
    expect(openDocument).toHaveBeenLastCalledWith('d1');
    fireEvent.click(screen.getByRole('button', { name: /Bob edited Notes/ }));
    expect(openDocument).toHaveBeenLastCalledWith('d2');
    fireEvent.click(screen.getByTitle('Notes.md'));
    expect(openDocument).toHaveBeenLastCalledWith('d2');
  });

  it('tells a tabbed layout to move on after opening something', () => {
    setup('editor', data());
    cleanup();
    const onNavigate = vi.fn();
    render(
      <ToastProvider>
        <DialogProvider>
          <DashboardView onNavigate={onNavigate} />
        </DialogProvider>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('Where we are going'));
    expect(onNavigate).toHaveBeenCalledOnce();
  });

  it('emits a search when a topic is clicked', () => {
    const { bus } = setup('editor', data());
    const seen: string[] = [];
    bus.on('search', (q) => seen.push(q));
    fireEvent.click(screen.getByRole('button', { name: 'roadmap' }));
    expect(seen).toEqual(['roadmap']);
  });

  it('offers "continue where you left off" from the last opened document that still exists', () => {
    const user = makeUser('editor');
    pushRecent(user.id, 'gone');
    pushRecent(user.id, 'd2');
    const { openDocument } = setup('editor', data());
    const btn = screen.getByRole('button', { name: /Continue where you left off/ });
    expect(btn.textContent).toContain('Notes');
    fireEvent.click(btn);
    expect(openDocument).toHaveBeenCalledWith('d2');
  });

  it('gives editors create buttons but not viewers', () => {
    setup('editor', data());
    expect(screen.getByRole('button', { name: /New document/ })).toBeTruthy();
    cleanup();
    setup('viewer', data());
    expect(screen.queryByRole('button', { name: /New document/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /New folder/ })).toBeNull();
  });

  it('shows onboarding for an empty workspace, with create actions for editors only', () => {
    const empty = data({ stats: { ...data().stats, documents: 0, folders: 0 } });
    setup('editor', empty);
    expect(screen.getByText('Start your knowledge base')).toBeTruthy();
    expect(screen.queryByTestId('mindmap')).toBeNull();
    cleanup();
    setup('viewer', empty);
    expect(screen.getByText(/Ask an editor/)).toBeTruthy();
  });

  it('reports a healthy workspace', () => {
    setup('editor', data({ insights: { empty: [], stale: [], unlinked: [], emptyCount: 0, staleCount: 0, unlinkedCount: 0 } }));
    expect(screen.getByText(/Everything is written, linked and fresh/)).toBeTruthy();
  });

  it('refreshes on demand', () => {
    setup('editor', data());
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh dashboard' }));
    });
    expect((h.dash as { reload: () => void }).reload).toHaveBeenCalled();
  });

  it('lets everyone browse files: the button and the map centre ask the workspace to show the explorer', () => {
    const { bus } = setup('viewer', data());
    let n = 0;
    bus.on('browse-files', () => n++);
    fireEvent.click(screen.getByTestId('browse-files'));
    fireEvent.click(screen.getByRole('button', { name: /Browse all files in/ }));
    expect(n).toBe(2);
  });

  it('uses a custom browse handler (mobile tabs)', () => {
    setup('editor', data());
    cleanup();
    const onBrowse = vi.fn();
    render(
      <ToastProvider>
        <DialogProvider>
          <DashboardView onBrowse={onBrowse} />
        </DialogProvider>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByTestId('browse-files'));
    expect(onBrowse).toHaveBeenCalledOnce();
  });
});
