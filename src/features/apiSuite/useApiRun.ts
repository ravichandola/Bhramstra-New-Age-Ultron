import { useRef, useState } from 'react';
import { AuthError } from '../../apiRun/auth/types';
import { fetchClient, type HttpClient } from '../../apiRun/http';
import { runSuite } from '../../apiRun/runner';
import type { ApiSuite } from '../../apiRun/types';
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
      await saveRun({ id: `apirun-${crypto.randomUUID()}`, suiteId: suite.id, startedAt: Date.now(), baseUrl: suite.baseUrl, results });
    } catch (cause) {
      setError(cause instanceof AuthError || cause instanceof Error ? cause.message : 'The run could not start.');
    } finally {
      setProgress(null);
    }
  };

  return { run, progress, error, stop: () => stop.current?.abort() };
}
