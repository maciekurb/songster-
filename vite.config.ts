import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Songster',
        short_name: 'Songster',
        description: 'Music year-guessing card game: print QR cards or play without them.',
        theme_color: '#07070d',
        background_color: '#07070d',
        display: 'standalone',
        orientation: 'portrait',
        start_url: './',
        scope: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ttf,woff2}'],
        maximumFileSizeToCacheInBytes: 30 * 1024 * 1024,
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/\/(mbdata|imdb|steam)\//],
        // Offline MusicBrainz index: fetched on demand, kept once loaded.
        runtimeCaching: [
          {
            urlPattern: /\/mbdata\/.*\.json$/,
            handler: 'CacheFirst',
            options: { cacheName: 'mbdata', expiration: { maxEntries: 5000 } },
          },
          // Offline popularity indexes (IMDb votes, Steam owners): small shards, refreshed weekly.
          {
            urlPattern: /\/(imdb|steam)\/.*\.json$/,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'popularity', expiration: { maxEntries: 300, maxAgeSeconds: 7 * 86400 } },
          },
        ],
      },
    }),
  ],
  test: { environment: 'node' },
} as any);
