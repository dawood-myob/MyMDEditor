import type { FolderNode, TreeModel, TreeNode } from '../lib/tree';

export type MapKind = 'root' | 'folder' | 'document';

export interface MapNode {
  id: string;
  kind: MapKind;
  label: string;
  depth: number;
  /** radians, 0 = east, clockwise (SVG coordinates) */
  angle: number;
  /** angular room this node owns, used to decide whether its label fits */
  span: number;
  x: number;
  y: number;
  parentId: string | null;
  /** index of the top-level branch it belongs to (colour); -1 for the root */
  branch: number;
  /** folders: how many documents live below it */
  docCount: number;
  /** folders: collapsed (children not drawn) */
  collapsed: boolean;
  /** documents: size in bytes */
  size: number;
  updatedAt: string | null;
}

export interface MapEdge { from: string; to: string }

export interface MapLayout {
  nodes: MapNode[];
  edges: MapEdge[];
  /** cross-links between documents, mapped onto the nodes that are actually drawn */
  links: MapEdge[];
  /** distance from the centre to the outermost node */
  extent: number;
  /** distance between concentric levels */
  gap: number;
  /** deepest level drawn */
  levels: number;
}

export const ROOT_ID = '__root__';
const MIN_ARC = 30;
const MIN_GAP = 120;
const MAX_GAP = 250;

const stripMd = (name: string): string => name.replace(/\.md$/i, '');

function countDocs(node: TreeNode): number {
  return node.kind === 'document' ? 1 : node.children.reduce((n, c) => n + countDocs(c), 0);
}

function countNodes(node: TreeNode): number {
  return node.kind === 'document' ? 1 : 1 + node.children.reduce((n, c) => n + countNodes(c), 0);
}

/** Expands folders breadth-first, level by level, while the drawing stays readable (at most `budget` nodes). */
export function autoExpand(model: TreeModel, budget = 70): Set<string> {
  const open = new Set<string>();
  let visible = model.roots.length;
  let frontier: FolderNode[] = model.roots.filter((n): n is FolderNode => n.kind === 'folder');
  while (frontier.length) {
    const added = frontier.reduce((n, f) => n + f.children.length, 0);
    if (visible + added > budget) break;
    for (const f of frontier) open.add(f.id);
    visible += added;
    frontier = frontier.flatMap((f) => f.children.filter((c): c is FolderNode => c.kind === 'folder'));
  }

  return open;
}

/** Radial tree: the company sits in the middle, folders branch out, documents are the leaves. */
export function layoutMindMap(model: TreeModel, expanded: ReadonlySet<string>, links: ReadonlyArray<{ from: string; to: string }>, rootLabel: string): MapLayout {
  interface Item { node: TreeNode | null; children: Item[]; leaves: number; depth: number; branch: number; parentId: string | null }
  const build = (node: TreeNode, depth: number, branch: number, parentId: string): Item => {
    const kids = node.kind === 'folder' && expanded.has(node.id) ? node.children : [];
    const children = kids.map((c) => build(c, depth + 1, branch, node.id));
    return { node, children, leaves: children.length ? children.reduce((n, c) => n + c.leaves, 0) : 1, depth, branch, parentId };
  };

  const top = model.roots.map((n, i) => build(n, 1, i, ROOT_ID));
  const totalLeaves = Math.max(1, top.reduce((n, c) => n + c.leaves, 0));
  const maxDepth = Math.max(1, ...top.map(function depthOf(i: Item): number { return Math.max(i.depth, ...i.children.map(depthOf)); }));
  const needed = (totalLeaves * MIN_ARC) / (2 * Math.PI);
  const gap = Math.min(MAX_GAP, Math.max(MIN_GAP, needed / maxDepth));

  const nodes: MapNode[] = [
    { id: ROOT_ID, kind: 'root', label: rootLabel, depth: 0, angle: 0, span: Math.PI * 2, x: 0, y: 0, parentId: null, branch: -1, docCount: model.documents.size, collapsed: false, size: 0, updatedAt: null },
  ];
  const edges: MapEdge[] = [];
  const placed = new Map<string, string>();

  const place = (item: Item, start: number, span: number) => {
    const node = item.node!;
    const angle = start + span / 2;
    const r = item.depth * gap;
    const isFolder = node.kind === 'folder';
    nodes.push({
      id: node.id,
      kind: node.kind,
      label: stripMd(node.name),
      depth: item.depth,
      angle,
      span,
      x: Math.cos(angle) * r,
      y: Math.sin(angle) * r,
      parentId: item.parentId,
      branch: item.branch,
      docCount: isFolder ? countDocs(node) : 0,
      collapsed: isFolder && item.children.length === 0 && node.children.length > 0,
      size: node.kind === 'document' ? node.doc.size : 0,
      updatedAt: node.kind === 'document' ? node.doc.updatedAt : null,
    });
    edges.push({ from: item.parentId!, to: node.id });
    placed.set(node.id, node.id);
    let cursor = start;
    for (const c of item.children) {
      const s = (span * c.leaves) / item.leaves;
      place(c, cursor, s);
      cursor += s;
    }
  };

  let cursor = -Math.PI / 2;
  for (const t of top) {
    const s = (Math.PI * 2 * t.leaves) / totalLeaves;
    place(t, cursor, s);
    cursor += s;
  }

  // a document hidden inside a collapsed folder is represented by its nearest drawn ancestor
  const drawn = (id: string): string | null => {
    let cur: string | null = id;
    let guard = 0;
    while (cur && guard++ < 200) {
      if (placed.has(cur)) return cur;
      const n: TreeNode | undefined = model.documents.get(cur) ?? model.folders.get(cur);
      cur = n?.parentId ?? null;
    }

    return null;
  };
  const seen = new Set<string>();
  const out: MapEdge[] = [];
  for (const l of links) {
    const a = drawn(l.from);
    const b = drawn(l.to);
    if (!a || !b || a === b) continue;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ from: a, to: b });
  }

  const extent = nodes.reduce((m, n) => Math.max(m, Math.hypot(n.x, n.y)), 0);
  return { nodes, edges, links: out, extent, gap, levels: nodes.reduce((m, n) => Math.max(m, n.depth), 0) };
}

/** Everything reachable from `id` in one hop (parent, children and linked notes); used to light up a neighbourhood. */
export function neighbourhood(layout: MapLayout, id: string): Set<string> {
  const set = new Set<string>([id]);
  for (const e of layout.edges) {
    if (e.from === id) set.add(e.to);
    if (e.to === id) set.add(e.from);
  }

  for (const l of layout.links) {
    if (l.from === id) set.add(l.to);
    if (l.to === id) set.add(l.from);
  }

  return set;
}

export const totalNodes = (model: TreeModel): number => model.roots.reduce((n, r) => n + countNodes(r), 0);
