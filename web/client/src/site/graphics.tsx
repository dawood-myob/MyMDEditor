import { useId } from 'react';
import { BRAND } from '../brand';
import { IconAi, IconBookOpen, IconDiagram, IconFileText, IconLayers, IconRobot, IconSupport, IconUsersGroup } from './icons';

interface Node { x: number; y: number; file: string; hue: 'a' | 'b' | 'c' }

const NODES: Node[] = [
  { x: 100, y: 92, file: 'Policies', hue: 'a' },
  { x: 300, y: 42, file: 'Architecture', hue: 'b' },
  { x: 500, y: 92, file: 'Runbooks', hue: 'c' },
  { x: 100, y: 368, file: 'Onboarding', hue: 'b' },
  { x: 300, y: 418, file: 'Decisions', hue: 'c' },
  { x: 500, y: 368, file: 'Customer FAQ', hue: 'a' },
];

const CORE = { x: 300, y: 230 };

/** Hero infographic: one memory core connected to the documents that feed it and the people and agents that use it. */
export function HeroGraphic() {
  const gradient = useId();
  return (
    <svg
      className="cx-hero-svg"
      viewBox="0 0 600 460"
      role="img"
      aria-label={`${BRAND.name} connects your organisation's Markdown documents into one memory that people and AI agents share.`}
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--brand-from)' }} />
          <stop offset="1" style={{ stopColor: 'var(--brand-to)' }} />
        </linearGradient>
      </defs>

      <circle className="cx-ring cx-ring--slow" cx={CORE.x} cy={CORE.y} r="112" />
      <circle className="cx-ring" cx={CORE.x} cy={CORE.y} r="78" />

      {NODES.map((n) => (
        <line key={`l-${n.file}`} className="cx-link" x1={CORE.x} y1={CORE.y} x2={n.x} y2={n.y} />
      ))}
      <line className="cx-link cx-link--agent" x1={CORE.x} y1={CORE.y} x2="62" y2="230" />
      <line className="cx-link cx-link--agent" x1={CORE.x} y1={CORE.y} x2="538" y2="230" />

      {NODES.map((n) => (
        <g key={n.file} transform={`translate(${n.x - 64} ${n.y - 24})`}>
          <g className={`cx-node cx-node--${n.hue}`}>
            <rect width="128" height="48" rx="12" className="cx-node__card" />
            <rect x="10" y="12" width="24" height="24" rx="7" className="cx-node__chip" />
            <path d="M18 19h8M18 23h8M18 27h5" className="cx-node__glyph" />
            <text x="42" y="22" className="cx-svg-title">{n.file}</text>
            <text x="42" y="36" className="cx-svg-sub">.md</text>
          </g>
        </g>
      ))}

      <g transform={`translate(${CORE.x} ${CORE.y})`}>
        <circle r="52" fill={`url(#${gradient})`} className="cx-core" />
        <path d="M14 -22A27 27 0 1 0 14 22" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" transform="translate(-2 0)" />
        <circle cx="12" cy="-22" r="6" fill="#fff" />
        <circle cx="12" cy="22" r="6" fill="#fff" />
        <circle cx="-2" cy="0" r="6.5" fill="#fff" />
        <path d="M12 -22 -2 0l14 22" fill="none" stroke="#fff" strokeOpacity="0.55" strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" />
      </g>

      <g className="cx-pill" transform="translate(6 212)">
        <rect width="112" height="36" rx="18" />
        <text x="56" y="23" textAnchor="middle">People</text>
      </g>
      <g className="cx-pill cx-pill--ai" transform="translate(482 212)">
        <rect width="112" height="36" rx="18" />
        <text x="56" y="23" textAnchor="middle">AI agents</text>
      </g>
    </svg>
  );
}

