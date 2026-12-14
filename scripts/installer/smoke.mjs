/**
 * End to end check of the release for this computer: serves release/, runs the real install command into a
 * throwaway home folder, talks to the installed native host as Chrome would, and replays one step in the
 * installed Chrome. Build first: node scripts/installer/build.mjs <target>
 *
 * On Windows it installs into the real user profile (Chrome cannot run with a made-up one) and writes
 * registry keys, so it refuses to run outside CI.
 */
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const releaseDir = join(rootDir, 'release');
const windows = process.platform === 'win32';
if (windows && !process.env.CI) throw new Error('On Windows this would replace your own companion. Run it in CI.');
const EXTENSION_ID = 'a'.repeat(32);
const ORIGIN = `chrome-extension://${EXTENSION_ID}`;

const server = createServer((req, res) => {
  if (req.url === '/app') return res.writeHead(200, { 'content-type': 'text/html' }).end('<button>Save</button>');
  const file = join(releaseDir, basename(req.url ?? ''));
  if (!existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;

// Windows finds Chrome's own folders through USERPROFILE, so only macOS and Linux get a throwaway home.
const home = windows ? homedir() : mkdtempSync(join(tmpdir(), 'bhramastra-smoke-'));
const env = { ...process.env, ...(windows ? {} : { HOME: home }), BHRAMASTRA_RELEASE_URL: base, BHRAMASTRA_EXTENSION_ID: EXTENSION_ID };

/** Run a command and collect its output without blocking this process, which is serving the download. */
function run(command, args, input) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { env });
    const out = [];
    const err = [];
    child.stdout.on('data', (c) => out.push(c));
    child.stderr.on('data', (c) => err.push(c));
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? done(Buffer.concat(out)) : fail(new Error(`${command} exited ${code}: ${Buffer.concat(err)}`))));
    child.stdin.end(input);
  });
}

function nativeMessage(payload) {
  const body = Buffer.from(JSON.stringify(payload));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  return Buffer.concat([header, body]);
}

const app = join(home, '.bhramastra', 'app');
try {
  if (windows) await run('powershell', ['-NoProfile', '-Command', `irm ${base}/install.ps1 | iex`]);
  else await run('sh', ['-c', `curl -fsSL ${base}/install.sh | sh -s -- ${EXTENSION_ID}`]);

  const launcher = join(app, windows ? 'bhramastra-native-host.cmd' : 'bhramastra-native-host.sh');
  const reply = await run(windows ? 'cmd' : launcher, windows ? ['/c', launcher] : [], nativeMessage({ action: 'ensure_running', extensionOrigin: ORIGIN }));
  const companion = JSON.parse(reply.subarray(4).toString('utf8'));
  if (!companion.ok) throw new Error(`The native host failed: ${companion.error}`);
  console.log(`Installed, and the companion started on ${companion.baseUrl}`);

  const res = await fetch(`${companion.baseUrl}/v1/replays`, {
    method: 'POST',
    headers: { authorization: `Bearer ${companion.pairingToken}`, 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ session: { origin: base, entryRoute: '/app', targetLabel: 'smoke' }, actions: [], checkpoints: [] }),
  });
  const replay = await res.json();
  if (!replay.passed) throw new Error(`The replay failed: ${JSON.stringify(replay)}`);
  console.log(`Replayed in ${readFileSync(launcher, 'utf8').match(/CHANNEL=.?([a-z]+)/)?.[1]}. Smoke test passed.`);
} finally {
  // The same commands people use. They stop the running companion and run from the download, not from the
  // installed copy, which Windows would not let delete itself.
  if (existsSync(app)) {
    if (windows) await run('powershell', ['-NoProfile', '-Command', `$env:BHRAMASTRA_UNINSTALL='1'; irm ${base}/install.ps1 | iex`]);
    else await run('sh', ['-c', `curl -fsSL ${base}/install.sh | sh -s -- --uninstall`]);
    if (existsSync(app)) throw new Error('Uninstall left the app folder behind.');
    console.log('Uninstalled.');
  }
  server.close();
  if (!windows) rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
