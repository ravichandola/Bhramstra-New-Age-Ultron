import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

/**
 * The Admin Console: a separate web app for workspace owners and admins. It reads the same .env as the
 * extension (WXT_SUPABASE_URL and WXT_SUPABASE_ANON_KEY), so one Supabase project serves both.
 */
export default defineConfig({
  root,
  envDir: fileURLToPath(new URL('..', import.meta.url)),
  envPrefix: 'WXT_',
  plugins: [react()],
  server: { port: 5174, strictPort: true },
  preview: { port: 5174, strictPort: true },
  build: { outDir: fileURLToPath(new URL('../dist-admin', import.meta.url)), emptyOutDir: true },
});
