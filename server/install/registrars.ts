/**
 * How a browser is told about the native host. macOS and Linux read a JSON file from a folder per browser;
 * Windows reads a registry key that points at the file.
 */
import { posix, win32 } from 'node:path';
import type { InstallerFiles, RunCommand } from './ports.ts';

export const NATIVE_HOST_NAME = 'com.bhramastra.companion';

export interface HostManifest {
  name: string;
  description: string;
  path: string;
  type: 'stdio';
  allowed_origins: string[];
}

export function buildHostManifest(launcherPath: string, extensionIds: string[]): HostManifest {
  return {
    name: NATIVE_HOST_NAME,
    description: 'Bhramastra Playwright companion launcher',
    path: launcherPath,
    type: 'stdio',
    allowed_origins: extensionIds.map((id) => `chrome-extension://${id}/`),
  };
}

export interface HostRegistrar {
  /** Returns what was written, for the person to see. */
  register(manifest: HostManifest): Promise<string[]>;
  unregister(): Promise<void>;
}

/** macOS and Linux. `browserDirs` are the browsers' data folders; the first one is always registered. */
export function manifestFileRegistrar(files: InstallerFiles, browserDirs: string[]): HostRegistrar {
  const manifestPath = (dir: string) => posix.join(dir, 'NativeMessagingHosts', `${NATIVE_HOST_NAME}.json`);
  return {
    async register(manifest) {
      const written: string[] = [];
      for (const [index, dir] of browserDirs.entries()) {
        if (index > 0 && !(await files.exists(dir))) continue;
        await files.write(manifestPath(dir), JSON.stringify(manifest, null, 2));
        written.push(manifestPath(dir));
      }
      return written;
    },
    async unregister() {
      for (const dir of browserDirs) await files.remove(manifestPath(dir));
    },
  };
}

const REGISTRY_ROOTS = [
  'HKCU\\Software\\Google\\Chrome',
  'HKCU\\Software\\Chromium',
  'HKCU\\Software\\Microsoft\\Edge',
];

/** Windows: one manifest file in `manifestDir`, named by a registry value per browser. */
export function registryRegistrar(files: InstallerFiles, run: RunCommand, manifestDir: string): HostRegistrar {
  const manifestPath = win32.join(manifestDir, `${NATIVE_HOST_NAME}.json`);
  const keys = REGISTRY_ROOTS.map((root) => `${root}\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`);
  return {
    async register(manifest) {
      await files.write(manifestPath, JSON.stringify(manifest, null, 2));
      for (const key of keys) {
        const { code } = await run('reg', ['add', key, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f']);
        if (code !== 0) throw new Error(`Could not write the registry key ${key}.`);
      }
      return [manifestPath, ...keys];
    },
    async unregister() {
      // A key that is already gone makes reg exit with an error, which is fine here.
      for (const key of keys) await run('reg', ['delete', key, '/f']);
      await files.remove(manifestPath);
    },
  };
}
