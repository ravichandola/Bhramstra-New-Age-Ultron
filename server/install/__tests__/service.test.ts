import { describe, expect, it, vi } from 'vitest';

import { parseArgs } from '../args.ts';
import { posixLauncher, windowsLauncher } from '../launchers.ts';
import { platformFor } from '../platforms.ts';
import type { InstallerFiles, RunCommand } from '../ports.ts';
import { install, uninstall, type InstallServiceDeps } from '../service.ts';

const ID = 'abcdefghijklmnopabcdefghijklmnop';

function memoryFiles(existing: string[] = []) {
  const written = new Map<string, string>(existing.map((path) => [path, '']));
  const removed: string[] = [];
  const copied: Array<[string, string]> = [];
  const files: InstallerFiles = {
    read: async (path) => written.get(path) ?? null,
    exists: async (path) => written.has(path),
    write: async (path, content) => void written.set(path, content),
    copyDir: async (from, to) => void copied.push([from, to]),
    remove: async (path) => {
      removed.push(path);
      for (const key of [...written.keys()]) if (key === path || key.startsWith(`${path}/`) || key.startsWith(`${path}\\`)) written.delete(key);
    },
  };
  return { files, written, removed, copied };
}

function setup(os: NodeJS.Platform, existing: string[], home = '/home/u', env: Record<string, string> = {}) {
  const memory = memoryFiles(existing);
  const run = vi.fn<RunCommand>(async () => ({ code: 0, stdout: '' }));
  const stopRunningCompanion = vi.fn(async () => {});
  const deps: InstallServiceDeps = {
    platform: platformFor(os, { home, env, files: memory.files, run }),
    files: memory.files,
    stopRunningCompanion,
    checkout: { nodePath: '/usr/bin/node', serverDir: '/repo/dist-server' },
  };
  return { ...memory, run, deps, stopRunningCompanion };
}

const MAC_CHROME = '/Applications/Google Chrome.app';
const MAC_MANIFEST = '/Users/u/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.bhramastra.companion.json';
const MAC_LAUNCHER = '/Users/u/.bhramastra/app/bhramastra-native-host.sh';

describe('packaged install on macOS', () => {
  it('copies the payload, points the launcher at the bundled Node and registers the extension', async () => {
    const t = setup('darwin', [MAC_CHROME], '/Users/u');
    const result = await install(parseArgs([ID, '--payload', '/tmp/pkg']), t.deps);

    expect(t.stopRunningCompanion).toHaveBeenCalled();
    expect(t.copied).toEqual([['/tmp/pkg', '/Users/u/.bhramastra/app']]);
    expect(t.written.get(MAC_LAUNCHER)).toContain("exec '/Users/u/.bhramastra/app/node' '/Users/u/.bhramastra/app/server/nativeHost.mjs'");
    expect(t.written.get(MAC_LAUNCHER)).toContain("export BHRAMASTRA_BROWSER_CHANNEL='chrome'");
    expect(JSON.parse(t.written.get(MAC_MANIFEST)!)).toMatchObject({ path: MAC_LAUNCHER, allowed_origins: [`chrome-extension://${ID}/`] });
    // Browsers that are not installed get no manifest.
    expect(result.registered).toEqual([MAC_MANIFEST]);
  });

  it('uses Edge when Chrome is missing, and refuses when neither is there', async () => {
    const edge = setup('darwin', ['/Applications/Microsoft Edge.app'], '/Users/u');
    expect((await install(parseArgs([ID, '--payload', '/tmp/pkg']), edge.deps)).browserChannel).toBe('msedge');

    const none = setup('darwin', [], '/Users/u');
    await expect(install(parseArgs([ID, '--payload', '/tmp/pkg']), none.deps)).rejects.toThrow('Install Google Chrome');
    expect(none.written.size).toBe(0);
    expect(none.stopRunningCompanion).not.toHaveBeenCalled();
  });

  it('keeps the addresses an earlier install allowed', async () => {
    const t = setup('darwin', [MAC_CHROME], '/Users/u');
    await install(parseArgs([ID, '--payload', '/tmp/pkg', '--add-origin', 'https://a.test']), t.deps);
    const again = await install(parseArgs([ID, '--payload', '/tmp/pkg']), t.deps);
    expect(again.allowOrigins).toEqual(['https://a.test']);
  });
});

