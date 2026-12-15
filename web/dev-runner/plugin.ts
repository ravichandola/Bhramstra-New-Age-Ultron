import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { ConfigEnv, Plugin, ViteDevServer } from 'vite';
import { BUILD_MANIFEST, fileTime, newestTime } from './freshness';
import { hostOptionIsLocal } from './guard';
import { exec, killTree, spawnDetached } from './processes';
import { functionalRoutes } from './routes';
import { FunctionalRunnerService } from './runner';
import { RunsStore } from './runsStore';
import { listSpecs } from './specs';

/** The meta tag that hands the page its token. The build guard fails a build that contains this name. */
export const TOKEN_META = 'bhramastra-functional-token';

/**
 * Only `vite` in mode development (`pnpm admin:dev`): never a build, never `vite preview`, never the suite's own
 * console (mode e2e), never in CI or inside a functional run.
 */
export function runnerEnabled(env: Pick<ConfigEnv, 'command' | 'mode' | 'isPreview'>, processEnv: NodeJS.ProcessEnv): boolean {
  return env.command === 'serve' && !env.isPreview && env.mode === 'development' && !processEnv.CI && !processEnv.BHRAMASTRA_FUNCTIONAL;
}

/**
 * The local runner for the Admin Console's Functional tests page (docs/plans/2026-12-16-functional-tests-console.md).
 */
export function functionalRunner(options: { root: string }): Plugin {
  const token = randomBytes(32).toString('base64url');
  let active = false;
  return {
    name: 'bhramastra-functional-runner',
    apply: (_config, env) => runnerEnabled(env, process.env),
    configureServer(server: ViteDevServer) {
      if (!hostOptionIsLocal(server.config.server.host)) {
        server.config.logger.warn('Functional tests are off: the dev server listens on the network (--host).');
        return;
      }
      active = true;
      const store = new RunsStore(join(options.root, '.functional-runs'));
      const suiteDir = join(options.root, 'tests/functional-regression');
      const runner = new FunctionalRunnerService({
        root: options.root, store, exec, spawn: spawnDetached, kill: killTree, now: () => new Date(),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)), platform: process.platform, env: process.env,
        newestSource: () => newestTime(options.root), manifestTime: () => fileTime(join(options.root, BUILD_MANIFEST)),
        instance: randomBytes(4).toString('hex'),
      });
      void runner.recover().catch((error: unknown) => server.config.logger.warn(`Functional tests: ${String(error)}`));

      const stop = () => runner.stopSync();
      server.httpServer?.once('close', stop);
      process.once('exit', stop);

      server.middlewares.use(functionalRoutes({
        runner, listSpecs: () => listSpecs(suiteDir), runsDir: store.dir, token,
        port: () => (server.httpServer?.address() as AddressInfo | null)?.port ?? server.config.server.port ?? 5174,
      }));
    },
    transformIndexHtml: {
      order: 'pre',
      handler: () => (active ? [{ tag: 'meta', attrs: { name: TOKEN_META, content: token }, injectTo: 'head' }] : []),
    },
  };
}
