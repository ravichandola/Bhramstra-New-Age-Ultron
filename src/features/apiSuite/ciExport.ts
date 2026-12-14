/** The files that run a suite without the panel: the suite itself and a scheduled GitHub Actions job. */
import { AUTH_STRATEGIES } from '../../apiRun/auth/strategies';
import { variablesOf } from '../../apiRun/template';
import type { ApiSuite } from '../../apiRun/types';
import { isSecretName } from '../../apiImport/secrets';

export const secretEnv = (key: string): string => `BHRAMASTRA_SECRET_${key.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`;

/** Every secret a run of this suite needs. */
export const secretKeys = (suite: ApiSuite): string[] => [
  ...new Set([...AUTH_STRATEGIES[suite.auth.type].fields.filter((f) => f.secret).map((f) => f.key), ...variablesOf(suite.items).filter(isSecretName).filter((n) => !/^authorization$/i.test(n))]),
];

export function workflowYaml(suite: ApiSuite, suiteFile: string): string {
  return [
    `name: API suite ${JSON.stringify(suite.name).slice(1, -1).replace(/[:#]/g, ' ')}`,
    'on:',
    '  workflow_dispatch:',
    '  schedule:',
    "    - cron: '0 2 * * *' # every night, 02:00 UTC",
    'jobs:',
    '  api:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v4',
    '      - uses: actions/setup-node@v4',
    '        with: { node-version: 22 }',
    '      # api-run.mjs comes from `pnpm build:server` in the Bhramastra repository (dist-server/api-run.mjs).',
    `      - run: node bhramastra/api-run.mjs bhramastra/${suiteFile}`,
    '        env:',
    ...secretKeys(suite).map((k) => `          ${secretEnv(k)}: \${{ secrets.${secretEnv(k)} }}`),
    ...(secretKeys(suite).length ? [] : ['          CI: true']),
  ].join('\n');
}
