import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorageUsage, StoredFile } from '../../api/types';
import { apiError, installFetch, type MockHandler } from '../../app/test-utils';
import { ToastProvider } from '../../app/ui/Toast';
import { StorageManager } from '../StorageManager';

const MB = 1024 * 1024;
const file = (id: string, over: Partial<StoredFile> = {}): StoredFile => ({
  id,
  name: `${id}.png`,
  mime: 'image/png',
  kind: 'image',
  size: MB,
  url: `/api/attachments/${id}/${id}.png`,
  createdAt: '2026-01-02T10:00:00.000Z',
  createdByName: 'Eddie Editor',
  references: 0,
  ...over,
});
const usage = (over: Partial<StorageUsage> = {}): StorageUsage => ({ usedBytes: 30 * MB, quotaBytes: 100 * MB, quotaCustom: false, fileCount: 2, maxFileBytes: 25 * MB, ...over });

const pic = file('pic', { name: 'diagram.png', size: 2 * MB, references: 3 });
const song = file('song', { name: 'song.mp3', kind: 'audio', mime: 'audio/mpeg', size: 5 * MB, createdByName: null });

function setup(extra: Record<string, MockHandler> = {}) {
  const mock = installFetch({
    'GET /api/admin/attachments': { body: { usage: usage(), total: 2, attachments: [pic, song] } },
    ...extra,
  });
  render(
    <ToastProvider>
      <StorageManager />
    </ToastProvider>,
  );
  return mock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('StorageManager', () => {
  it('shows usage, the limit and each file with its details', async () => {
    setup();
    const row = within(await screen.findByTestId('file-row-pic'));
    expect(screen.getByTestId('storage-meter')).toHaveTextContent('30 MB of 100 MB used');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '30');
    expect(screen.getByText(/2 files/)).toBeInTheDocument();
    expect(row.getByRole('link', { name: 'diagram.png' })).toHaveAttribute('href', '/api/attachments/pic/pic.png');
    expect(row.getByText('Image')).toBeInTheDocument();
    expect(row.getByText('2 MB')).toBeInTheDocument();
    expect(row.getByText('Eddie Editor')).toBeInTheDocument();
    expect(row.getByText('3 documents')).toBeInTheDocument();
    const other = within(screen.getByTestId('file-row-song'));
    expect(other.getByText('Audio')).toBeInTheDocument();
    expect(other.getByText('Unknown')).toBeInTheDocument();
    expect(other.getByText('No documents')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('warns when storage is full or uploads are turned off', async () => {
    setup({ 'GET /api/admin/attachments': { body: { usage: usage({ usedBytes: 100 * MB }), total: 1, attachments: [pic] } } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/Storage is full/);
    expect(screen.getByTestId('storage-meter')).toHaveAttribute('data-tone', 'danger');
  });

  it('explains that uploads are off when the limit is 0', async () => {
    setup({ 'GET /api/admin/attachments': { body: { usage: usage({ usedBytes: 0, quotaBytes: 0, quotaCustom: true, fileCount: 0 }), total: 0, attachments: [] } } });
    expect(await screen.findByText(/uploads are turned off/)).toBeInTheDocument();
    expect(screen.getByText('No files yet')).toBeInTheDocument();
  });

  it('shows an error with retry', async () => {
    let n = 0;
    setup({ 'GET /api/admin/attachments': () => (++n === 1 ? apiError(500, 'internal', 'boom') : { body: { usage: usage(), total: 1, attachments: [pic] } }) });
    expect(await screen.findByRole('alert')).toHaveTextContent(/server ran into a problem/i);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('file-row-pic')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('searches by name and sorts on the server', async () => {
    const mock = setup();
    await screen.findByTestId('file-row-pic');
    fireEvent.change(screen.getByLabelText('Search files'), { target: { value: ' dia gram ' } });
    await waitFor(() => expect(mock.calls.some((c) => c.url.includes('search=dia+gram'))).toBe(true));
    fireEvent.change(screen.getByLabelText('Sort files'), { target: { value: 'size' } });
    await waitFor(() => expect(mock.calls.at(-1)!.url).toContain('sort=size'));
    expect(mock.calls.at(-1)!.url).toContain('limit=50');
    expect(mock.calls.at(-1)!.url).toContain('offset=0');
  });

  it('says when no file matches the search', async () => {
    setup({ 'GET /api/admin/attachments': (req) => ({ body: { usage: usage(), total: req.url.includes('search=') ? 0 : 1, attachments: req.url.includes('search=') ? [] : [pic] } }) });
    await screen.findByTestId('file-row-pic');
    fireEvent.change(screen.getByLabelText('Search files'), { target: { value: 'zzz' } });
    expect(await screen.findByText('No matching files')).toBeInTheDocument();
  });

  it('loads further pages without duplicating rows', async () => {
    const first = Array.from({ length: 50 }, (_, i) => file(`f${i}`));
    const second = [file('f49'), file('f50')];
    const mock = setup({
      'GET /api/admin/attachments': (req) => ({ body: { usage: usage({ fileCount: 52 }), total: 52, attachments: req.url.includes('offset=50') ? second : first } }),
    });
    await screen.findByTestId('file-row-f0');
    fireEvent.click(screen.getByRole('button', { name: /Show more \(2 remaining\)/ }));
    expect(await screen.findByTestId('file-row-f50')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^file-row-/)).toHaveLength(51);
    expect(mock.calls.some((c) => c.url.includes('offset=50'))).toBe(true);
  });

  it('asks before deleting, warns about documents that use the file, and frees the space', async () => {
    const mock = setup({ 'DELETE /api/admin/attachments/pic': { status: 204 } });
    const row = within(await screen.findByTestId('file-row-pic'));
    fireEvent.click(row.getByRole('button', { name: /Delete/ }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('diagram.png');
    expect(dialog).toHaveTextContent('used in 3 documents');
    expect(mock.calls.some((c) => c.method === 'DELETE')).toBe(false);

    fireEvent.click(screen.getByTestId('confirm-button'));
    await waitFor(() => expect(screen.queryByTestId('file-row-pic')).not.toBeInTheDocument());
    expect(mock.calls.find((c) => c.method === 'DELETE')!.headers['X-Requested-With']).toBe('mdhub');
    expect(screen.getByTestId('storage-meter')).toHaveTextContent('28 MB of 100 MB used');
    expect(screen.getByRole('heading', { name: /Files/ })).toHaveTextContent('1');
    expect(screen.getByTestId('file-row-song')).toBeInTheDocument();
  });

  it('can be cancelled without deleting anything', async () => {
    const mock = setup();
    fireEvent.click(within(await screen.findByTestId('file-row-song')).getByRole('button', { name: /Delete/ }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('No document links to it.');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mock.calls.some((c) => c.method === 'DELETE')).toBe(false);
    expect(screen.getByTestId('file-row-song')).toBeInTheDocument();
  });

  it('keeps the file and shows the reason when deleting fails', async () => {
    setup({ 'DELETE /api/admin/attachments/pic': apiError(500, 'internal', 'boom') });
    fireEvent.click(within(await screen.findByTestId('file-row-pic')).getByRole('button', { name: /Delete/ }));
    fireEvent.click(await screen.findByTestId('confirm-button'));
    expect(await within(await screen.findByRole('dialog')).findByRole('alert')).toHaveTextContent(/server ran into a problem/i);
    expect(screen.getByTestId('file-row-pic')).toBeInTheDocument();
    expect(screen.getByTestId('storage-meter')).toHaveTextContent('30 MB of 100 MB used');
  });

  it('treats a file that is already gone as deleted', async () => {
    setup({ 'DELETE /api/admin/attachments/pic': apiError(404, 'not_found', 'Attachment not found') });
    fireEvent.click(within(await screen.findByTestId('file-row-pic')).getByRole('button', { name: /Delete/ }));
    fireEvent.click(await screen.findByTestId('confirm-button'));
    await waitFor(() => expect(screen.queryByTestId('file-row-pic')).not.toBeInTheDocument());
  });
});
