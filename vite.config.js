import { defineConfig } from 'vite';

// base './' makes every asset URL relative, so the build works from any sub-path:
// https://<user>.github.io/<repo>/ as well as a custom domain or a local server.
// Override with BASE_PATH=/qr-studio/ if you prefer absolute paths.
export default defineConfig({
  base: process.env.BASE_PATH || './',
  build: { target: 'es2020', sourcemap: false, chunkSizeWarningLimit: 600 },
  worker: { format: 'es' },
  server: { host: true },
});
