import type { Plugin } from 'vite';

/**
 * The Functional tests page and its runner exist only under `pnpm admin:dev`. This build plugin fails
 * `pnpm admin:build` if any of it reaches dist-admin: its modules, its URL prefix or its token's meta name.
 */
export const DEV_ONLY_MODULES = ['/web/src/features/functional-tests/', '/web/src/infrastructure/functional/', '/web/src/domain/functionalTests.ts', '/web/dev-runner/'];
export const DEV_ONLY_MARKERS = ['/__functional', 'bhramastra-functional-token'];

type BundleItem = { type: 'chunk'; fileName: string; code: string; moduleIds: readonly string[] } | { type: 'asset'; fileName: string; source: string | Uint8Array };

/** What in a bundle should not be there, as `file: reason` lines. Pure, for tests. */
export function devOnlyLeaks(bundle: Record<string, BundleItem>): string[] {
  const leaks: string[] = [];
  for (const item of Object.values(bundle)) {
    const text = item.type === 'chunk' ? item.code : typeof item.source === 'string' ? item.source : '';
    if (item.type === 'chunk') {
      for (const id of item.moduleIds) {
        const path = id.split('\\').join('/');
        if (DEV_ONLY_MODULES.some((m) => path.includes(m))) leaks.push(`${item.fileName}: includes ${path}`);
      }
    }
    for (const marker of DEV_ONLY_MARKERS) {
      if (text.includes(marker)) leaks.push(`${item.fileName}: contains "${marker}"`);
    }
  }
  return leaks;
}

export function devOnlyGuard(): Plugin {
  return {
    name: 'bhramastra-dev-only-guard',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const leaks = devOnlyLeaks(bundle as unknown as Record<string, BundleItem>);
      if (leaks.length) {
        this.error(`The dev-only Functional tests runner reached the build. Gate it on import.meta.env.DEV.\n${leaks.join('\n')}`);
      }
    },
  };
}
