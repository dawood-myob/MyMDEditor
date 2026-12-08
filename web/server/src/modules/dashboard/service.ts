import type { AppContext } from '../../context.js';
import type { Actor } from '../../lib/models.js';
import { analyzeMarkdown, dayKey, lastDays, makeLinkResolver, type DocFacts } from './analyze.js';

export interface DashboardDoc {
  id: string;
  name: string;
  path: string;
  folderId: string | null;
  updatedAt: string;
  updatedByName: string | null;
  mine: boolean;
  words: number;
  size: number;
  excerpt: string;
  headings: string[];
}

export interface DashboardData {
  generatedAt: string;
  stats: {
    documents: number;
    folders: number;
    words: number;
    headings: number;
    links: number;
    storageBytes: number;
    editedLast7Days: number;
    createdLast7Days: number;
    contributorsLast30Days: number;
  };
  recent: DashboardDoc[];
  activity: Array<{ date: string; count: number }>;
  feed: Array<{ id: string; documentId: string; name: string; path: string; authorName: string | null; kind: string; createdAt: string }>;
  topics: Array<{ term: string; score: number; documents: number }>;
  links: Array<{ from: string; to: string }>;
  insights: {
    empty: Array<{ id: string; name: string; path: string }>;
    stale: Array<{ id: string; name: string; path: string; updatedAt: string }>;
    unlinked: Array<{ id: string; name: string; path: string }>;
    emptyCount: number;
    staleCount: number;
    unlinkedCount: number;
  };
}

interface Row {
  id: string;
  folder_id: string | null;
  name: string;
  content: string;
  size: number;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
  updated_by_name: string | null;
}

const RECENT_LIMIT = 12;
const FEED_LIMIT = 14;
const TOPIC_LIMIT = 24;
const SAMPLE = 5;
const STALE_DAYS = 90;
const ACTIVITY_DAYS = 91;
const MAX_LINKS = 3000;
const DAY = 86_400_000;

/** Per-document analysis is cached by (id, updated_at, size) so repeated dashboard loads stay cheap. */
const FACTS_CACHE_MAX = 5000;

export class DashboardService {
  private cache = new Map<string, DocFacts>();

  constructor(private ctx: AppContext) {}

