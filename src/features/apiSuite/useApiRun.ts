import { useRef, useState } from 'react';
import { AuthError } from '../../apiRun/auth/types';
import { fetchClient, type HttpClient } from '../../apiRun/http';
import { runSuite } from '../../apiRun/runner';
import { withLearned } from '../../apiRun/suite';
import type { ApiSuite } from '../../apiRun/types';
import { publishRun } from '../../backend/apiSuiteSync';
import { useApiSuiteStore } from '../../store/useApiSuiteStore';
import { openSignIn, redirectUrl } from './browserSignIn';

export function useApiRun(http: HttpClient = fetchClient) {
  const saveRun = useApiSuiteStore((s) => s.saveRun);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const stop = useRef<AbortController | null>(null);

  const run = async (suite: ApiSuite, secrets: Record<string, string>, allowWrites: boolean) => {
    setError('');
    setProgress({ done: 0, total: suite.items.length });

    stop.current = new AbortController();
    try {
      const results = await runSuite(suite, {
        secrets,
        allowWrites,
        http,
        openSignIn,
        redirectUrl: redirectUrl(),
        signal: stop.current.signal,
        onResult: (_result, done, total) => setProgress({ done, total }),
      });
      // What was learned goes into the suite, as it is now: it may have been edited while the run went on.
      const current = useApiSuiteStore.getState().suites.find((s) => s.id === suite.id) ?? suite;
      const next = withLearned(current, results);
      if (next !== current) await useApiSuiteStore.getState().save(next);
      const run = { id: `apirun-${crypto.randomUUID()}`, suiteId: suite.id, startedAt: Date.now(), baseUrl: suite.baseUrl, results: results.map(({ learned: _kept, ...r }) => r) };
      await saveRun(run);
      void publishRun(current, run);
    } catch (cause) {
      setError(cause instanceof AuthError || cause instanceof Error ? cause.message : 'The run could not start.');
    } finally {
      setProgress(null);
    }
  };

  return { run, progress, error, stop: () => stop.current?.abort() };
}
