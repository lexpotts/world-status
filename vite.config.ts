import { defineConfig } from 'vite';
// @ts-ignore: plain JS, shared with the tests
import { localAdmin } from './scripts/local-admin.mjs';

export default defineConfig({
  plugins: [localAdmin()],
  // satellite.js ships an optional WASM worker that uses top-level await.
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 3000,
    // Two pages: the map and the server management page.
    rollupOptions: { input: { main: 'index.html', admin: 'admin.html' } },
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
  preview: {
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
});
