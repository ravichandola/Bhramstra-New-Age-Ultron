/**
 * One run of a suite from the panel, whether the person pressed the button or asked from the Admin Console:
 * run, keep what was learned, save the run and tell the team.
 */
import { tokenExpiry } from '../../apiRun/expired';
import { fetchClient, type HttpClient } from '../../apiRun/http';
import { runSuite } from '../../apiRun/runner';
import { withLearned } from '../../apiRun/suite';
import type { ApiRun, ApiSuite } from '../../apiRun/types';
import { publishRun } from '../../backend/apiSuiteSync';
import { useApiSuiteStore } from '../../store/useApiSuiteStore';
import { openSignIn, redirectUrl } from './browserSignIn';
import { sessionSecrets, type SecretStore } from './secretStore';

/** A token that ran out is only known to be expired after a margin, for clocks that differ. */
const SKEW_MS = 5_000;

let active = 0;
export const apiRunActive = (): boolean => active > 0;

export interface ExecuteOptions {
  secrets: Record<string, string>;
  allowWrites: boolean;
  http?: HttpClient;
  signal?: AbortSignal;
  secretStore?: SecretStore;
  onProgress?(done: number, total: number): void;
}

export async function executeSuite(suite: ApiSuite, options: ExecuteOptions): Promise<{ run: ApiRun; shared: Promise<void> }> {
  const store = options.secretStore ?? sessionSecrets;
  // A token from an earlier run that has since expired is the one real expired token there is to try.
  const slot = `past:${suite.id}`;
  const past = (await store.read(slot)).token;
  const expired = past && (tokenExpiry(past) ?? Infinity) < Date.now() - SKEW_MS ? past : undefined;
  let fresh: string | undefined;
  active += 1;
  try {
    const results = await runSuite(suite, {
      secrets: { ...(expired ? { 'expired.token': expired } : {}), ...options.secrets },
      allowWrites: options.allowWrites,
      http: options.http ?? fetchClient,
      openSignIn,
      redirectUrl: redirectUrl(),
      ...(options.signal ? { signal: options.signal } : {}),
      onResult: (_result, done, total) => options.onProgress?.(done, total),
      onToken: (token) => {
        fresh = token;
      },
    });
    // Kept until it has expired: replacing it on every run would mean it never does.
    if (!past && fresh && tokenExpiry(fresh)) await store.write(slot, { token: fresh });
    const { suites, save, saveRun } = useApiSuiteStore.getState();
    // What was learned goes into the suite as it is now: it may have been edited while the run went on.
    const current = suites.find((s) => s.id === suite.id) ?? suite;
    const next = withLearned(current, results);
    if (next !== current) await save(next);
    const run: ApiRun = { id: `apirun-${crypto.randomUUID()}`, suiteId: suite.id, startedAt: Date.now(), baseUrl: suite.baseUrl, results: results.map(({ learned: _kept, ...r }) => r) };
    await saveRun(run);
    return { run, shared: publishRun(current, run) };
  } finally {
    active -= 1;
  }
}
