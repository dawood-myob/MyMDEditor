import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client';
import type { StorageKind, StorageUsage, StoredFile } from '../api/types';
import { storageApi, type StorageQuery } from '../app/endpoints';
import { describeError } from '../app/errors';
import { Badge, type BadgeTone } from '../app/ui/Badge';
import { ConfirmDialog } from '../app/ui/ConfirmDialog';
import { EmptyState } from '../app/ui/EmptyState';
import { IconAlert, IconFiles, IconRefresh, IconSearch, IconTrash } from '../app/ui/icons';
import { SkeletonRows } from '../app/ui/Skeleton';
import { Spinner } from '../app/ui/Spinner';
import { useToast } from '../app/ui/Toast';
import { formatBytes, formatDate } from '../app/utils';
import { StorageMeter } from './StorageMeter';

const PAGE = 50;

const KIND_LABEL: Record<StorageKind, string> = { image: 'Image', audio: 'Audio', video: 'Video', file: 'File' };
const KIND_TONE: Record<StorageKind, BadgeTone> = { image: 'accent', audio: 'success', video: 'success', file: 'neutral' };

interface Listing { usage: StorageUsage; total: number; items: StoredFile[] }

export function StorageManager() {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<StorageQuery['sort']>('date');
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [deleting, setDeleting] = useState<StoredFile | null>(null);
  // only the newest request may update the screen
  const seq = useRef(0);

  useEffect(() => {
    const t = window.setTimeout(() => setQuery(search.trim()), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setError(null);
    try {
      const r = await storageApi.list({ search: query, sort, limit: PAGE, offset: 0 });
      if (id === seq.current) {
        setData({ usage: r.usage, total: r.total, items: r.attachments });
      }
    } catch (e) {
      if (id === seq.current) {
        setError(describeError(e, 'Could not load the files.'));
      }
    }
  }, [query, sort]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = async () => {
    if (!data || loadingMore) {
      return;
    }

    const id = seq.current;
    setLoadingMore(true);
    try {
      const r = await storageApi.list({ search: query, sort, limit: PAGE, offset: data.items.length });
      if (id === seq.current) {
        setData((d) => d && { usage: r.usage, total: r.total, items: [...d.items, ...r.attachments.filter((a) => !d.items.some((x) => x.id === a.id))] });
      }
    } catch (e) {
      toast.error(describeError(e, 'Could not load more files.'));
    } finally {
      setLoadingMore(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) {
      return;
    }

    const gone = deleting;
    try {
      await storageApi.remove(gone.id);
    } catch (e) {
      // already deleted by someone else: just refresh the list below
      if (!(e instanceof ApiError && e.status === 404)) {
        throw e;
      }
    }

    setDeleting(null);
    setData((d) =>
      d && {
        usage: { ...d.usage, usedBytes: Math.max(0, d.usage.usedBytes - gone.size), fileCount: Math.max(0, d.usage.fileCount - 1) },
        total: Math.max(0, d.total - 1),
        items: d.items.filter((x) => x.id !== gone.id),
      },
    );
    toast.success(`${gone.name} was deleted. ${formatBytes(gone.size)} freed.`);
  };

  const full = data ? data.usage.quotaBytes <= 0 || data.usage.usedBytes >= data.usage.quotaBytes : false;

  return (
    <section className="app-storage" aria-labelledby="storage-heading">
      {data && (
        <div className="app-card app-storage__summary">
          <StorageMeter used={data.usage.usedBytes} quota={data.usage.quotaBytes} custom={data.usage.quotaCustom} />
          <p className="muted app-storage__facts">
            {data.usage.fileCount} {data.usage.fileCount === 1 ? 'file' : 'files'} · largest single upload {formatBytes(data.usage.maxFileBytes)}. The storage limit is set by your platform administrator.
          </p>
        </div>
      )}

      {full && (
        <p className="app-alert app-alert--danger" role="alert">
          <IconAlert size={16} />
          <span>Storage is full, so nobody can upload new files. Delete files below to free up space, or ask the platform administrator to raise the limit.</span>
        </p>
      )}

      <div className="app-toolbar">
        <h2 id="storage-heading" className="app-section-title">
          Files {data && <span className="app-count">{data.total}</span>}
        </h2>
        <div className="app-toolbar__actions">
          <div className="app-search">
            <IconSearch size={14} />
            <input className="input" type="search" placeholder="Search by file name…" aria-label="Search files" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select className="input" aria-label="Sort files" value={sort} onChange={(e) => setSort(e.target.value as StorageQuery['sort'])}>
            <option value="date">Newest first</option>
            <option value="size">Largest first</option>
            <option value="name">Name A to Z</option>
          </select>
          <button className="btn btn-icon" onClick={() => void load()} aria-label="Refresh files" title="Refresh">
            <IconRefresh />
          </button>
        </div>
      </div>

      {error && (
        <div className="app-alert app-alert--danger" role="alert">
          <IconAlert size={16} />
          <span>{error}</span>
          <button className="btn" onClick={() => void load()}>
            Retry
          </button>
        </div>
      )}

      {!data && !error && <SkeletonRows rows={4} label="Loading files" />}

      {data && data.items.length === 0 && (
        <EmptyState icon={<IconFiles size={28} />} title={query ? 'No matching files' : 'No files yet'}>
          {query ? `No file name contains “${query}”.` : 'Images, audio, video and documents that people add to documents will appear here.'}
        </EmptyState>
      )}

      {data && data.items.length > 0 && (
        <div className="app-table-wrap">
          <table className="app-table app-table--stack">
            <thead>
              <tr>
                <th scope="col">File</th>
                <th scope="col">Type</th>
                <th scope="col">Size</th>
                <th scope="col">Added by</th>
                <th scope="col">Added</th>
                <th scope="col">Used in</th>
                <th scope="col" className="app-table__actions-col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((f) => (
                <tr key={f.id} data-testid={`file-row-${f.id}`}>
                  <td data-label="File">
                    <a href={f.url} target="_blank" rel="noopener noreferrer" className="app-file-link">
                      {f.name}
                    </a>
                  </td>
                  <td data-label="Type">
                    <Badge tone={KIND_TONE[f.kind]}>{KIND_LABEL[f.kind]}</Badge>
                  </td>
                  <td data-label="Size">{formatBytes(f.size)}</td>
                  <td data-label="Added by" className="muted">{f.createdByName ?? 'Unknown'}</td>
                  <td data-label="Added" className="muted">{formatDate(f.createdAt)}</td>
                  <td data-label="Used in" className={f.references === 0 ? 'muted' : undefined}>
                    {f.references === 0 ? 'No documents' : f.references === 1 ? '1 document' : `${f.references} documents`}
                  </td>
                  <td data-label="Actions" className="app-table__actions">
                    <button className="btn btn-danger" onClick={() => setDeleting(f)}>
                      <IconTrash size={14} /> Delete<span className="sr-only"> {f.name}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.items.length < data.total && (
        <div className="app-storage__more">
          <button className="btn" onClick={() => void loadMore()} disabled={loadingMore}>
            {loadingMore && <Spinner size={14} />} Show more ({data.total - data.items.length} remaining)
          </button>
        </div>
      )}

      <ConfirmDialog
        open={!!deleting}
        title="Delete this file?"
        tone="danger"
        confirmLabel="Delete file"
        onCancel={() => setDeleting(null)}
        onConfirm={confirmDelete}
        message={
          deleting && (
            <>
              <p>
                <strong>{deleting.name}</strong> ({formatBytes(deleting.size)}) will be permanently deleted.
              </p>
              {deleting.references > 0 ? (
                <p>
                  It is used in {deleting.references === 1 ? '1 document' : `${deleting.references} documents`}. Those documents will show a broken image or a dead link until it is replaced.
                </p>
              ) : (
                <p>No document links to it.</p>
              )}
            </>
          )
        }
      />
    </section>
  );
}
