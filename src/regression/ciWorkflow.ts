import { AUTH_STATE_SECRET, type CiEnvPlan, type CiEnvRequirement } from './ciEnv';

const githubRef = (e: CiEnvRequirement) => `\${{ ${e.source === 'secret' ? 'secrets' : 'vars'}.${e.name} }}`;
const envLines = (env: readonly CiEnvRequirement[], indent: string) => env.map((e) => `${indent}${e.name}: ${githubRef(e)}`);

/**
 * Fails the job before the tests start, naming every secret that is still empty, instead of a test failing
 * later on a blank password field. Names are checked by ciEnvPlan, so they are safe to put in the script.
 */
function checkSecretsStep(secrets: readonly CiEnvRequirement[], loginState: boolean): string[] {
  const names = [...secrets.map((s) => s.name), ...(loginState ? [AUTH_STATE_SECRET] : [])];
  if (names.length === 0) return [];
  return [
    '      - name: Check secrets',
    '        env:',
    ...envLines(secrets, '          '),
    ...(loginState ? [`          ${AUTH_STATE_SECRET}: \${{ secrets.${AUTH_STATE_SECRET} }}`] : []),
    '        run: |',
    '          missing=""',
    `          for name in ${names.join(' ')}; do`,
    '            [ -n "${!name}" ] || missing="$missing $name"',
    '          done',
    '          if [ -n "$missing" ]; then',
    '            echo "::error::Add these repository secrets (Settings > Secrets and variables > Actions):$missing"',
    '            exit 1',
    '          fi',
  ];
}

/** Writes auth.json from the AUTH_STATE secret. Passed through env, never interpolated into the script. */
function loginStateStep(): string[] {
  return [
    '      - name: Restore login state',
    '        env:',
    `          ${AUTH_STATE_SECRET}: \${{ secrets.${AUTH_STATE_SECRET} }}`,
    `        run: printf '%s' "$${AUTH_STATE_SECRET}" > auth.json`,
  ];
}

/** The GitHub Actions workflow for the exported suite, with an env block for exactly what its tests read. */
export function renderWorkflow(plan: CiEnvPlan): string {
  const secrets = plan.env.filter((e) => e.source === 'secret');
  return [
    'name: Regression',
    'on:',
    '  workflow_dispatch:',
    '  schedule:',
    "    - cron: '0 3 * * *'",
    'jobs:',
    '  regression:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    ...checkSecretsStep(secrets, plan.loginState),
    '      - uses: actions/checkout@v4',
    '      - uses: actions/setup-node@v4',
    '        with:',
    '          node-version: 22',
    '      - run: npm install',
    '      - run: npx playwright install --with-deps chromium',
    ...(plan.loginState ? loginStateStep() : []),
    '      - run: npx playwright test',
    '        env:',
    ...envLines(plan.env, '          '),
    ...(plan.loginState ? ['          AUTH_STATE_PATH: auth.json'] : []),
    '      - uses: actions/upload-artifact@v4',
    '        if: always()',
    '        with:',
    '          name: regression-report',
    '          path: |',
    '            playwright-report',
    '            results',
    '            test-results',
    '',
  ].join('\n');
}

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

/** README section: what to add in GitHub, and nothing this suite does not read. */
export function renderCiSetup(plan: CiEnvPlan): string {
  const rows = plan.env.map((e) => `| \`${e.name}\` | ${e.source === 'secret' ? 'Secret' : 'Variable'} | ${cell(e.purpose)} | ${e.usedBy.length ? cell(e.usedBy.join(', ')) : 'All tests'} |`);
  if (plan.loginState) {
    rows.push(`| \`${AUTH_STATE_SECRET}\` | Secret | The contents of \`auth.json\` from \`node login.mjs <url>\`. The workflow writes it back to a file before the tests. Save it again when the login expires. | All tests |`);
  }
  return [
    '## Run in GitHub Actions',
    '',
    'The workflow in `.github/workflows/regression.yml` is ready. In the repository, open Settings > Secrets and variables > Actions and add:',
    '',
    '| Name | Kind | What to put in it | Used by |',
    '|------|------|-------------------|---------|',
    ...rows,
    '',
    plan.env.some((e) => e.source === 'secret') || plan.loginState
      ? 'The job stops at its first step and names any secret that is still missing.'
      : 'This suite reads no secrets.',
  ].join('\n');
}
