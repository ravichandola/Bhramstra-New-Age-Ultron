import type { TestCase } from '../testcase/types';
import { dataTemplateCsv } from '../services/exportService';
import { buildRegressionSpec } from './spec';
import { enabledItems } from './suite';
import type { Suite } from './types';

export interface CiFile {
  /** Forward-slash path inside the project. */
  path: string;
  content: string;
}

export const PLAYWRIGHT_VERSION = '1.65.2';

const slug = (text: string) =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'test';

const CONFIG = `import { defineConfig } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';

// TEST_ENV=qa loads environments/qa.json ({ "BASE_URL": "...", "TEST_EMAIL": "..." }) for this run.
// Variables set in the shell or CI always win over the file.
if (process.env.TEST_ENV) {
  const file = \`environments/\${process.env.TEST_ENV}.json\`;
  if (!existsSync(file)) throw new Error(\`TEST_ENV=\${process.env.TEST_ENV}: \${file} does not exist\`);
  for (const [key, value] of Object.entries(JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>)) process.env[key] ??= String(value);
}

// Runs every authorized test case of the suite. Set BASE_URL to point the whole suite at another environment.
// For a login: save a state once (npx playwright codegen --save-storage=auth.json <url>) and set AUTH_STATE_PATH.
export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  retries: 1,
  workers: process.env.CI ? 2 : undefined,
  reporter: [['list'], ['html', { open: 'never' }], ['junit', { outputFile: 'results/junit.xml' }]],
  use: {
    trace: 'retain-on-failure',
    video: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    ...(process.env.AUTH_STATE_PATH ? { storageState: process.env.AUTH_STATE_PATH } : {}),
  },
});
`;

/**
 * `npm run login`: opens installed Chrome the way a person uses it (no automation switches, a fresh empty profile
 * each time), waits while you sign in, then saves auth.json. Google and Microsoft usually show a captcha or "this
 * browser may not be secure" to `playwright codegen`, which starts a blank, inspected, automation-flagged browser.
 */
const LOGIN_SCRIPT = `// Usage: node login.mjs <address to sign in at>   (then sign in, and press Enter here)
import { chromium } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';

const url = process.argv[2] ?? process.env.BASE_URL;
if (!url) throw new Error('Pass the address to sign in at: node login.mjs https://staging.example.com');
// A new empty profile every time, removed afterwards: no history, cookies or saved passwords are left behind.
const profile = mkdtempSync(join(tmpdir(), 'bhramastra-login-'));
const options = { headless: false, viewport: null, chromiumSandbox: true, ignoreDefaultArgs: ['--enable-automation'], args: ['--disable-blink-features=AutomationControlled', '--no-first-run'] };
let context;
for (const channel of ['chrome', 'msedge', undefined]) {
  try { context = await chromium.launchPersistentContext(profile, { ...options, ...(channel ? { channel } : {}) }); break; } catch {}
}
if (!context) throw new Error('Could not open a browser. Install Google Chrome and try again.');
const page = context.pages()[0] ?? (await context.newPage());
await page.goto(url);
await createInterface({ input: process.stdin, output: process.stdout }).question('Sign in in the browser window, then press Enter here to save the login... ');
await context.storageState({ path: 'auth.json' });
await context.close();
rmSync(profile, { recursive: true, force: true });
console.log('Saved auth.json. Run the tests with: AUTH_STATE_PATH=auth.json npx playwright test');
`;

const WORKFLOW = `name: Regression
on:
  workflow_dispatch:
  schedule:
    - cron: '0 3 * * *'
jobs:
  regression:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm install
      - run: npx playwright install --with-deps chromium
      - run: npx playwright test
        env:
          BASE_URL: \${{ vars.BASE_URL }}
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: regression-report
          path: |
            playwright-report
            results
            test-results
`;

