// `pnpm start`: everything for local development in one command.
// Opens Docker, starts the local Supabase, applies new migrations, then runs the extension and the Admin Console
// against it. The local address and demo key are passed as environment variables, so .env is never read for them
// or changed. `pnpm start --cloud` skips Docker and uses the hosted project from .env.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const cloud = process.argv.includes('--cloud');

function fail(message) {
  console.error(`\n✖ ${message}`);
  process.exit(1);
}

const dockerReady = () => spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0;

async function startDocker() {
  if (dockerReady()) return;
  if (spawnSync('docker', ['--version'], { stdio: 'ignore' }).status !== 0)
    fail('Docker is not installed. Get Docker Desktop from https://www.docker.com/products/docker-desktop/');
  console.log('▶ Starting Docker…');
  if (process.platform === 'darwin') spawnSync('open', ['-a', 'Docker'], { stdio: 'inherit' });
  else console.log('  Start Docker now; waiting for it.');
  for (let i = 0; i < 90; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    if (dockerReady()) return;
  }
  fail('Docker did not start in 3 minutes. Open Docker Desktop, then run `pnpm start` again.');
}

function supabase(args, options = {}) {
  return execFileSync('pnpm', ['exec', 'supabase', ...args], { cwd: root, stdio: 'inherit', ...options });
}

function localEnv() {
  console.log('▶ Starting the database (the first run downloads images and takes a few minutes)…');
  let status;
  try {
    supabase(['start']);
    supabase(['migration', 'up', '--local']);
    const out = supabase(['status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    status = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
  } catch (error) {
    fail(`The local database did not start. ${error instanceof Error ? error.message : error}`);
  }
  if (!status.API_URL || !status.ANON_KEY) fail('`supabase status` did not report API_URL and ANON_KEY.');
  return {
    WXT_SUPABASE_URL: status.API_URL,
    WXT_SUPABASE_ANON_KEY: status.ANON_KEY,
    WXT_SUPABASE_REGION: 'local',
    WXT_ADMIN_URL: 'http://localhost:5174',
  };
}

if (!cloud) await startDocker();
const env = { ...process.env, ...(cloud ? {} : localEnv()) };

const children = [
  ['wxt'],
  ['vite', '--config', 'admin/vite.config.ts', '--strictPort'],
].map((args) => spawn('pnpm', ['exec', ...args], { cwd: root, env, stdio: 'inherit' }));

console.log(
  [
    '',
    `▶ Running against the ${cloud ? 'hosted project from .env' : 'local database'}. Press Ctrl+C to stop.`,
    '  Admin Console:   http://localhost:5174',
    ...(cloud
      ? []
      : [
          '  Sign-in emails:  http://127.0.0.1:54324  (the 6-digit code arrives here)',
          '  Database UI:     http://127.0.0.1:54323',
          '  Stop the database too: pnpm db:stop',
        ]),
    '',
  ].join('\n'),
);

// If one server stops, stop the other, so nothing is left running on its port.
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
}
for (const child of children) child.on('exit', (code) => stop(code ?? 0));
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
