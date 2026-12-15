import { useRef, useState } from 'react';
import { AuthError } from '../../apiRun/auth/types';
import type { HttpClient } from '../../apiRun/http';
import type { ApiSuite } from '../../apiRun/types';
import { executeSuite } from './executeSuite';
import type { SecretStore } from './secretStore';

export function useApiRun(http?: HttpClient, secretStore?: SecretStore) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const stop = useRef<AbortController | null>(null);

  const run = async (suite: ApiSuite, secrets: Record<string, string>, allowWrites: boolean) => {
    setError('');
    setProgress({ done: 0, total: suite.items.length });
    stop.current = new AbortController();
    try {
      await executeSuite(suite, {
        secrets,
        allowWrites,
        signal: stop.current.signal,
        onProgress: (done, total) => setProgress({ done, total }),
        ...(http ? { http } : {}),
        ...(secretStore ? { secretStore } : {}),
      });
    } catch (cause) {
      setError(cause instanceof AuthError || cause instanceof Error ? cause.message : 'The run could not start.');
    } finally {
      setProgress(null);
    }
  };

  return { run, progress, error, stop: () => stop.current?.abort() };
}
