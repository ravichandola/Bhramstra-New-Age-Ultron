/** Entry point of the installer: wires the real file system and processes to the install service. */
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { stopCompanion } from '../scan/companionProcess.ts';
import { parseArgs, USAGE } from './args.ts';
import { platformFor } from './platforms.ts';
import type { InstallerFiles, RunCommand } from './ports.ts';
import { install, uninstall, type InstallServiceDeps } from './service.ts';

const files: InstallerFiles = {
  read: (file) => fs.readFile(file, 'utf8').catch(() => null),
  exists: (file) => fs.access(file, constants.F_OK).then(() => true, () => false),
  async write(file, content, mode) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content, { encoding: 'utf8', ...(mode ? { mode } : {}) });
    if (mode) await fs.chmod(file, mode);
  },
  copyDir: (from, to) => fs.cp(from, to, { recursive: true, verbatimSymlinks: true }),
  remove: (file) => fs.rm(file, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }),
};

const run: RunCommand = (command, args) =>
  new Promise((resolve) => {
    execFile(command, args, (error, stdout) => resolve({ code: error ? 1 : 0, stdout }));
  });

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const platform = platformFor(process.platform, { home: os.homedir(), env: process.env, files, run });
  const deps: InstallServiceDeps = {
    platform,
    files,
    checkout: { nodePath: process.execPath, serverDir: path.dirname(fileURLToPath(import.meta.url)) },
    async stopRunningCompanion() {
      const state = await files.read(platform.join(platform.dataDir, 'companion-state.json'));
      if (!state) return;
      try {
        await stopCompanion((JSON.parse(state) as { pid: number }).pid);
      } catch {
        // An unreadable state file means there is nothing to stop.
      }
    },
  };

  if (args.command === 'uninstall') {
    await uninstall(args, deps);
    console.log('Bhramastra companion removed.');
    return;
  }

  const result = await install(args, deps);
  console.log('Bhramastra companion installed. Go back to Chrome: the panel connects on its own.');
  for (const entry of result.registered) console.log(`  - ${entry}`);
  console.log(
    result.allowOrigins.length > 0
      ? `Companion may test: local addresses and ${result.allowOrigins.join(', ')}`
      : 'Companion may test: local addresses, plus any you allow in the panel.'
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  console.error(USAGE);
  process.exitCode = 1;
});
