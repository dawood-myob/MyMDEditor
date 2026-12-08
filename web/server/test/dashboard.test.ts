import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyzeMarkdown, dayKey, lastDays, makeLinkResolver, resolveRelative, stripCode } from '../src/modules/dashboard/analyze.js';
import { DashboardService } from '../src/modules/dashboard/service.js';
import { makeEnv, makeTenant, superadmin, type Env, type Tenant } from './helpers.js';

describe('analyzeMarkdown', () => {
  it('counts words without code, urls or markup and finds headings and the excerpt', () => {
    const f = analyzeMarkdown('---\ntitle: x\n---\n# Payroll runbook\n\nRun the **weekly** payroll. See https://example.com/long/url now.\n\n```js\nconst ignored = 1;\n```\n\n## Escalation\n- call finance');
    expect(f.headings).toEqual(['Payroll runbook', 'Escalation']);
    expect(f.excerpt).toBe('Run the weekly payroll. See now.');
    expect(f.words).toBe(2 + 6 + 1 + 2);
    expect(f.terms.has('ignored')).toBe(false);
    expect(f.terms.get('payroll')).toBeGreaterThanOrEqual(5);
  });

  it('returns zero words for empty or whitespace-only content', () => {
    for (const md of ['', '   \n\n', '# ', '```\ncode only\n```']) expect(analyzeMarkdown(md).words, JSON.stringify(md)).toBe(0);
  });

  it('collects markdown links (not images) and wiki links, ignoring code', () => {
    const f = analyzeMarkdown('[a](a.md) ![img](x.png) [b](../b.md#h "title") [[Wiki Page|alias]] `[c](c.md)`\n```\n[d](d.md)\n```');
    expect(f.linkTargets).toEqual(['a.md', '../b.md#h']);
    expect(f.wikiNames).toEqual(['Wiki Page']);
  });

  it('truncates long excerpts and survives an unterminated fence', () => {
    expect(analyzeMarkdown('x'.repeat(400)).excerpt.length).toBeLessThanOrEqual(180);
    expect(stripCode('before\n```\nnever closed')).toContain('before');
    expect(analyzeMarkdown('text\n```\nnever closed').words).toBe(1);
  });
});

describe('link resolution', () => {
  it('resolves relative paths and rejects external or escaping targets', () => {
    expect(resolveRelative('a/b/c.md', '../d.md')).toBe('a/d.md');
    expect(resolveRelative('a/c.md', 'x%20y.md#sec')).toBe('a/x y.md');
    expect(resolveRelative('a/c.md', '/top.md')).toBe('top.md');
    for (const h of ['https://x.io', 'mailto:a@b.c', '//cdn/x', '#only-anchor', '../../escape.md', '']) expect(resolveRelative('a/c.md', h), h).toBeNull();
  });

  it('matches by path (with or without .md) and wiki names case-insensitively', () => {
    const r = makeLinkResolver([
      { id: '1', path: 'Ops/Runbook.md', name: 'Runbook.md' },
      { id: '2', path: 'Notes.md', name: 'Notes.md' },
    ]);
    expect(r.path('Ops/Other.md', 'runbook')).toBe('1');
    expect(r.path('Ops/Other.md', '../notes.md')).toBe('2');
    expect(r.path('Ops/Other.md', 'missing.md')).toBeUndefined();
    expect(r.wiki('RUNBOOK')).toBe('1');
    expect(r.wiki('Ops/Runbook')).toBe('1');
    expect(r.wiki('nothing')).toBeUndefined();
  });

  it('builds day keys in the viewer time zone', () => {
    const ms = Date.parse('2026-03-10T23:30:00Z');
    expect(dayKey(ms, 0)).toBe('2026-03-10');
    expect(dayKey(ms, 660)).toBe('2026-03-11');
    expect(dayKey(ms, -600)).toBe('2026-03-10');
    expect(lastDays(3, ms, 0)).toEqual(['2026-03-08', '2026-03-09', '2026-03-10']);
  });
});

let env: Env;
let A: Tenant;
let B: Tenant;

beforeAll(async () => {
  env = await makeEnv();
  const sa = await superadmin(env);
  A = await makeTenant(env, sa, 'brain');
  B = await makeTenant(env, sa, 'other');
});
afterAll(() => env.close());

const mkFolder = async (c: Tenant['editor'], name: string, parentId: string | null = null) =>
  (await c.post('/api/folders', { parentId, name })).json.folder.id as string;
const mkDoc = async (c: Tenant['editor'], name: string, content: string, folderId: string | null = null) =>
  (await c.post('/api/documents', { folderId, name, content })).json.document as { id: string; path: string };

