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
});
