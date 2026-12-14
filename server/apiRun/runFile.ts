/** A suite file run without the panel: in CI or by hand. Secrets come from the environment. */
import type { HttpClient } from '../../src/apiRun/http';
import { runSuite } from '../../src/apiRun/runner';
import type { ApiItemResult, ApiSuite } from '../../src/apiRun/types';
import { secretEnv, secretKeys } from '../../src/features/apiSuite/ciExport';

export function secretsFromEnv(suite: ApiSuite, env: Record<string, string | undefined>): Record<string, string> {
  const keys = secretKeys(suite);
  return Object.fromEntries([...keys, ...keys.map((k) => `other.${k}`)].flatMap((k) => (env[secretEnv(k)] ? [[k, env[secretEnv(k)]!]] : [])));
}

export async function runFile(suite: ApiSuite, env: Record<string, string | undefined>, http: HttpClient, log: (line: string) => void): Promise<number> {
  const results: ApiItemResult[] = await runSuite(suite, {
    http,
    secrets: secretsFromEnv(suite, env),
    allowWrites: env.BHRAMASTRA_ALLOW_WRITES === 'true',
    // Nobody is there to sign in in a window.
    openSignIn: async () => {
      throw new Error('This suite signs in in a browser window, which CI cannot do.');
    },
    redirectUrl: '',
    onResult: (r) => log(`${r.verdict.toUpperCase().padEnd(7)} ${r.title}${r.verdict === 'failed' ? ` (${r.note ?? r.checks.filter((c) => c.verdict === 'failed').map((c) => c.detail ?? c.label).join('; ')})` : ''}`),
  });
  const count = (v: ApiItemResult['verdict']) => results.filter((r) => r.verdict === v).length;
  log(`\nPassed ${count('passed')}, failed ${count('failed')}, needs review ${count('review')}, skipped ${count('skipped')}`);
  return count('failed') ? 1 : 0;
}
