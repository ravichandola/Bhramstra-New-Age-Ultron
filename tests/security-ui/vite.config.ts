import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

/** Separate test entrypoint; production sources never import or register this fixture. */
export default defineConfig({
  root: fileURLToPath(new URL('./fixture', import.meta.url)),
  envDir: false,
  plugins: [react(), tailwindcss()],
  server: { host: '127.0.0.1', port: 5192, strictPort: true, cors: false },
});
