import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: Number(process.env.KLX_UI_PORT) || 5173,
    proxy: {
      '/api': {
        // KLX_API_TARGET: autre backend (ex. serveur jetable des tests vidéo de bout en bout).
        target: process.env.KLX_API_TARGET || 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
});
