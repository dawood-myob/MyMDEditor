import { memo, useMemo, type ReactNode } from 'react';
import { collapseUnchanged, diffLines, diffTokens, type DiffLine } from '../lib/diff';

interface MarkedLine extends DiffLine { marks?: Array<[number, number]> }
type MarkedRow = MarkedLine | { kind: 'gap'; hidden: number };

const MAX_EMPHASIS_LEN = 400;

const words = (s: string): string[] => s.match(/\s+|[^\s]+/g) ?? [];

function ranges(tokens: string[], hunks: Array<[number, number]>): Array<[number, number]> {
  const offsets: number[] = [0];
  tokens.forEach((t, i) => offsets.push(offsets[i] + t.length));
  return hunks.map(([from, to]) => [offsets[from], offsets[to]] as [number, number]).filter(([a, b]) => b > a);
}

/** Adds word-level highlight ranges to removed/added line pairs that sit next to each other. */
function withEmphasis(lines: DiffLine[]): MarkedLine[] {
  const out: MarkedLine[] = lines.map((l) => ({ ...l }));
  let i = 0;
  while (i < out.length) {
    if (out[i].kind !== 'del') {
      i++;
      continue;
    }

    let delEnd = i;
    while (delEnd < out.length && out[delEnd].kind === 'del') delEnd++;
    let addEnd = delEnd;
    while (addEnd < out.length && out[addEnd].kind === 'add') addEnd++;

    const pairs = Math.min(delEnd - i, addEnd - delEnd);
    for (let k = 0; k < pairs; k++) {
      const del = out[i + k];
      const add = out[delEnd + k];
      if (del.text.length > MAX_EMPHASIS_LEN || add.text.length > MAX_EMPHASIS_LEN) continue;
      const a = words(del.text);
      const b = words(add.text);
      const hunks = diffTokens(a, b);
      // when almost everything differs the emphasis would only add noise
      if (hunks.length === 0 || hunks.length > 6) continue;
      del.marks = ranges(a, hunks.map((h) => [h.aFrom, h.aTo]));
      add.marks = ranges(b, hunks.map((h) => [h.bFrom, h.bTo]));
    }

    i = addEnd;
  }

  return out;
}

function Text({ text, marks }: { text: string; marks?: Array<[number, number]> }) {
  if (!marks || marks.length === 0) {
    return <>{text || ' '}</>;
  }

  const parts: ReactNode[] = [];
  let pos = 0;
  marks.forEach(([from, to], i) => {
    if (from > pos) parts.push(text.slice(pos, from));
    parts.push(
      <mark key={i} className="ai-diff-em">
        {text.slice(from, to)}
      </mark>,
    );
    pos = to;
  });
  if (pos < text.length) parts.push(text.slice(pos));
  return <>{parts}</>;
}

export interface DiffViewProps {
  before: string;
  after: string;
  /** shown to screen readers, e.g. "Changes to the selection" */
  label: string;
}

/** Unified line diff with collapsed unchanged context and word-level emphasis. Reuses the History diff styling. */
export const DiffView = memo(function DiffView({ before, after, label }: DiffViewProps) {
  const rows = useMemo<MarkedRow[]>(() => {
    const lines = withEmphasis(diffLines(before, after));
    // collapseUnchanged only reads `kind`, so the marks travel with the line objects
    return collapseUnchanged(lines, 2) as MarkedRow[];
  }, [before, after]);

  return (
    <div className="ws-diff ai-diff" role="table" aria-label={label} tabIndex={0}>
      {rows.map((r, i) =>
        r.kind === 'gap' ? (
          <div key={i} className="ws-diff-gap" role="row">
            ⋯ {r.hidden} unchanged line{r.hidden === 1 ? '' : 's'}
          </div>
        ) : (
          <div key={i} className={`ws-diff-line is-${r.kind}`} role="row">
            <span className="ws-diff-sign" aria-label={r.kind === 'add' ? 'added' : r.kind === 'del' ? 'removed' : 'unchanged'}>
              {r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ' '}
            </span>
            <span className="ws-diff-text ai-diff-text">
              <Text text={r.text} marks={r.marks} />
            </span>
          </div>
        ),
      )}
    </div>
  );
});
