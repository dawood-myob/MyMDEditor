import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { aiApi } from '../../app/aiEndpoints';
import type { AiStatus } from '../../api/types';

export interface AiStatusValue {
  /** null until the first answer arrived (or when the request failed) */
  status: AiStatus | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

const FALLBACK: AiStatusValue = { status: null, loading: false, refresh: async () => undefined };
const AiStatusContext = createContext<AiStatusValue>(FALLBACK);

/** Fetches GET /api/ai/status once per workspace session; the panel calls refresh() whenever it opens. */
export function AiStatusProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  const inflight = useRef<Promise<void> | null>(null);

  const refresh = useCallback((): Promise<void> => {
    if (inflight.current) {
      return inflight.current;
    }

    setLoading(true);
    const p = aiApi
      .status()
      .then((s) => {
        if (alive.current) setStatus(s);
      })
      .catch(() => {
        // a failing status endpoint simply means "not available"; keep the previous answer if there was one
      })
      .finally(() => {
        inflight.current = null;
        if (alive.current) setLoading(false);
      });
    inflight.current = p;
    return p;
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => {
      alive.current = false;
    };
  }, [refresh]);

  const value = useMemo(() => ({ status, loading, refresh }), [status, loading, refresh]);
  return <AiStatusContext.Provider value={value}>{children}</AiStatusContext.Provider>;
}

export const useAiStatus = (): AiStatusValue => useContext(AiStatusContext);
