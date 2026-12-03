import { useId } from 'react';
import { BRAND } from '../brand';

/** Cortexa mark: an open "C" (the cortex) with three connected nodes (ideas linking into memory). */
export function BrandMark({ size = 28 }: { size?: number }) {
  const gradient = useId();
  return (
    <svg className="app-brand__mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--brand-from)' }} />
          <stop offset="1" style={{ stopColor: 'var(--brand-to)' }} />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={`url(#${gradient})`} />
      <path d="M43 19.5A17 17 0 1 0 43 44.5" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
      <path d="M43 19.5 33 32l10 12.5" fill="none" stroke="#fff" strokeOpacity="0.55" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="43" cy="19.5" r="4.2" fill="#fff" />
      <circle cx="43" cy="44.5" r="4.2" fill="#fff" />
      <circle cx="33" cy="32" r="4.6" fill="#fff" />
    </svg>
  );
}

export function Brand({ size = 28, text = true }: { size?: number; text?: boolean }) {
  return (
    <span className="app-brand">
      <BrandMark size={size} />
      {text && <span className="app-brand__name">{BRAND.name}</span>}
    </span>
  );
}
