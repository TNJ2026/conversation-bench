import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 6000
  },
  server: {
    host: '127.0.0.1',
    port: 5179,
    strictPort: false
  },
  preview: {
    host: '127.0.0.1',
    port: 4179,
    strictPort: false
  }
});
