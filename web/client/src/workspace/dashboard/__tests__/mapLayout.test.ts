import { describe, expect, it } from 'vitest';
import type { DocumentMeta, Folder } from '../../../api/types';
import { buildTree } from '../../lib/tree';
import { autoExpand, layoutMindMap, neighbourhood, ROOT_ID, totalNodes } from '../mapLayout';

const folder = (id: string, name: string, parentId: string | null = null): Folder => ({ id, name, parentId, createdAt: '2026-01-01T00:00:00Z' });
const doc = (id: string, name: string, folderId: string | null = null): DocumentMeta => ({
  id,
  name,
  folderId,
  size: 100,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
  updatedByName: 'Ann',
});

const model = () =>
  buildTree(
    [folder('f1', 'Product'), folder('f2', 'Specs', 'f1'), folder('f3', 'Ops')],
    [doc('d1', 'Vision.md', 'f1'), doc('d2', 'API.md', 'f2'), doc('d3', 'Runbook.md', 'f3'), doc('d4', 'Readme.md')],
  );

describe('mind map layout', () => {
  it('counts every node of the tree', () => {
    expect(totalNodes(model())).toBe(7);
  });

  it('draws only the first level when nothing is expanded', () => {
    const l = layoutMindMap(model(), new Set(), [], 'Acme');
    expect(l.nodes.map((n) => n.id).sort()).toEqual([ROOT_ID, 'd4', 'f1', 'f3'].sort());
    expect(l.nodes.find((n) => n.id === 'f1')?.collapsed).toBe(true);
    expect(l.nodes.find((n) => n.id === 'f1')?.docCount).toBe(2);
  });

  it('places the root at the centre and children on rings further out', () => {
    const l = layoutMindMap(model(), new Set(['f1', 'f2', 'f3']), [], 'Acme');
    const root = l.nodes.find((n) => n.id === ROOT_ID)!;
    expect([root.x, root.y]).toEqual([0, 0]);
    const dist = (id: string) => {
      const n = l.nodes.find((x) => x.id === id)!;
      return Math.hypot(n.x, n.y);
    };
    expect(dist('f1')).toBeLessThan(dist('f2'));
    expect(dist('f2')).toBeLessThan(dist('d2'));
    expect(l.edges).toHaveLength(l.nodes.length - 1);
    expect(l.levels).toBe(3);
    expect(l.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true);
  });

  it('keeps nodes from stacking on top of each other', () => {
    const l = layoutMindMap(model(), new Set(['f1', 'f2', 'f3']), [], 'Acme');
    for (const a of l.nodes) for (const b of l.nodes) if (a.id < b.id) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(10);
  });

  it('maps links into collapsed folders onto the nearest drawn ancestor and removes duplicates', () => {
    const links = [
      { from: 'd4', to: 'd1' },
      { from: 'd4', to: 'd2' },
      { from: 'd3', to: 'd3' },
    ];
    const l = layoutMindMap(model(), new Set(), links, 'Acme');
    expect(l.links).toEqual([{ from: 'd4', to: 'f1' }]);
  });

  it('draws links between visible documents as they are', () => {
    const l = layoutMindMap(model(), new Set(['f1', 'f2', 'f3']), [{ from: 'd4', to: 'd2' }], 'Acme');
    expect(l.links).toEqual([{ from: 'd4', to: 'd2' }]);
  });

  it('copes with an empty workspace', () => {
    const l = layoutMindMap(buildTree([], []), new Set(), [], 'Acme');
    expect(l.nodes).toHaveLength(1);
    expect(l.edges).toHaveLength(0);
  });

  it('expands folders level by level within the node budget', () => {
    expect([...autoExpand(model(), 100)].sort()).toEqual(['f1', 'f2', 'f3']);
    expect([...autoExpand(model(), 5)]).toEqual([]);
    expect(autoExpand(model(), 6).has('f1')).toBe(true);
  });

  it('finds the neighbourhood of a node: itself, its parent, children and linked documents', () => {
    const l = layoutMindMap(model(), new Set(['f1', 'f2', 'f3']), [{ from: 'd4', to: 'd2' }], 'Acme');
    const n = neighbourhood(l, 'f1');
    expect(n.has('f1') && n.has(ROOT_ID) && n.has('f2') && n.has('d1')).toBe(true);
    expect(n.has('f3')).toBe(false);
    expect(neighbourhood(l, 'd4').has('d2')).toBe(true);
  });
});
