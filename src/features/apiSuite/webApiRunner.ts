/** An API suite asked for in the Admin Console, run from this person's own copy with their own sign-in. */
import { AUTH_STRATEGIES } from '../../apiRun/auth/strategies';
import { notify } from '../../shared/confirm';
import { useApiSuiteStore } from '../../store/useApiSuiteStore';
import type { LocalRunner, QueuedRunEnd } from '../regression/webRunner';
import { countVerdicts } from './report';
import { apiRunActive, executeSuite } from './executeSuite';
import { sessionSecrets, type SecretStore } from './secretStore';
import type { HttpClient } from '../../apiRun/http';

export function createApiRunner(deps: { secretStore?: SecretStore; http?: HttpClient } = {}): LocalRunner {
  const secretStore = deps.secretStore ?? sessionSecrets;
  let state = { running: false, done: 0, total: 0 };
  let ended: QueuedRunEnd = { status: 'error', message: 'The run could not start.' };
  let stop = new AbortController();

  return {
    busy: () => state.running || apiRunActive(),

    async start(job) {
      await useApiSuiteStore.getState().load();
      // Never the team's copy: someone else could have changed where it sends your credentials.
      const suite = useApiSuiteStore.getState().suites.find((s) => s.id === job.suiteId);
      if (!suite) return 'This suite is not on this computer. In the side panel, open Repository, API suites, Get team suites.';
      const secrets = await secretStore.read(suite.id);
      const missing = AUTH_STRATEGIES[suite.auth.type].fields.filter((f) => f.secret && !f.optional && !secrets[f.key]);
      if (missing.length) return `Open this suite in the side panel and enter ${missing.map((f) => f.label.toLowerCase()).join(' and ')} once. It is kept until Chrome closes.`;

      stop = new AbortController();
      state = { running: true, done: 0, total: suite.items.length };
      notify(`Running "${job.suiteName}", as asked in the Admin Console.`);
      void executeSuite(suite, {
        secrets,
        secretStore,
        allowWrites: job.allowWrites === true,
        signal: stop.signal,
        ...(deps.http ? { http: deps.http } : {}),
        onProgress: (done, total) => {
          state = { running: true, done, total };
        },
      })
        .then(async ({ run, shared }) => {
          await shared;
          const c = countVerdicts(run);
          ended = { status: stop.signal.aborted ? 'cancelled' : 'finished', message: `${c.passed} passed, ${c.failed} failed, ${c.review} to review, ${c.skipped} skipped` };
        })
        .catch((cause: unknown) => {
          ended = { status: 'error', message: cause instanceof Error ? cause.message : 'The run could not start.' };
        })
        .finally(() => {
          state = { ...state, running: false };
        });
      return null;
    },

    progress: () => state,
    end: () => ended,
    stop: async () => stop.abort(),
  };
}
