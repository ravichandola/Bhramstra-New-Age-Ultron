import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Loads data for a screen; `reload` fetches again after a change.
 * Only the latest request may set state, so a slow older answer never overwrites a newer one.
 * `stale` is true when a reload failed and `data` is the last good answer: show "Could not refresh".
 */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const latest = useRef(0);
  const mounted = useRef(true);
  const hasData = useRef(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    const mine = ++latest.current;
    const current = () => mounted.current && mine === latest.current;
    try {
      setError(null);
      const result = await run();
      if (!current()) return;
      hasData.current = true;
      setStale(false);
      setData(result);
    } catch (err) {
      if (!current()) return;
      setError(err instanceof Error ? err.message : String(err));
      setStale(hasData.current);
    }
  }, [run]);

  useEffect(() => {
    // New inputs mean new data: whatever was loaded before is not the last good answer for these.
    hasData.current = false;
    setStale(false);
    void reload();
  }, [reload]);

  const set = useCallback((value: Parameters<typeof setData>[0]) => {
    hasData.current = value !== null;
    setData(value);
  }, []);

  return { data, error, stale, reload, setData: set };
}

export function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
