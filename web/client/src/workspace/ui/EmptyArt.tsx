/** Small animated illustrations for empty panels. Pure SVG + CSS (see styles/emptyart.css); decorative, so hidden from assistive tech. */
export type EmptyArtKind = 'editor' | 'preview' | 'outline';

const LINES: Array<{ y: number; w: number; accent?: boolean }> = [
  { y: 30, w: 34, accent: true },
  { y: 44, w: 44 },
  { y: 56, w: 38 },
  { y: 68, w: 26 },
];

function Page({ children }: { children: React.ReactNode }) {
  return (
    <>
      <rect className="ea-page" x="26" y="10" width="68" height="82" rx="9" />
      {children}
    </>
  );
}

export function EmptyArt({ kind }: { kind: EmptyArtKind }) {
  return (
    <div className={`ea ea-${kind}`} aria-hidden="true">
      <span className="ea-glow" />
      <span className="ea-spark ea-spark-a" />
      <span className="ea-spark ea-spark-b" />
      <span className="ea-spark ea-spark-c" />
      <svg viewBox="0 0 120 100" width="132" height="110" focusable="false">
        {kind === 'editor' && (
          <>
            <Page>
              {LINES.map((l, i) => (
                <rect key={i} className={`ea-line ea-type${l.accent ? ' is-accent' : ''}`} style={{ animationDelay: `${i * 0.7}s` }} x="36" y={l.y} width={l.w} height="6" rx="3" />
              ))}
              <rect className="ea-caret" x="64" y="66" width="2.5" height="10" rx="1" />
            </Page>
            <g className="ea-pen">
              <path d="M88 60 L100 48 L106 54 L94 66 L86 68 Z" className="ea-pen-body" />
              <path d="M100 48 L103 45 Q105 43 107 45 L109 47 Q111 49 109 51 L106 54 Z" className="ea-pen-cap" />
            </g>
          </>
        )}
        {kind === 'preview' && (
          <>
            <defs>
              <clipPath id="ea-eyeclip">
                <circle cx="92" cy="24" r="15" />
              </clipPath>
            </defs>
            <Page>
              <rect className="ea-line is-accent" x="36" y="22" width="30" height="7" rx="3.5" />
              <rect className="ea-line" x="36" y="36" width="46" height="5" rx="2.5" />
              <rect className="ea-line" x="36" y="46" width="40" height="5" rx="2.5" />
              <rect className="ea-img" x="36" y="58" width="48" height="24" rx="5" />
              <path className="ea-img-hill" d="M36 82 L52 68 L62 76 L72 64 L84 78 L84 82 Z" />
              <rect className="ea-scan" x="30" y="14" width="60" height="3" rx="1.5" />
            </Page>
            <g className="ea-eye">
              <circle className="ea-eye-bg" cx="92" cy="24" r="15" />
              <path className="ea-eye-shape" d="M80 24 Q92 12 104 24 Q92 36 80 24 Z" />
              <circle className="ea-pupil" cx="92" cy="24" r="4.2" />
              <g clipPath="url(#ea-eyeclip)">
                <rect className="ea-lid" x="76" y="8" width="32" height="16" />
              </g>
            </g>
          </>
        )}
        {kind === 'outline' && (
          <>
            <Page>
              {[
                { x: 36, w: 38, h: 1 },
                { x: 46, w: 28, h: 2 },
                { x: 46, w: 32, h: 2 },
                { x: 56, w: 20, h: 3 },
              ].map((r, i) => (
                <g key={i} className="ea-row" style={{ animationDelay: `${i * 0.45}s` }}>
                  <circle className={`ea-dot${r.h === 1 ? ' is-accent' : ''}`} cx={r.x - 1} cy={25 + i * 15} r="2.6" />
                  <rect className={`ea-line${r.h === 1 ? ' is-accent' : ''}`} x={r.x + 5} y={22 + i * 15} width={r.w} height="6" rx="3" />
                </g>
              ))}
              <path className="ea-branch" d="M35 28 V40 H42.4 M35 40 V55 H42.4 M45 58 V70 H52.4" />
            </Page>
          </>
        )}
      </svg>
    </div>
  );
}
