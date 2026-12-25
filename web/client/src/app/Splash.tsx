import { BRAND } from '../brand';
import { m, soft } from '../motion';
import { Brand } from './Brand';
import { Spinner } from './ui/Spinner';

export function Splash({ label = `Loading ${BRAND.name}…` }: { label?: string }) {
  return (
    <div className="app-splash" role="status" aria-live="polite">
      <span className="app-splash__bar" aria-hidden="true" />
      <m.div className="app-splash__logo" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={soft}>
        <Brand size={44} live />
      </m.div>
      <m.div className="app-splash__row" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...soft, delay: 0.12 }}>
        <Spinner size={16} />
        <span>{label}</span>
      </m.div>
    </div>
  );
}