/** A tiny, purely decorative mock of the workspace: explorer, editor with a diagram block, and the live preview. */
export function WorkspaceMock() {
  return (
    <div className="cx-mock" aria-hidden="true">
      <div className="cx-mock__bar">
        <span /><span /><span />
        <b>{BRAND.name}</b>
        <i>Acme / Support / Runbooks / Payment-outage.md</i>
      </div>
      <div className="cx-mock__body">
        <div className="cx-mock__pane cx-mock__explorer">
          <p>EXPLORER</p>
          <ul>
            <li className="is-folder">Support</li>
            <li className="is-sub is-folder">Runbooks</li>
            <li className="is-sub2 is-active">Payment-outage.md</li>
            <li className="is-sub2">Login-issues.md</li>
            <li className="is-folder">Engineering</li>
            <li className="is-folder">Policies</li>
          </ul>
        </div>
        <div className="cx-mock__pane cx-mock__editor">
          <p>EDITOR</p>
          <code><span className="t-h"># Payment outage</span></code>
          <code><span className="t-m">Impact:</span> checkout fails for card payments</code>
          <code><span className="t-h">## Triage</span></code>
          <code>1. Check provider status page</code>
          <code>2. Compare error rate to baseline</code>
          <code><span className="t-k">```mermaid</span></code>
          <code><span className="t-s">flowchart LR</span></code>
          <code><span className="t-s">  A[Alert] --&gt; B{'{'}Provider up?{'}'}</span></code>
          <span className="cx-mock__cursor" />
        </div>
        <div className="cx-mock__pane cx-mock__preview">
          <p>PREVIEW</p>
          <h4>Payment outage</h4>
          <span className="cx-mock__line" /><span className="cx-mock__line cx-mock__line--s" />
          <h5>Triage</h5>
          <span className="cx-mock__line" /><span className="cx-mock__line cx-mock__line--s" />
          <div className="cx-mock__diagram">
            <span className="n">Alert</span><em />
            <span className="n d">Provider up?</span><em />
            <span className="n">Escalate</span>
          </div>
        </div>
        <div className="cx-mock__ai">
          <span className="cx-mock__ai-tag">AI</span>
          <span>Add a rollback section? <u>Review</u></span>
        </div>
      </div>
    </div>
  );
}

const STEPS = [
  { icon: IconFileText, title: 'Capture', text: 'Write facts, decisions, procedures and lessons learned as clean Markdown, or import what you already have.' },
  { icon: IconAi, title: 'Co-create', text: 'Draft and refine with teammates in real time, and with an AI partner that proposes changes you approve.' },
  { icon: IconDiagram, title: 'Connect', text: 'Sketch ideas as diagrams that live inside the document, so the picture and the explanation never drift apart.' },
  { icon: IconBookOpen, title: 'Reuse', text: 'Search, share and export. People and AI agents work from the same trusted, versioned source of truth.' },
] as const;

export function StepsFlow() {
  return (
    <ol className="cx-steps">
      {STEPS.map((s, i) => (
        <li key={s.title} className="cx-step">
          <span className="cx-step__n" aria-hidden="true">{i + 1}</span>
          <span className="cx-step__icon" aria-hidden="true"><s.icon size={22} /></span>
          <h3>{s.title}</h3>
          <p>{s.text}</p>
        </li>
      ))}
    </ol>
  );
}

/** Three-column infographic: what goes in, how it is stored, who benefits. */
export function MemoryModel() {
  return (
    <div className="cx-model" role="group" aria-label="How Cortexa organises knowledge">
      <div className="cx-model__col">
        <h3>What goes in</h3>
        <ul>
          <li><IconFileText size={16} /> Facts and reference</li>
          <li><IconLayers size={16} /> Decisions and rationale</li>
          <li><IconSupport size={16} /> Procedures and troubleshooting</li>
          <li><IconDiagram size={16} /> Ideas and diagrams</li>
        </ul>
      </div>
      <div className="cx-model__arrow" aria-hidden="true"><span /></div>
      <div className="cx-model__col cx-model__col--core">
        <h3>One structured memory</h3>
        <div className="cx-tree" aria-hidden="true">
          <span className="f">Company</span>
          <span className="f s1">Product</span>
          <span className="d s2">overview.md</span>
          <span className="d s2">roadmap.md</span>
          <span className="f s1">Support</span>
          <span className="d s2">runbooks.md</span>
          <span className="f s1">Engineering</span>
        </div>
        <p>Plain <code>.md</code> files in folders, with full version history. Isolated for every company.</p>
      </div>
      <div className="cx-model__arrow" aria-hidden="true"><span /></div>
      <div className="cx-model__col">
        <h3>Who benefits</h3>
        <ul>
          <li><IconUsersGroup size={16} /> Teams onboarding and collaborating</li>
          <li><IconRobot size={16} /> AI agents reading trusted context</li>
          <li><IconSupport size={16} /> Support resolving issues faster</li>
          <li><IconBookOpen size={16} /> Everyone exporting what they need</li>
        </ul>
      </div>
    </div>
  );
}