  private facts(r: Row): DocFacts {
    const key = `${r.id}:${r.updated_at}:${r.size}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const f = analyzeMarkdown(r.content);
    if (this.cache.size >= FACTS_CACHE_MAX) this.cache.clear();
    this.cache.set(key, f);
    return f;
  }

  /** `tzOffsetMinutes` is how far the viewer's clock is ahead of UTC (so the activity grid uses their calendar days). */
  build(companyId: string, actor: Actor, tzOffsetMinutes = 0, now = Date.now()): DashboardData {
    const { db } = this.ctx;
    const folders = db.all<{ id: string; parent_id: string | null; name: string }>('SELECT id, parent_id, name FROM folders WHERE company_id = ?', companyId);
    const folderById = new Map(folders.map((f) => [f.id, f]));
    const pathOf = (folderId: string | null, name: string): string => {
      const segs = [name];
      let cur = folderId;
      for (let guard = 0; cur && guard < 200; guard++) {
        const f = folderById.get(cur);
        if (!f) break;
        segs.unshift(f.name);
        cur = f.parent_id;
      }

      return segs.join('/');
    };

    const rows = db.all<Row>(
      'SELECT id, folder_id, name, content, size, created_at, updated_at, updated_by, updated_by_name FROM documents WHERE company_id = ?',
      companyId,
    );
    const docs = rows.map((r) => ({ row: r, path: pathOf(r.folder_id, r.name), facts: this.facts(r) }));

    const resolver = makeLinkResolver(docs.map((d) => ({ id: d.row.id, path: d.path, name: d.row.name })));
    const linkSet = new Set<string>();
    const linked = new Set<string>();
    for (const d of docs) {
      const targets = [
        ...d.facts.linkTargets.map((t) => resolver.path(d.path, t)),
        ...d.facts.wikiNames.map((n) => resolver.wiki(n)),
      ];
      for (const to of targets) {
        if (!to || to === d.row.id || linkSet.size >= MAX_LINKS) continue;
        linkSet.add(`${d.row.id}>${to}`);
        linked.add(d.row.id);
        linked.add(to);
      }
    }
    const links = [...linkSet].map((k) => {
      const [from, to] = k.split('>');
      return { from, to };
    });

    const termScore = new Map<string, { score: number; documents: number }>();
    for (const d of docs) {
      for (const [term, n] of d.facts.terms) {
        const t = termScore.get(term) ?? { score: 0, documents: 0 };
        t.score += Math.min(n, 8);
        t.documents += 1;
        termScore.set(term, t);
      }
    }
    // a term has to recur to be a "topic": one mention in one document is noise
    const topics = [...termScore.entries()]
      .filter(([, v]) => v.score >= 3 && (v.documents >= 2 || v.score >= 6))
      .sort((a, b) => b[1].score - a[1].score || a[0].localeCompare(b[0]))
      .slice(0, TOPIC_LIMIT)
      .map(([term, v]) => ({ term, score: v.score, documents: v.documents }));

    const sorted = [...docs].sort((a, b) => (a.row.updated_at < b.row.updated_at ? 1 : a.row.updated_at > b.row.updated_at ? -1 : 0));
    const recent: DashboardDoc[] = sorted.slice(0, RECENT_LIMIT).map((d) => ({
      id: d.row.id,
      name: d.row.name,
      path: d.path,
      folderId: d.row.folder_id,
      updatedAt: d.row.updated_at,
      updatedByName: d.row.updated_by_name,
      mine: d.row.updated_by === actor.id,
      words: d.facts.words,
      size: d.row.size,
      excerpt: d.facts.excerpt,
      headings: d.facts.headings.slice(0, 3),
    }));

    const days = lastDays(ACTIVITY_DAYS, now, tzOffsetMinutes);
    const since = new Date(now - (ACTIVITY_DAYS + 1) * DAY).toISOString();
    const counts = new Map<string, number>(days.map((d) => [d, 0]));
    const bump = (iso: string) => {
      const k = dayKey(Date.parse(iso), tzOffsetMinutes);
      if (counts.has(k)) counts.set(k, counts.get(k)! + 1);
    };
    for (const v of db.all<{ created_at: string }>('SELECT created_at FROM versions WHERE company_id = ? AND created_at >= ?', companyId, since)) bump(v.created_at);
    for (const d of docs) if (d.row.created_at >= since) bump(d.row.created_at);

    const docById = new Map(docs.map((d) => [d.row.id, d]));
    const feed = db
      .all<{ id: string; document_id: string; author_name: string | null; kind: string; created_at: string }>(
        'SELECT id, document_id, author_name, kind, created_at FROM versions WHERE company_id = ? ORDER BY seq DESC LIMIT ?',
        companyId,
        FEED_LIMIT * 3,
      )
      .flatMap((v) => {
        const d = docById.get(v.document_id);
        return d ? [{ id: v.id, documentId: v.document_id, name: d.row.name, path: d.path, authorName: v.author_name, kind: v.kind, createdAt: v.created_at }] : [];
      })
      .slice(0, FEED_LIMIT);

    const week = new Date(now - 7 * DAY).toISOString();
    const month = new Date(now - 30 * DAY).toISOString();
    const contributors = new Set<string>();
    for (const v of db.all<{ author_name: string | null }>('SELECT DISTINCT author_name FROM versions WHERE company_id = ? AND created_at >= ? AND author_name IS NOT NULL', companyId, month)) {
      contributors.add(v.author_name ?? '');
    }
    for (const d of docs) if (d.row.updated_at >= month && d.row.updated_by_name) contributors.add(d.row.updated_by_name);

    const staleBefore = new Date(now - STALE_DAYS * DAY).toISOString();
    const emptyDocs = sorted.filter((d) => d.facts.words === 0);
    const staleDocs = [...sorted].reverse().filter((d) => d.row.updated_at < staleBefore && d.facts.words > 0);
    const unlinkedDocs = sorted.filter((d) => !linked.has(d.row.id) && d.facts.words > 0);
    const brief = (d: (typeof docs)[number]) => ({ id: d.row.id, name: d.row.name, path: d.path });

    return {
      generatedAt: new Date(now).toISOString(),
      stats: {
        documents: docs.length,
        folders: folders.length,
        words: docs.reduce((n, d) => n + d.facts.words, 0),
        headings: docs.reduce((n, d) => n + d.facts.headings.length, 0),
        links: links.length,
        storageBytes: docs.reduce((n, d) => n + d.row.size, 0),
        editedLast7Days: docs.filter((d) => d.row.updated_at >= week).length,
        createdLast7Days: docs.filter((d) => d.row.created_at >= week).length,
        contributorsLast30Days: contributors.size,
      },
      recent,
      activity: days.map((date) => ({ date, count: counts.get(date) ?? 0 })),
      feed,
      topics,
      links,
      insights: {
        empty: emptyDocs.slice(0, SAMPLE).map(brief),
        stale: staleDocs.slice(0, SAMPLE).map((d) => ({ ...brief(d), updatedAt: d.row.updated_at })),
        unlinked: unlinkedDocs.slice(0, SAMPLE).map(brief),
        emptyCount: emptyDocs.length,
        staleCount: staleDocs.length,
        unlinkedCount: unlinkedDocs.length,
      },
    };
  }
}
