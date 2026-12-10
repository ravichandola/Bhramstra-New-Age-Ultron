// Writes .env.e2e from the running local Supabase (`pnpm db:start`), for builds in mode "e2e":
// `wxt build --mode e2e` (to .output/chrome-mv3-e2e) and the Admin Console's `vite --mode e2e`.
// .env.e2e is git-ignored and only holds the local stack's well-known demo keys; the real .env is never read or changed.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

let status;
try {
  const out = execFileSync('pnpm', ['exec', 'supabase', 'status', '-o', 'json'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  status = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
} catch (error) {
  console.error('Local Supabase is not running. Start Docker, then run `pnpm db:start`.');
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const url = status.API_URL;
const anon = status.ANON_KEY;
if (!url || !anon) {
  console.error('`supabase status` did not report API_URL and ANON_KEY.');
  process.exit(1);
}
const host = new URL(url).hostname;
if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) {
  console.error(`Refusing to write .env.e2e for a non-local Supabase (${url}). Backend E2E only runs against the local stack.`);
  process.exit(1);
}

writeFileSync(
  new URL('../.env.e2e', import.meta.url),
  [
    '# Written by scripts/e2e-env.mjs from `supabase status`. Local stack only; safe to delete.',
    `WXT_SUPABASE_URL=${url}`,
    `WXT_SUPABASE_ANON_KEY=${anon}`,
    'WXT_SUPABASE_REGION=local',
    '',
  ].join('\n'),
);
console.log(`.env.e2e points at ${url}`);