function readme(suite: Suite, names: string[]): string {
  return `# ${suite.name}

Exported from Bhramastra. ${names.length} authorized test ${names.length === 1 ? 'case' : 'cases'}, one Playwright spec each.

## Run

\`\`\`sh
npm install
npx playwright install chromium
${suite.baseUrl ? `BASE_URL=${suite.baseUrl} ` : ''}npx playwright test
\`\`\`

- \`BASE_URL\` points every test at another environment. Without it each test uses the address it was recorded on.
- Several environments: copy \`environments/example.json\` to \`environments/qa.json\` (any name), set the address and any test data there, and run with \`TEST_ENV=qa\`. Keep passwords out of these files; set them as CI secrets.
- Tests that type a password read it from \`BH_STEP_PASS\`. Set it as a CI secret.
- More data: each test has a CSV in \`data/\` with one column per typed field and the recorded values. Add a row to run the test again with other values; leave a cell empty to keep the recorded value. Dates near the recording day and sign-up emails are made fresh on every run automatically, so their cells start empty.
- For an app behind a login, save a login state once with \`node login.mjs <url>\` (it opens Chrome, you sign in, press Enter) and run with \`AUTH_STATE_PATH=auth.json\`. Do not commit that file. Use this instead of \`playwright codegen\`: Google and Microsoft show a captcha to codegen's blank, inspected, automation-flagged browser, but accept a normal Chrome window. Sign in once yourself; the saved login is reused until it runs out. In CI, store \`auth.json\` as a secret file, or use a test identity provider.
- Failures keep a screenshot and a trace. Open a trace with \`npx playwright show-trace <trace.zip>\`. Traces can hold network bodies and storage; share them carefully.
- Results: \`playwright-report/\` (HTML) and \`results/junit.xml\`.

## Tests

${names.map((n, i) => `${i + 1}. ${n}`).join('\n')}

Passwords and logins are never part of this project.
`;
}

/**
 * A standalone Playwright project for the suite's authorized test cases, for a CI job or a developer's
 * machine. The specs are the same ones the companion runs. Runs unmodified with \`npx playwright test\`.
 * Nothing secret goes in: no login state, no typed credentials.
 */
export function buildCiProject(suite: Suite, testCases: readonly TestCase[]): { files: CiFile[]; skipped: string[] } {
  const byId = new Map(testCases.map((t) => [t.id, t]));
  const files: CiFile[] = [];
  const names: string[] = [];
  const skipped: string[] = [];
  for (const item of enabledItems(suite)) {
    const tc = byId.get(item.testCaseId);
    if (!tc) continue;
    const n = String(names.length + 1).padStart(3, '0');
    const dataFile = `data/${n}-${slug(tc.title)}.csv`;
    const built = tc.status === 'approved' ? buildRegressionSpec(tc, { dataDriven: { file: dataFile } }) : null;
    if (!built) {
      skipped.push(tc.title);
      continue;
    }
    files.push({
      path: `tests/${n}-${slug(tc.title)}.spec.ts`,
      content: built.spec,
    });
    // Each typed value is a column, filled with what was recorded. Add rows to run the test with more data.
    if (built.columns?.length) files.push({ path: dataFile, content: dataTemplateCsv(built.columns) });
    names.push(tc.title);
  }
  files.push(
    {
      path: 'package.json',
      content: JSON.stringify(
        { name: slug(suite.name) || 'regression-suite', private: true, scripts: { test: 'playwright test', login: 'node login.mjs' }, devDependencies: { '@playwright/test': PLAYWRIGHT_VERSION } },
        null,
        2
      ) + '\n',
    },
    { path: 'playwright.config.ts', content: CONFIG },
    { path: 'login.mjs', content: LOGIN_SCRIPT },
    { path: '.github/workflows/regression.yml', content: WORKFLOW },
    { path: '.gitignore', content: 'node_modules\nplaywright-report\ntest-results\nresults\nauth.json\n' },
    { path: 'environments/example.json', content: `${JSON.stringify({ BASE_URL: suite.baseUrl || 'https://qa.example.com' }, null, 2)}\n` },
    { path: 'README.md', content: readme(suite, names) }
  );
  return { files, skipped };
}
