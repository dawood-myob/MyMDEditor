import { useId } from 'react';
import { BRAND } from '../brand';

/**
 * Cortexa glyph, drawn around 0,0: a "C" (the cortex), a spark (the idea) and the node that closes the ring (shared memory).
 * public/favicon.svg and the PNG icons next to it show the same drawing.
 */
export function BrandGlyph() {
  return (
    <>
      <path className="brand-ring" d="M12.73-12.73A18 18 0 1 0 12.73 12.73" pathLength={1} fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" />
      <path className="brand-spark" d="M0-8.5C1.4-3.2 3.2-1.4 8.5 0 3.2 1.4 1.4 3.2 0 8.5-1.4 3.2-3.2 1.4-8.5 0-3.2-1.4-1.4-3.2 0-8.5Z" fill="#fff" />
      <circle className="brand-node" cx="18" cy="0" r="4.6" fill="#fcd34d" />
    </>
  );
}

/** The mark draws itself once when it appears and moves again on hover; `live` keeps it moving, for loading states only. */
export function BrandMark({ size = 28, live = false }: { size?: number; live?: boolean }) {
  const gradient = useId();
  return (
    <svg className={`app-brand__mark${live ? ' brand-live' : ''}`} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--brand-from)' }} />
          <stop offset="1" style={{ stopColor: 'var(--brand-to)' }} />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={`url(#${gradient})`} />
      <g transform="translate(32 32)"><BrandGlyph /></g>
    </svg>
  );
}

export function Brand({ size = 28, text = true, live = false }: { size?: number; text?: boolean; live?: boolean }) {
  return (
    <span className="app-brand">
      <BrandMark size={size} live={live} />
      {text && <span className="app-brand__name">{BRAND.name}</span>}
    </span>
  );
}
