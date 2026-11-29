import { defineConfig } from 'vite';

export default defineConfig({
  // satellite.js ships an optional WASM worker that uses top-level await.
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 3000 },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:8787' },
  },
  preview: {
    proxy: { '/api': 'http://localhost:8787' },
  },
});
