import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildWrapper, parseInstallArgs, readWrapperOrigins, resolveOrigins } from './nativeHostWrapper.mjs';

const HOST_NAME = 'com.bhramastra.companion';
const USAGE = `Usage: pnpm run companion:install-host -- <32-letter-extension-id> [--add-origin <address>]... [--allow-origin <address>]... [--clear-allowed-origins]
  --add-origin <address>      also let the companion test this address; addresses allowed earlier stay (repeatable, or comma separated)
  --allow-origin <address>    replace every allowed address with just these (repeatable, or comma separated)
  --clear-allowed-origins     remove every address allowed by an earlier install
  With none of these options, addresses allowed by an earlier install are kept.`;

function getTargetNativeHostDirs() {
  const home = os.homedir();
  if (process.platform === 'darwin') {
    return [
      path.join(home, 'Library/Application Support/Google/Chrome/NativeMessagingHosts'),
      path.join(home, 'Library/Application Support/Google/Chrome Beta/NativeMessagingHosts'),
      path.join(home, 'Library/Application Support/Google/Chrome Canary/NativeMessagingHosts'),
      path.join(home, 'Library/Application Support/Chromium/NativeMessagingHosts'),
      path.join(home, 'Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts'),
      path.join(home, 'Library/Application Support/Microsoft Edge/NativeMessagingHosts'),
    ];
  }
  return [
    path.join(home, '.config/google-chrome/NativeMessagingHosts'),
    path.join(home, '.config/chromium/NativeMessagingHosts'),
    path.join(home, '.config/BraveSoftware/Brave-Browser/NativeMessagingHosts'),
  ];
}

async function main() {
  let parsed;
  try {
    parsed = parseInstallArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  const { extensionId } = parsed;

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const distServerDir = path.join(rootDir, 'dist-server');
  const nativeHostJs = path.join(distServerDir, 'nativeHost.mjs');
  const wrapperPath = path.join(distServerDir, 'bhramastra-native-host.sh');

  await fs.mkdir(distServerDir, { recursive: true });
  // No flag: keep the origins an earlier install allowed. --clear-allowed-origins removes them.
  const existing = await fs.readFile(wrapperPath, 'utf8').catch(() => '');
  const allowOrigins = resolveOrigins(parsed, readWrapperOrigins(existing));
  const wrapperContent = buildWrapper({ nodePath: process.execPath, nativeHostPath: nativeHostJs, allowOrigins });
  await fs.writeFile(wrapperPath, wrapperContent, { encoding: 'utf8', mode: 0o755 });
  await fs.chmod(wrapperPath, 0o755);

  const manifest = {
    name: HOST_NAME,
    description: 'Bhramastra Playwright Deep Scan companion auto-launcher',
    path: wrapperPath,
    type: 'stdio',
    allowed_origins: [`chrome-extension://${extensionId}/`],
  };

  const candidateDirs = getTargetNativeHostDirs();
  const installedPaths = [];

  for (const dir of candidateDirs) {
    const parent = path.dirname(dir);
    try {
      await fs.access(parent);
    } catch {
      if (dir !== candidateDirs[0]) continue;
    }
    await fs.mkdir(dir, { recursive: true });
    const manifestPath = path.join(dir, `${HOST_NAME}.json`);
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
    installedPaths.push(manifestPath);
  }

  console.log(`Installed Bhramastra native host for chrome-extension://${extensionId}/`);
  for (const filePath of installedPaths) {
    console.log(`  - ${filePath}`);
  }
  console.log(
    allowOrigins.length > 0
      ? `Companion may test: local addresses and ${allowOrigins.join(', ')}`
      : 'Companion may test: local addresses only (add more with --add-origin <address>)'
  );
  console.log('Stop a companion that is already running so the next one starts with these settings.');
}

void main();
