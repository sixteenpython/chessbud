import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'icon.svg',
        'stockfish/stockfish-19-lite-single.js',
        'stockfish/stockfish-19-lite-single.wasm',
        'stockfish/Copying.txt',
      ],
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,wasm,txt}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
      manifest: {
        name: 'ChessBud — Offline Voice Chess',
        short_name: 'ChessBud',
        description: 'Hands-free audio-only chess companion powered by offline Stockfish 19.',
        theme_color: '#0b0f17',
        background_color: '#0b0f17',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          {
            src: '/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
  },
});
