// Visual regression screenshots of the Admin Console and the side panel, run in the official Playwright Docker
// image so the pixels are the same on a Mac, on Linux and in CI (fonts and rendering differ between systems).
//
//   pnpm test:visual            compare with the committed screenshots in e2e-visual/__screenshots__
//   pnpm test:visual:update     write new screenshots after an intended UI change, then commit them
//
// Needs Docker and the local Supabase (`pnpm db:start`): the signed-in Admin Console pages show real data.
// Extra arguments go to Playwright, for example `pnpm test:visual -- admin` or `-- --grep "matrix"`.
// Steps: write .env.e2e, build the extension and the Admin Console in mode e2e on this machine (plain JS and CSS
// output), then run Playwright in the container against those builds. Set VISUAL_SKIP_BUILD=1 to reuse the builds.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2).filter((a) => a !== '--');
const update = args.includes('--update');
const extra = args.filter((a) => a !== '--update');

const run = (cmd, cmdArgs) => execFileSync(cmd, cmdArgs, { cwd: root, stdio: 'inherit' });

if (!process.env.VISUAL_SKIP_BUILD) {
  run('node', ['scripts/e2e-env.mjs']);
  run('pnpm', ['exec', 'wxt', 'build', '--mode', 'e2e']);
  run('pnpm', ['exec', 'vite', 'build', '--config', 'admin/vite.config.ts', '--mode', 'e2e', '--outDir', `${root}/dist-admin-e2e`, '--emptyOutDir']);
}

const version = JSON.parse(readFileSync(new URL('../node_modules/@playwright/test/package.json', import.meta.url), 'utf8')).version;
const image = `mcr.microsoft.com/playwright:v${version}-noble`;

const env = readFileSync(new URL('../.env.e2e', import.meta.url), 'utf8');
const apiPort = new URL(/^WXT_SUPABASE_URL=(.*)$/m.exec(env)?.[1]?.trim() ?? 'http://127.0.0.1:54321').port || '80';
const mailpitPort = new URL(process.env.E2E_MAILPIT_URL ?? 'http://127.0.0.1:54324').port;

const linux = process.platform === 'linux';
// Always x86-64, like the CI runner: Chromium can draw text a pixel differently on Arm (Apple Silicon).
const docker = ['run', '--rm', '--init', '--ipc=host', '--platform', 'linux/amd64', '-v', `${root}:/work`, '-w', '/work', '-e', 'BHRAMASTRA_VISUAL_DOCKER=1', '-e', 'HOME=/tmp'];
for (const name of ['CI', 'E2E_MAILPIT_URL']) if (process.env[name]) docker.push('-e', name);
// Linux: share the host network, and write files as the current user. Elsewhere Docker runs in a VM, so forward
// the local Supabase ports from inside the container to the host.
if (linux) docker.push('--network', 'host', '--user', `${process.getuid()}:${process.getgid()}`);
else docker.push('--add-host', 'host.docker.internal:host-gateway');

const playwright = ['node', 'node_modules/@playwright/test/cli.js', 'test', '-c', 'playwright.visual.config.ts', ...(update ? ['--update-snapshots=changed'] : []), ...extra]
  .map((a) => `'${a.replace(/'/g, `'\\''`)}'`)
  .join(' ');
const forward = linux ? '' : `node scripts/tcp-forward.mjs host.docker.internal ${apiPort} ${mailpitPort} & `;

console.log(`Running the visual tests in ${image}`);
const result = spawnSync('docker', [...docker, image, 'bash', '-c', `${forward}${playwright}`], { cwd: root, stdio: 'inherit' });
process.exit(result.status ?? 1);
