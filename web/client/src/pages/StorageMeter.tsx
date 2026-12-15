import { formatBytes } from '../app/utils';

export interface StorageMeterProps {
  used: number;
  quota: number;
  /** true when the company has its own limit rather than the server default */
  custom: boolean;
}

/** Used / limit bar for a company's file storage. Turns amber at 80% and red when full. */
export function StorageMeter({ used, quota, custom }: StorageMeterProps) {
  const off = quota <= 0;
  const full = off || used >= quota;
  const pct = off ? (used > 0 ? 100 : 0) : Math.min(100, (used / quota) * 100);
  const tone = full ? 'danger' : pct >= 80 ? 'warning' : 'ok';
  return (
    <div className="app-meter" data-tone={tone} data-testid="storage-meter">
      <div className="app-meter__text">
        <strong>{off ? `${formatBytes(used)} stored · uploads are turned off` : `${formatBytes(used)} of ${formatBytes(quota)} used`}</strong>
        <span className="muted">{custom ? 'Limit set for this company' : 'Default limit'}</span>
      </div>
      <div className="app-meter__track" role="progressbar" aria-label="Storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
        <div className="app-meter__fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