describe('checkout install', () => {
  it('runs the built files with the current Node and leaves the browser to Playwright', async () => {
    const t = setup('linux', []);
    await install(parseArgs([ID]), t.deps);
    const launcher = t.written.get('/repo/dist-server/bhramastra-native-host.sh')!;
    expect(launcher).toContain("exec '/usr/bin/node' '/repo/dist-server/nativeHost.mjs'");
    expect(launcher).not.toContain('BROWSER_CHANNEL');
    expect(t.copied).toEqual([]);
  });
});

describe('Windows', () => {
  const env = { PROGRAMFILES: 'C:\\Program Files' };
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

  it('writes a .cmd launcher and a registry key per browser', async () => {
    const t = setup('win32', [chrome], 'C:\\Users\\u', env);
    await install(parseArgs([ID, '--payload', 'C:\\tmp\\pkg']), t.deps);

    expect(t.written.get('C:\\Users\\u\\.bhramastra\\app\\bhramastra-native-host.cmd')).toContain('"C:\\Users\\u\\.bhramastra\\app\\node.exe"');
    expect(t.run).toHaveBeenCalledWith('reg', [
      'add', 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.bhramastra.companion',
      '/ve', '/t', 'REG_SZ', '/d', 'C:\\Users\\u\\.bhramastra\\app\\com.bhramastra.companion.json', '/f',
    ]);
  });

  it('fails when the registry cannot be written', async () => {
    const t = setup('win32', [chrome], 'C:\\Users\\u', env);
    t.run.mockResolvedValue({ code: 1, stdout: '' });
    await expect(install(parseArgs([ID, '--payload', 'C:\\tmp\\pkg']), t.deps)).rejects.toThrow('registry key');
  });
});

describe('uninstall', () => {
  it('removes the app and manifests but keeps saved data unless purged', async () => {
    const t = setup('darwin', [MAC_CHROME], '/Users/u');
    await install(parseArgs([ID, '--payload', '/tmp/pkg']), t.deps);
    await uninstall(parseArgs(['uninstall']), t.deps);
    expect(t.written.has(MAC_MANIFEST)).toBe(false);
    expect(t.removed).toContain('/Users/u/.bhramastra/app');
    expect(t.removed).not.toContain('/Users/u/.bhramastra');

    await uninstall(parseArgs(['uninstall', '--purge']), t.deps);
    expect(t.removed).toContain('/Users/u/.bhramastra');
  });
});

describe('launcher scripts', () => {
  const settings = { nodePath: '/a b/node', hostScript: "/it's/host.mjs", allowOrigins: ['https://a.test', 'https://b.test'] };

  it('quotes paths for the shell and reads its own origins back', () => {
    const script = posixLauncher.build(settings);
    expect(script).toContain("exec '/a b/node' '/it'\\''s/host.mjs'");
    expect(posixLauncher.readOrigins(script)).toEqual(settings.allowOrigins);
    expect(posixLauncher.readOrigins('#!/bin/sh\nexport BHRAMASTRA_ALLOWED_ORIGIN="https://a.test"\n')).toEqual(['https://a.test']);
    expect(posixLauncher.readOrigins('')).toEqual([]);
  });

  it('does the same for Windows', () => {
    expect(windowsLauncher.readOrigins(windowsLauncher.build(settings))).toEqual(settings.allowOrigins);
  });
});

describe('unsupported systems', () => {
  it('says so', () => {
    expect(() => setup('aix', [])).toThrow('does not support aix');
  });
});
