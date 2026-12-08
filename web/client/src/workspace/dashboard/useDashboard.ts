import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import type { DashboardData } from '../../api/types';
import { describeError } from '../state/useTreeData';

export interface DashboardState {
  data: DashboardData | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

const REFRESH_DELAY_MS = 1200;

/**
 * Loads /api/dashboard while `active`. `changeKey` changes whenever the workspace tree changes (live edits arrive through the
 * tree stream), which schedules a debounced refresh so the dashboard follows what people are doing.
 */
export function useDashboard(active: boolean, changeKey: unknown): DashboardState {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const loaded = useRef(false);

  const load = useCallback(() => {
    const mine = ++seq.current;
    setLoading(true);
    const tz = -new Date().getTimezoneOffset();
    api
      .get<DashboardData>(`/api/dashboard?tz=${tz}`)
      .then((d) => {
        if (mine !== seq.current) return;
        loaded.current = true;
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => {
        if (mine === seq.current) setError(describeError(e, 'Could not load the dashboard'));
      })
      .finally(() => {
        if (mine === seq.current) setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(load, loaded.current ? REFRESH_DELAY_MS : 0);
    return () => window.clearTimeout(timer);
  }, [active, changeKey, load]);

  useEffect(
    () => () => {
      seq.current++;
    },
    [],
  );

  return { data, loading, error, reload: load };
}
