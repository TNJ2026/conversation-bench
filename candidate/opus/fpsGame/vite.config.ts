import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 7000,
    sourcemap: false,
  },
  server: { strictPort: true },
  preview: { strictPort: true },
});
