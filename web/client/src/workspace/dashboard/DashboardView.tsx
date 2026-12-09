import { useMemo, useState, type ReactNode } from 'react';
import type { DashboardData, DashboardDoc } from '../../api/types';
import { CountUp } from '../../motion';
import { formatBytes, plural, relativeTime } from '../lib/format';
import { validateName } from '../lib/names';
import { useWorkspace } from '../state/WorkspaceContext';
import { useDialogs } from '../ui/Dialogs';
import { IconAlert, IconCheck, IconClock, IconFile, IconFilePlus, IconFolder, IconFolderPlus, IconNetwork, IconPulse, IconRefresh, IconTag } from '../ui/icons';
import { useToast } from '../ui/Toast';
import { MindMap } from './MindMap';
import { useRecentOpened } from './recentStore';
import { useDashboard } from './useDashboard';

const stripMd = (name: string): string => name.replace(/\.md$/i, '');
const folderOf = (path: string): string => path.split('/').slice(0, -1).join(' / ');
const compact = (n: number): string => (n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, '')}k` : n.toLocaleString());

function greeting(now: Date): string {
  const h = now.getHours();
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

const KIND_LABEL: Record<string, string> = { auto: 'edited', manual: 'saved a version of', restore: 'restored', import: 'imported' };

function Section({ title, icon, hint, children, className }: { title: string; icon?: ReactNode; hint?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`dash-card${className ? ` ${className}` : ''}`} aria-label={title}>
      <header className="dash-card-head">
        <h2>
          {icon}
          {title}
        </h2>
        {hint && <span className="muted">{hint}</span>}
      </header>
      {children}
    </section>
  );
}

function Stat({ label, value, sub, icon }: { label: string; value: number; sub?: string; icon: ReactNode }) {
  return (
    <li className="dash-stat">
      <span className="dash-stat-icon" aria-hidden="true">{icon}</span>
      <span className="dash-stat-body">
        <span className="dash-stat-value"><CountUp value={value} format={compact} /></span>
        <span className="dash-stat-label">{label}</span>
        {sub && <span className="dash-stat-sub">{sub}</span>}
      </span>
    </li>
  );
}

function DocCard({ doc, onOpen }: { doc: DashboardDoc; onOpen: (id: string) => void }) {
  const folder = folderOf(doc.path);
  return (
    <li>
      <button type="button" className="dash-doc" onClick={() => onOpen(doc.id)}>
        <span className="dash-doc-title"><IconFile size={15} />{stripMd(doc.name)}</span>
        {folder && <span className="dash-doc-path">{folder}</span>}
        <span className="dash-doc-excerpt">{doc.excerpt || 'No content yet'}</span>
        <span className="dash-doc-meta">
          <span>{relativeTime(doc.updatedAt)}</span>
          <span>{doc.mine ? 'You' : doc.updatedByName ?? 'Someone'}</span>
          <span>{plural(doc.words, 'word')}</span>
        </span>
      </button>
    </li>
  );
}

const LEVELS = [0, 1, 2, 4, 7];
const levelOf = (n: number): number => LEVELS.reduce((l, t, i) => (n >= t ? i : l), 0);

/** 13-week contribution-style grid: one square per day, colour by number of saved changes. */
export function ActivityGrid({ days }: { days: DashboardData['activity'] }) {
  const total = days.reduce((n, d) => n + d.count, 0);
  const active = days.filter((d) => d.count > 0).length;
  const lead = days.length ? new Date(`${days[0].date}T00:00:00Z`).getUTCDay() : 0;
  const cells: Array<DashboardData['activity'][number] | null> = [...Array.from({ length: lead }, () => null), ...days];
  const weeks: Array<typeof cells> = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return (
    <div>
      <div className="dash-heat" role="img" aria-label={`${plural(total, 'change')} on ${plural(active, 'day')} in the last ${Math.round(days.length / 7)} weeks`}>
        {weeks.map((w, i) => (
          <div key={i} className="dash-heat-week">
            {w.map((d, j) =>
              d ? <span key={d.date} className={`dash-heat-cell l${levelOf(d.count)}`} title={`${d.date}: ${plural(d.count, 'change')}`} /> : <span key={`p${j}`} className="dash-heat-cell is-pad" />,
            )}
          </div>
        ))}
      </div>
      <p className="dash-heat-foot muted">
        <span>{plural(total, 'change')} on {plural(active, 'active day')}</span>
        <span className="dash-heat-scale" aria-hidden="true">Less {[0, 1, 2, 3, 4].map((l) => <span key={l} className={`dash-heat-cell l${l}`} />)} More</span>
      </p>
    </div>
  );
}

interface Props {
  /** called after something is opened, so a layout with tabs can switch away from the dashboard */
  onNavigate?: () => void;
  /** how to show the file explorer; defaults to revealing the dock */
  onBrowse?: () => void;
}

/** Landing view of the workspace: what changed lately, a summary of the knowledge base and a map of how it hangs together. */
export function DashboardView({ onNavigate, onBrowse }: Props) {
  const { user, tree, canEdit, openDocument, bus } = useWorkspace();
  const dialogs = useDialogs();
  const toast = useToast();
  const { data, loading, error, reload } = useDashboard(true, tree.model);
  const opened = useRecentOpened(user.id);
  const [showAll, setShowAll] = useState(false);
  const name = (user.displayName || user.username).split(' ')[0];
  const company = user.companyName ?? 'Your workspace';

  const open = (id: string) => {
    openDocument(id);
    onNavigate?.();
  };

  const browse = () => (onBrowse ? onBrowse() : bus.emit('browse-files'));

  const lastOpened = useMemo(() => {
    for (const id of opened) {
      const d = tree.model.documents.get(id);
      if (d) return d;
    }

    return null;
  }, [opened, tree.model]);

  const reopen = useMemo(
    () =>
      opened
        .map((id) => tree.model.documents.get(id))
        .filter((d): d is NonNullable<typeof d> => !!d)
        .slice(0, 6),
    [opened, tree.model],
  );

  const createDoc = async () => {
    const value = await dialogs.prompt({
      title: 'New document',
      label: 'Name',
      placeholder: 'e.g. Onboarding guide',
      confirmLabel: 'Create',
      validate: (v) => validateName(v, 'document'),
    });
    if (value === null) return;
    const doc = await tree.actions.createDocument(null, value);
    if (doc) open(doc.id);
  };

  const createFolder = async () => {
    const value = await dialogs.prompt({
      title: 'New folder',
      label: 'Name',
      placeholder: 'e.g. Projects',
      confirmLabel: 'Create',
      validate: (v) => validateName(v, 'folder'),
    });
    if (value === null) return;
    const folder = await tree.actions.createFolder(null, value);
    if (folder) toast.success(`Folder "${folder.name}" created`);
  };

  const isEmpty = !!data && data.stats.documents === 0 && data.stats.folders === 0;

  return (
    <div className="dash" data-testid="dashboard">
      <div className="dash-inner">
        <header className="dash-hero">
          <div>
            <h1>{greeting(new Date())}, {name}</h1>
            <p className="muted">
              {company}
              {data && !isEmpty ? ` · ${plural(data.stats.documents, 'document')} in ${plural(data.stats.folders, 'folder')}` : ''}
            </p>
          </div>
          <div className="dash-actions">
            <button type="button" className="btn" onClick={reload} disabled={loading} aria-label="Refresh dashboard" title="Refresh">
              <IconRefresh size={15} />
            </button>
            <button type="button" className="btn" onClick={browse} data-testid="browse-files"><IconFolder size={15} /> Browse files</button>
            {canEdit && (
              <>
                <button type="button" className="btn" onClick={createFolder}><IconFolderPlus size={15} /> New folder</button>
                <button type="button" className="btn btn-primary" onClick={createDoc}><IconFilePlus size={15} /> New document</button>
              </>
            )}
          </div>
        </header>

        {error && !data && (
          <div className="dash-card dash-error" role="alert">
            <p><IconAlert size={16} /> {error}</p>
            <button type="button" className="btn" onClick={reload}>Try again</button>
          </div>
        )}

        {!data && !error && (
          <div className="dash-skeleton" aria-busy="true" aria-label="Loading dashboard">
            {[0, 1, 2, 3].map((i) => <div key={i} className="dash-skel-block" />)}
          </div>
        )}

        {data && isEmpty && (
          <Section title="Start your knowledge base" icon={<IconNetwork size={16} />}>
            <p>This workspace is empty. Every document you add becomes part of a connected map you will see here.</p>
            <ol className="dash-steps">
              <li><strong>Create a folder</strong> for a team, product or topic.</li>
              <li><strong>Write or import</strong> Markdown documents, or ask the AI assistant to draft one.</li>
              <li><strong>Link notes together</strong> with <code>[text](other.md)</code> or <code>[[Note name]]</code> and watch the map grow.</li>
            </ol>
            {canEdit ? (
              <div className="dash-actions">
                <button type="button" className="btn" onClick={createFolder}><IconFolderPlus size={15} /> New folder</button>
                <button type="button" className="btn btn-primary" onClick={createDoc}><IconFilePlus size={15} /> New document</button>
              </div>
            ) : (
              <p className="muted">Ask an editor in your company to add the first documents.</p>
            )}
          </Section>
        )}

        {data && !isEmpty && (
          <>
            {lastOpened && (
              <button type="button" className="dash-continue" onClick={() => open(lastOpened.id)}>
                <span className="dash-continue-label">Continue where you left off</span>
                <span className="dash-continue-name"><IconFile size={16} />{stripMd(lastOpened.name)}</span>
                <span className="dash-continue-path">{lastOpened.path}</span>
              </button>
            )}

            <ul className="dash-stats" aria-label="Summary">
              <Stat label="Documents" value={data.stats.documents} sub={data.stats.createdLast7Days ? `${data.stats.createdLast7Days} new this week` : undefined} icon={<IconFile size={18} />} />
              <Stat label="Folders" value={data.stats.folders} icon={<IconFolder size={18} />} />
              <Stat label="Words written" value={data.stats.words} sub={formatBytes(data.stats.storageBytes)} icon={<IconPulse size={18} />} />
              <Stat label="Connections" value={data.stats.links} sub="links between notes" icon={<IconNetwork size={18} />} />
              <Stat label="Edited this week" value={data.stats.editedLast7Days} icon={<IconClock size={18} />} />
              <Stat label="Contributors" value={data.stats.contributorsLast30Days} sub="last 30 days" icon={<IconTag size={18} />} />
            </ul>

            <Section title="Recent work" icon={<IconClock size={16} />} hint={data.recent.length ? 'Latest changes first' : undefined}>
              {reopen.length > 0 && (
                <div className="dash-chips" aria-label="Recently opened by you">
                  <span className="muted">Opened lately</span>
                  {reopen.map((d) => (
                    <button key={d.id} type="button" className="dash-chip" onClick={() => open(d.id)} title={d.path}>{stripMd(d.name)}</button>
                  ))}
                </div>
              )}
              <ul className="dash-docs">
                {data.recent.slice(0, showAll ? 12 : 6).map((d) => <DocCard key={d.id} doc={d} onOpen={open} />)}
              </ul>
              {data.recent.length > 6 && (
                <button type="button" className="btn dash-more" onClick={() => setShowAll((v) => !v)}>
                  {showAll ? 'Show fewer' : `Show ${data.recent.length - 6} more`}
                </button>
              )}
            </Section>

            <Section title="Knowledge map" icon={<IconNetwork size={16} />} hint="How your documents are organised" className="dash-wide">
              <MindMap model={tree.model} links={data.links} rootLabel={company} onOpen={open} onBrowse={browse} />
            </Section>

            <div className="dash-cols">
              <Section title="Activity" icon={<IconPulse size={16} />} hint="Last 13 weeks">
                <ActivityGrid days={data.activity} />
              </Section>
              <Section title="Latest changes" icon={<IconRefresh size={16} />}>
                {data.feed.length === 0 ? (
                  <p className="muted">No saved changes yet.</p>
                ) : (
                  <ol className="dash-feed">
                    {data.feed.map((f) => (
                      <li key={f.id}>
                        <button type="button" onClick={() => open(f.documentId)}>
                          <span><strong>{f.authorName ?? 'Someone'}</strong> {KIND_LABEL[f.kind] ?? 'changed'} <em>{stripMd(f.name)}</em></span>
                          <time dateTime={f.createdAt}>{relativeTime(f.createdAt)}</time>
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </Section>
            </div>

            <div className="dash-cols">
              <Section title="What you know about" icon={<IconTag size={16} />} hint="Recurring topics, click to search">
                {data.topics.length === 0 ? (
                  <p className="muted">Topics appear once a few documents share vocabulary.</p>
                ) : (
                  <ul className="dash-topics">
                    {data.topics.map((t, i) => (
                      <li key={t.term}>
                        <button type="button" className={`dash-topic s${i < 4 ? 3 : i < 10 ? 2 : 1}`} onClick={() => bus.emit('search', t.term)} title={`${plural(t.documents, 'document')}`}>
                          {t.term}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              <Section title="Knowledge health" icon={<IconCheck size={16} />} hint="Small fixes keep the brain useful">
                <Health data={data} onOpen={open} />
              </Section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Health({ data, onOpen }: { data: DashboardData; onOpen: (id: string) => void }) {
  const { insights } = data;
  const groups = [
    { key: 'empty', label: 'Empty documents', count: insights.emptyCount, items: insights.empty, tip: 'Write a first line or delete them.' },
    { key: 'unlinked', label: 'Not linked to anything', count: insights.unlinkedCount, items: insights.unlinked, tip: 'Link them from a related note so they can be found.' },
    { key: 'stale', label: 'Not touched for 90+ days', count: insights.staleCount, items: insights.stale, tip: 'Review that they are still correct.' },
  ].filter((g) => g.count > 0);
  if (groups.length === 0) return <p className="dash-ok"><IconCheck size={16} /> Everything is written, linked and fresh.</p>;
  return (
    <div className="dash-health">
      {groups.map((g) => (
        <div key={g.key}>
          <h3>{g.label} <span className="dash-badge">{g.count}</span></h3>
          <p className="muted">{g.tip}</p>
          <ul>
            {g.items.map((d) => (
              <li key={d.id}><button type="button" onClick={() => onOpen(d.id)} title={d.path}>{stripMd(d.name)}</button></li>
            ))}
            {g.count > g.items.length && <li className="muted">and {g.count - g.items.length} more</li>}
          </ul>
        </div>
      ))}
    </div>
  );
}