describe('GET /api/dashboard', () => {
  it('requires a signed-in workspace user', async () => {
    const anon = await env.app.inject({ method: 'GET', url: '/api/dashboard' });
    expect(anon.statusCode).toBe(401);
    const sa = await superadmin(env);
    expect((await sa.get('/api/dashboard')).status).toBe(403);
  });

  it('is empty-safe for a company without documents', async () => {
    const r = await B.viewer.get('/api/dashboard');
    expect(r.status).toBe(200);
    expect(r.json.stats).toMatchObject({ documents: 0, folders: 0, words: 0, links: 0, storageBytes: 0 });
    expect(r.json.recent).toEqual([]);
    expect(r.json.activity).toHaveLength(91);
    expect(r.json.topics).toEqual([]);
  });

  it('summarises documents, links, topics and insights', async () => {
    const ops = await mkFolder(A.editor, 'Ops');
    const hr = await mkFolder(A.editor, 'HR', ops);
    const runbook = await mkDoc(A.editor, 'Runbook', '# Payroll runbook\n\nPayroll payroll payroll process. See [escalation](HR/Escalation.md) and [[Glossary]].', ops);
    const esc = await mkDoc(A.editor, 'Escalation', '# Escalation\n\nPayroll escalation contacts for finance finance.', hr);
    const glossary = await mkDoc(A.editor, 'Glossary', '# Glossary\n\nPayroll terms.');
    const lonely = await mkDoc(A.editor, 'Lonely', 'Nothing links here at all.');
    const blank = await mkDoc(A.editor, 'Blank', '');
    expect(runbook.path).toBe('Ops/Runbook.md');

    const r = await A.viewer.get('/api/dashboard?tz=660');
    expect(r.status, r.text).toBe(200);
    const d = r.json;
    expect(d.stats.documents).toBe(5);
    expect(d.stats.folders).toBe(2);
    expect(d.stats.words).toBeGreaterThan(20);
    expect(d.stats.createdLast7Days).toBe(5);
    expect(d.stats.editedLast7Days).toBe(5);
    expect(d.stats.contributorsLast30Days).toBeGreaterThanOrEqual(1);
    expect(d.links).toEqual(expect.arrayContaining([{ from: runbook.id, to: esc.id }, { from: runbook.id, to: glossary.id }]));
    expect(d.stats.links).toBe(2);
    expect(d.topics.map((t: { term: string }) => t.term)).toContain('payroll');
    expect(d.insights.emptyCount).toBe(1);
    expect(d.insights.empty[0].id).toBe(blank.id);
    expect(d.insights.unlinked.map((x: { id: string }) => x.id)).toContain(lonely.id);
    expect(d.insights.unlinked.map((x: { id: string }) => x.id)).not.toContain(runbook.id);
    expect(d.insights.staleCount).toBe(0);

    expect(d.recent).toHaveLength(5);
    const rb = d.recent.find((x: { id: string }) => x.id === runbook.id);
    expect(rb).toMatchObject({ path: 'Ops/Runbook.md', headings: ['Payroll runbook'], mine: false });
    expect(rb.excerpt).toContain('Payroll payroll payroll process');
    const sorted = [...d.recent].map((x: { updatedAt: string }) => x.updatedAt);
    expect(sorted).toEqual([...sorted].sort().reverse());
    expect(d.activity.reduce((n: number, x: { count: number }) => n + x.count, 0)).toBeGreaterThanOrEqual(5);
  });

  it("marks only the caller's own edits as mine and never leaks another company", async () => {
    const own = await A.admin.get('/api/dashboard');
    expect(own.json.recent.every((x: { mine: boolean }) => x.mine === false)).toBe(true);
    const mineDoc = await mkDoc(A.admin, 'Admin note', 'written by the admin');
    const again = await A.admin.get('/api/dashboard');
    expect(again.json.recent.find((x: { id: string }) => x.id === mineDoc.id).mine).toBe(true);
    expect((await A.editor.get('/api/dashboard')).json.recent.find((x: { id: string }) => x.id === mineDoc.id).mine).toBe(false);

    await mkDoc(B.editor, 'Secret plan', 'only company other should see this');
    const a = JSON.stringify((await A.viewer.get('/api/dashboard')).json);
    expect(a).not.toContain('Secret plan');
    expect(JSON.stringify((await B.viewer.get('/api/dashboard')).json)).not.toContain('Admin note');
  });

  it('flags documents untouched for 90+ days as stale', async () => {
    const svc = new DashboardService(env.ctx);
    const old = await mkDoc(A.editor, 'Ancient', 'old but valuable knowledge');
    env.ctx.db.run('UPDATE documents SET updated_at = ? WHERE id = ?', new Date(Date.now() - 120 * 86_400_000).toISOString(), old.id);
    const data = svc.build(A.id, { id: 'x', name: 'x' });
    expect(data.insights.staleCount).toBe(1);
    expect(data.insights.stale[0]).toMatchObject({ id: old.id, name: 'Ancient.md' });
    expect(data.recent[data.recent.length - 1].id).toBe(old.id);
  });

  it('rejects an invalid time zone offset', async () => {
    expect((await A.viewer.get('/api/dashboard?tz=abc')).status).toBe(400);
    expect((await A.viewer.get('/api/dashboard?tz=99999')).status).toBe(400);
  });
});
