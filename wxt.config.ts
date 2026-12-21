import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';
import { consoleBridgeMatch, consoleBridgeOrigin } from './src/apiWorkbench/consoleBridgeOrigin';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: () => {
    const origin = consoleBridgeOrigin(import.meta.env.WXT_ADMIN_URL, import.meta.env.WXT_WORKBENCH_BRIDGE);
    return {
      name: 'Bhramastra',
      description:
        'Record user sessions, timings, checkpoints, and coverage gaps in a Chrome Side Panel.',
      // The version comes from package.json. 116 is the first Chrome with everything the side panel uses.
      minimum_chrome_version: '116',
      permissions: ['sidePanel', 'storage', 'unlimitedStorage', 'downloads', 'tabs', 'scripting', 'webNavigation', 'webRequest', 'nativeMessaging', 'debugger', 'identity'],
      host_permissions: ['http://*/*', 'https://*/*'],
      ...(origin ? { externally_connectable: { matches: [consoleBridgeMatch(origin)] } } : {}),
      icons: {
        16: 'icons/icon-16.png',
        32: 'icons/icon-32.png',
        48: 'icons/icon-48.png',
        128: 'icons/icon-128.png',
      },
      action: {
        default_title: 'Open Bhramastra',
        default_icon: {
          16: 'icons/icon-16.png',
          32: 'icons/icon-32.png',
          48: 'icons/icon-48.png',
          128: 'icons/icon-128.png',
        },
      },
      side_panel: {
        default_path: 'sidepanel.html',
      },
    };
  },
});
