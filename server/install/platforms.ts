/**
 * Everything that differs between operating systems, as one object per system. Supporting another system
 * means adding an entry here; the install service does not change.
 */
import { posix, win32 } from 'node:path';
import { posixLauncher, windowsLauncher, type LauncherScript } from './launchers.ts';
import type { InstallerFiles, RunCommand } from './ports.ts';
import { manifestFileRegistrar, registryRegistrar, type HostRegistrar } from './registrars.ts';

export interface PlatformDeps {
  home: string;
  env: Record<string, string | undefined>;
  files: InstallerFiles;
  run: RunCommand;
}

export interface HostPlatform {
  /** ~/.bhramastra: installed app, companion state, saved logins and reports. */
  dataDir: string;
  join: (...parts: string[]) => string;
  nodeFileName: string;
  launcher: LauncherScript;
  registrar(manifestDir: string): HostRegistrar;
  /** Installed browsers Playwright can drive by name, best first. */
  browsers: Array<{ channel: 'chrome' | 'msedge'; paths: string[] }>;
}

function darwin(deps: PlatformDeps): HostPlatform {
  const support = posix.join(deps.home, 'Library/Application Support');
  const apps = ['/Applications', posix.join(deps.home, 'Applications')];
  return {
    dataDir: posix.join(deps.home, '.bhramastra'),
    join: posix.join,
    nodeFileName: 'node',
    launcher: posixLauncher,
    registrar: () =>
      manifestFileRegistrar(
        deps.files,
        ['Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Canary', 'Chromium', 'BraveSoftware/Brave-Browser', 'Microsoft Edge'].map((d) => posix.join(support, d))
      ),
    browsers: [
      { channel: 'chrome', paths: apps.map((a) => `${a}/Google Chrome.app`) },
      { channel: 'msedge', paths: apps.map((a) => `${a}/Microsoft Edge.app`) },
    ],
  };
}

function linux(deps: PlatformDeps): HostPlatform {
  const config = posix.join(deps.home, '.config');
  return {
    dataDir: posix.join(deps.home, '.bhramastra'),
    join: posix.join,
    nodeFileName: 'node',
    launcher: posixLauncher,
    registrar: () =>
      manifestFileRegistrar(
        deps.files,
        ['google-chrome', 'chromium', 'BraveSoftware/Brave-Browser', 'microsoft-edge'].map((d) => posix.join(config, d))
      ),
    browsers: [
      { channel: 'chrome', paths: ['/opt/google/chrome/chrome'] },
      { channel: 'msedge', paths: ['/opt/microsoft/msedge/msedge'] },
    ],
  };
}

function windows(deps: PlatformDeps): HostPlatform {
  const roots = [deps.env.PROGRAMFILES, deps.env['PROGRAMFILES(X86)'], deps.env.LOCALAPPDATA].filter((r): r is string => Boolean(r));
  return {
    dataDir: win32.join(deps.home, '.bhramastra'),
    join: win32.join,
    nodeFileName: 'node.exe',
    launcher: windowsLauncher,
    registrar: (manifestDir) => registryRegistrar(deps.files, deps.run, manifestDir),
    browsers: [
      { channel: 'chrome', paths: roots.map((r) => win32.join(r, 'Google\\Chrome\\Application\\chrome.exe')) },
      { channel: 'msedge', paths: roots.map((r) => win32.join(r, 'Microsoft\\Edge\\Application\\msedge.exe')) },
    ],
  };
}

const PLATFORMS: Partial<Record<NodeJS.Platform, (deps: PlatformDeps) => HostPlatform>> = { darwin, linux, win32: windows };

export function platformFor(os: NodeJS.Platform, deps: PlatformDeps): HostPlatform {
  const build = PLATFORMS[os];
  if (!build) throw new Error(`The companion installer does not support ${os}.`);
  return build(deps);
}
