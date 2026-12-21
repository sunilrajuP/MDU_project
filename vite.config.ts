
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vite';

// `vite --mode offline` (npm run dev:offline) turns the dev server's HMR websocket off. Vite's dev client calls
// location.reload() whenever that socket drops and reconnects, which is exactly what going offline and back online
// (or a flaky dev tunnel) does. Production builds contain no such client.
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),

    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      // 'prompt': a new worker waits until the surveyor accepts (see src/pwa). Registration is done in src/pwa, gated by VITE_DISABLE_SW.
      registerType: 'prompt',
      injectRegister: false,

      manifest: {
        name: 'MDU Fibre Survey',
        short_name: 'MDU Survey',
        description: 'MDU Fibre Site Survey and Design',
        display: 'standalone',
        start_url: '/',
        theme_color: '#0b5394',
        background_color: '#ffffff',

        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
        ],
      },

      // Custom worker in src/sw.ts: precache + navigation fallback + tile and API runtime caching.
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,webmanifest}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
    }),
  ],

  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },

server: {
  hmr: mode === 'offline' ? false : undefined,
  proxy: {
    '/api': {
      target: 'https://g1v28jg8-5204.inc1.devtunnels.ms/',
      changeOrigin: true,
      secure: true,
    },
  },
},
}));
