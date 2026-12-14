import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { contentSecurityPolicy } from './csp';

const root = fileURLToPath(new URL('.', import.meta.url));
const envDir = fileURLToPath(new URL('..', import.meta.url));

/**
 * Writes the Content-Security-Policy into the built index.html, with the exact Supabase address the build was
 * made for, so the policy is as strict as it can be on any static host. Not used by `pnpm admin:dev`, whose
 * hot reload needs inline scripts. The host adds the header-only rules (frame-ancestors and the rest; see
 * vercel.json and netlify.toml).
 */
function cspMeta(): Plugin {
  let policy = '';
  return {
    name: 'bhramastra-admin-csp',
    apply: 'build',
    configResolved(config) {
      const env = loadEnv(config.mode, envDir, 'WXT_');
      policy = contentSecurityPolicy(env.WXT_SUPABASE_URL);
    },
    transformIndexHtml: {
      order: 'post',
      handler: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`),
    },
  };
}

/**
 * The Admin Console: a separate web app for workspace owners and admins. It reads the same .env as the
 * extension (WXT_SUPABASE_URL and WXT_SUPABASE_ANON_KEY), so one Supabase project serves both. On a host,
 * set the same names as environment variables; see docs/admin-console.md.
 */
export default defineConfig({
  root,
  envDir,
  envPrefix: 'WXT_',
  plugins: [react(), tailwindcss(), cspMeta()],
  server: { port: 5174, strictPort: true },
  preview: { port: 5174, strictPort: true },
  build: { outDir: fileURLToPath(new URL('../dist-admin', import.meta.url)), emptyOutDir: true },
});
