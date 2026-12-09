import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { TreeModel } from '../lib/tree';
import { IconMaximize, IconMinimize, IconPlus } from '../ui/icons';
import { autoExpand, layoutMindMap, neighbourhood, ROOT_ID, type MapNode } from './mapLayout';

const W = 1000;
const H = 560;
const MIN_K = 0.12;
const MAX_K = 3;
const GLOW_MS = 7 * 86_400_000;
const EXPAND_ALL_BUDGET = 400;

interface View { x: number; y: number; k: number }

const colour = (branch: number): string => (branch < 0 ? 'var(--accent)' : `hsl(${(250 + branch * 53) % 360} 62% 56%)`);
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const radiusOf = (n: MapNode): number => {
  if (n.kind === 'root') return 26;
  if (n.kind === 'folder') return Math.min(17, 9 + Math.sqrt(n.docCount));
  return Math.min(8, 4.5 + Math.log10(Math.max(10, n.size)) * 0.8);
};

interface Props {
  model: TreeModel;
  links: ReadonlyArray<{ from: string; to: string }>;
  rootLabel: string;
  onOpen: (documentId: string) => void;
  /** when given, the centre node becomes a button that shows the file explorer */
  onBrowse?: () => void;
}

/** Radial knowledge map: the company in the middle, folders as branches, documents as leaves, plus links between notes. */
export function MindMap({ model, links, rootLabel, onOpen, onBrowse }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(() => autoExpand(model));
  const seeded = useRef(model.documents.size > 0 || model.folders.size > 0);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [hot, setHot] = useState<string | null>(null);
  const [showLinks, setShowLinks] = useState(true);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: number; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null>(null);
  const fitted = useRef(false);

  // the tree arrives asynchronously: choose the initial expansion once the first real data shows up
  useEffect(() => {
    if (!seeded.current && (model.documents.size > 0 || model.folders.size > 0)) {
      seeded.current = true;
      setExpanded(autoExpand(model));
    }
  }, [model]);

  const layout = useMemo(() => layoutMindMap(model, expanded, links, rootLabel), [model, expanded, links, rootLabel]);
  const byId = useMemo(() => new Map(layout.nodes.map((n) => [n.id, n])), [layout]);
  const lit = useMemo(() => (hot ? neighbourhood(layout, hot) : null), [layout, hot]);
  const now = useMemo(() => Date.now(), [layout]);

  const fitView = useCallback(() => {
    const k = Math.min(1.1, Math.max(MIN_K, H / (2 * (layout.extent + 90)), 0.2));
    setView({ x: 0, y: 0, k });
  }, [layout.extent]);

  // fit when the drawing is first available, and when the amount of drawing changes a lot
  useEffect(() => {
    if (!fitted.current && layout.nodes.length > 1) {
      fitted.current = true;
      fitView();
    }
  }, [layout, fitView]);

  const zoom = useCallback((factor: number) => setView((v) => ({ ...v, k: Math.min(MAX_K, Math.max(MIN_K, v.k * factor)) })), []);

  // Ctrl/⌘ + wheel (and trackpad pinch) zooms; a plain wheel keeps scrolling the page
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom]);

  const unit = (): number => {
    const r = svgRef.current?.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? Math.min(r.width / W, r.height / H) : 1;
  };

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('[data-node]')) return;
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const s = unit();
    d.moved = true;
    setView((v) => ({ ...v, x: d.vx + (e.clientX - d.sx) / s, y: d.vy + (e.clientY - d.sy) / s }));
  };

  const endDrag = (e: PointerEvent<SVGSVGElement>) => {
    if (drag.current?.id === e.pointerId) {
      drag.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const activate = (n: MapNode) => {
    if (n.kind === 'document') {
      onOpen(n.id);
    } else if (n.kind === 'root') {
      onBrowse?.();
    } else if (n.kind === 'folder') {
      setExpanded((cur) => {
        const next = new Set(cur);
        if (next.has(n.id)) next.delete(n.id);
        else next.add(n.id);
        return next;
      });
    }
  };

  const onNodeKey = (e: KeyboardEvent, n: MapNode) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      activate(n);
    }
  };

  const onMapKey = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const step = 40;
    const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) {
      e.preventDefault();
      setView((v) => ({ ...v, x: v.x + moves[e.key][0], y: v.y + moves[e.key][1] }));
    } else if (e.key === '+' || e.key === '=') {
      zoom(1.2);
    } else if (e.key === '-') {
      zoom(1 / 1.2);
    } else if (e.key === '0') {
      fitView();
    }
  };

  const hotNode = hot ? byId.get(hot) : null;
  const folderCount = model.folders.size;
  const allOpen = folderCount > 0 && layout.nodes.every((n) => n.kind !== 'folder' || !n.collapsed);

  return (
    <div className="dash-map">
      <div className="dash-map-tools" role="toolbar" aria-label="Map controls">
        <button type="button" className="btn btn-icon" aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1.25)}><IconPlus size={14} /></button>
        <button type="button" className="btn btn-icon" aria-label="Zoom out" title="Zoom out" onClick={() => zoom(1 / 1.25)}><IconMinimize size={14} /></button>
        <button type="button" className="btn btn-icon" aria-label="Fit map to view" title="Fit to view" onClick={fitView}><IconMaximize size={14} /></button>
        <span className="dash-map-sep" aria-hidden="true" />
        <button
          type="button"
          className="btn"
          disabled={folderCount === 0}
          onClick={() => setExpanded(allOpen ? new Set() : autoExpand(model, EXPAND_ALL_BUDGET))}
        >
          {allOpen ? 'Collapse folders' : 'Expand folders'}
        </button>
        <label className="dash-map-check">
          <input type="checkbox" checked={showLinks} onChange={(e) => setShowLinks(e.target.checked)} /> Links between notes
        </label>
      </div>
      <svg
        ref={svgRef}
        className="dash-map-svg"
        viewBox={`${-W / 2} ${-H / 2} ${W} ${H}`}
        role="group"
        aria-label={`Knowledge map of ${rootLabel}. Press Enter on a folder to open or close it, or on a document to open it. Arrow keys pan, plus and minus zoom.`}
        tabIndex={0}
        onKeyDown={onMapKey}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        data-testid="mindmap"
      >
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          <g className="dash-map-rings" aria-hidden="true">
            {Array.from({ length: layout.levels }, (_, i) => (
              <circle key={i} r={(i + 1) * layout.gap} />
            ))}
          </g>
          <g className="dash-map-edges" aria-hidden="true">
            {layout.edges.map((e) => {
              const a = byId.get(e.from);
              const b = byId.get(e.to);
              if (!a || !b) return null;
              const dim = lit && !(lit.has(e.from) && lit.has(e.to));
              return (
                <path
                  key={`${e.from}>${e.to}`}
                  d={`M${a.x} ${a.y}Q${(a.x + b.x) / 2 - (b.y - a.y) * 0.08} ${(a.y + b.y) / 2 + (b.x - a.x) * 0.08} ${b.x} ${b.y}`}
                  stroke={colour(b.branch)}
                  className={dim ? 'is-dim' : undefined}
                />
              );
            })}
          </g>
          {showLinks && (
            <g className="dash-map-links" aria-hidden="true">
              {layout.links.map((l) => {
                const a = byId.get(l.from);
                const b = byId.get(l.to);
                if (!a || !b) return null;
                const dim = lit && !(lit.has(l.from) && lit.has(l.to));
                return <path key={`${l.from}~${l.to}`} d={`M${a.x} ${a.y}Q0 0 ${b.x} ${b.y}`} className={dim ? 'is-dim' : lit ? 'is-lit' : undefined} />;
              })}
            </g>
          )}
          <g>
            {layout.nodes.map((n) => {
              const r = radiusOf(n);
              const dim = lit && !lit.has(n.id);
              const recent = n.updatedAt !== null && now - Date.parse(n.updatedAt) < GLOW_MS;
              const right = Math.cos(n.angle) >= 0;
              const deg = (n.angle * 180) / Math.PI;
              const room = n.span * n.depth * layout.gap >= 13;
              const showLabel = n.kind === 'root' || room || hot === n.id || !!lit?.has(n.id);
              const label = n.kind === 'root' ? clip(n.label, 14) : clip(n.label, 26);
              const fill = colour(n.branch);
              const name =
                n.kind === 'document'
                  ? `Open ${n.label}`
                  : n.kind === 'folder'
                    ? `${n.label}, folder with ${n.docCount} ${n.docCount === 1 ? 'document' : 'documents'}, ${n.collapsed ? 'closed' : 'open'}`
                    : onBrowse
                      ? `Browse all files in ${n.label}`
                      : n.label;
              return (
                <g
                  key={n.id}
                  data-node={n.id}
                  className={`dash-node is-${n.kind}${dim ? ' is-dim' : ''}${recent ? ' is-recent' : ''}`}
                  transform={`translate(${n.x} ${n.y})`}
                  role={n.kind === 'root' && !onBrowse ? 'img' : 'button'}
                  aria-label={name}
                  aria-expanded={n.kind === 'folder' ? !n.collapsed : undefined}
                  tabIndex={n.kind === 'root' && !onBrowse ? undefined : 0}
                  onPointerEnter={() => setHot(n.id)}
                  onPointerLeave={() => setHot((h) => (h === n.id ? null : h))}
                  onFocus={() => setHot(n.id)}
                  onBlur={() => setHot((h) => (h === n.id ? null : h))}
                  onClick={() => !drag.current?.moved && activate(n)}
                  onKeyDown={(e) => onNodeKey(e, n)}
                >
                  {recent && <circle className="dash-node-glow" r={r + 5} fill={fill} />}
                  {n.kind === 'document' ? (
                    <circle r={r} className="dash-leaf" stroke={fill} />
                  ) : (
                    <circle r={r} fill={fill} className={n.kind === 'root' ? 'dash-root' : 'dash-folder'} />
                  )}
                  {n.kind === 'folder' && n.collapsed && (
                    <text className="dash-count" textAnchor="middle" dy="0.35em">
                      {n.docCount > 99 ? '99+' : n.docCount}
                    </text>
                  )}
                  {n.kind === 'root' && (
                    <text className="dash-root-text" textAnchor="middle" dy="0.35em">
                      {model.documents.size}
                    </text>
                  )}
                  {showLabel && n.kind === 'root' && (
                    <text className="dash-label is-root" textAnchor="middle" y={r + 16}>{label}</text>
                  )}
                  {showLabel && n.kind !== 'root' && (
                    <text
                      className={`dash-label${n.kind === 'folder' ? ' is-folder' : ''}`}
                      transform={`rotate(${right ? deg : deg + 180})`}
                      x={right ? r + 6 : -(r + 6)}
                      textAnchor={right ? 'start' : 'end'}
                      dy="0.35em"
                    >
                      {label}
                    </text>
                  )}
                  <title>{n.kind === 'folder' ? `${n.label} · ${n.docCount} documents` : n.label}</title>
                </g>
              );
            })}
          </g>
        </g>
      </svg>
      <div className="dash-map-foot">
        <p className="dash-map-caption" aria-live="polite">
          {hotNode && hotNode.id !== ROOT_ID
            ? hotNode.kind === 'folder'
              ? `${hotNode.label} · ${hotNode.docCount} ${hotNode.docCount === 1 ? 'document' : 'documents'} — click to ${hotNode.collapsed ? 'open' : 'close'}`
              : `${hotNode.label} — click to open`
            : 'Hover a note to see how it connects. Drag to pan, Ctrl + scroll to zoom.'}
        </p>
        <ul className="dash-legend" aria-label="Legend">
          <li><i className="dash-key is-folder" /> Folder</li>
          <li><i className="dash-key is-doc" /> Document</li>
          <li><i className="dash-key is-link" /> Link</li>
          <li><i className="dash-key is-glow" /> Edited this week</li>
        </ul>
      </div>
    </div>
  );
}
