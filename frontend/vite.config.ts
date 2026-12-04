import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: false,
    // Same-origin in development: no CORS to configure here, and none to
    // forget in production.
    proxy: {
      '/api': {
        // Dev only. In production both are served from one origin.
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
  // `npm run preview -- --host`: the built app (with the installable-app
  // pieces) on this PC's network address, for trying it on a phone on the
  // same Wi-Fi. Same /api proxy as development.
  preview: {
    port: 4173,
    proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: true },
    },
  },
});
