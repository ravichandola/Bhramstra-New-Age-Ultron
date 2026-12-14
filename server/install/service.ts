/** Install and uninstall the companion. Knows the order of steps; platforms and ports do the work. */
import { resolveOrigins, type InstallArgs } from './args.ts';
import type { HostPlatform } from './platforms.ts';
import type { InstallerFiles } from './ports.ts';
import { buildHostManifest } from './registrars.ts';

export interface InstallServiceDeps {
  platform: HostPlatform;
  files: InstallerFiles;
  /** Stop a companion left running by an earlier install, so its files can be replaced. */
  stopRunningCompanion: () => Promise<void>;
  /** Used when there is no payload: run from a repository checkout. */
  checkout: { nodePath: string; serverDir: string };
}

export interface InstallResult {
  registered: string[];
  allowOrigins: string[];
  browserChannel?: string;
}

async function installedBrowser({ platform, files }: InstallServiceDeps): Promise<'chrome' | 'msedge' | undefined> {
  for (const browser of platform.browsers) {
    for (const path of browser.paths) if (await files.exists(path)) return browser.channel;
  }
  return undefined;
}

export async function install(args: InstallArgs, deps: InstallServiceDeps): Promise<InstallResult> {
  const { platform, files } = deps;
  const { join } = platform;
  const packaged = Boolean(args.payloadDir);
  const appDir = join(platform.dataDir, 'app');

  // A packaged install has no Playwright browser download, so it must drive one that is already installed.
  const browserChannel = packaged ? await installedBrowser(deps) : undefined;
  if (packaged && !browserChannel) {
    throw new Error('Install Google Chrome (or Microsoft Edge) first, then run this command again.');
  }

  const hostDir = packaged ? appDir : deps.checkout.serverDir;
  const launcherPath = join(hostDir, platform.launcher.fileName);
  const earlier = (await files.read(launcherPath)) ?? '';
  const allowOrigins = resolveOrigins(args, platform.launcher.readOrigins(earlier));

  await deps.stopRunningCompanion();
  if (args.payloadDir) {
    await files.remove(appDir);
    await files.copyDir(args.payloadDir, appDir);
  }

  await files.write(
    launcherPath,
    platform.launcher.build({
      nodePath: packaged ? join(appDir, platform.nodeFileName) : deps.checkout.nodePath,
      hostScript: packaged ? join(appDir, 'server', 'nativeHost.mjs') : join(deps.checkout.serverDir, 'nativeHost.mjs'),
      allowOrigins,
      ...(browserChannel ? { browserChannel } : {}),
    }),
    0o755
  );
  const registered = await platform.registrar(hostDir).register(buildHostManifest(launcherPath, args.extensionIds));
  return { registered, allowOrigins, ...(browserChannel ? { browserChannel } : {}) };
}

export async function uninstall(args: InstallArgs, deps: InstallServiceDeps): Promise<void> {
  const { platform, files } = deps;
  const appDir = platform.join(platform.dataDir, 'app');
  await deps.stopRunningCompanion();
  await platform.registrar(appDir).unregister();
  await files.remove(args.purge ? platform.dataDir : appDir);
}
