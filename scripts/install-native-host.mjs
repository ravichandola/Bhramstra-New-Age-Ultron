import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST_NAME = 'com.bhramastra.companion';

function getTargetNativeHostDirs(): string[] {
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

async function main(): Promise<void> {
  const rawArg = process.argv.slice(2).find((arg) => arg && arg !== '--');
  const extensionId = rawArg?.trim();
  if (!extensionId || !/^[a-p]{32}$/.test(extensionId)) {
    console.error(
      'Usage: pnpm run companion:install-host -- <32-char-chrome-extension-id>'
    );
    process.exitCode = 1;
    return;
  }

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const distServerDir = path.join(rootDir, 'dist-server');
  const nativeHostJs = path.join(distServerDir, 'nativeHost.mjs');
  const wrapperPath = path.join(distServerDir, 'bhramastra-native-host.sh');

  await fs.mkdir(distServerDir, { recursive: true });
  const wrapperContent = `#!/bin/sh\nexec "${process.execPath}" "${nativeHostJs}" "$@"\n`;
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
  const installedPaths: string[] = [];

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
}

void main();
