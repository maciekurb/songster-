import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const base = process.env.VITE_BASE || './';

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // All static icons & assets in dist/ are already matched once by workbox.globPatterns;
      // keeping includeAssets empty + includeManifestIcons false prevents duplicate precache entries.
      includeAssets: [],
      includeManifestIcons: false,
      manifest: {
        id: base,
        name: 'Songster',
        short_name: 'Songster',
        description: 'Music year-guessing card game: print QR cards or play without them.',
        theme_color: '#07070d',
        background_color: '#07070d',
        display: 'standalone',
        orientation: 'portrait',
        start_url: base,
        scope: base,
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Inline the Workbox runtime so sw.js is a single self-contained file with zero external importScripts.
        inlineWorkboxRuntime: true,
        clientsClaim: true,
        skipWaiting: true,
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,svg,png,ico,ttf,woff2}'],
        globIgnores: ['**/mbdata/**', '**/imdb/**', '**/steam/**'],
        maximumFileSizeToCacheInBytes: 30 * 1024 * 1024,
        ignoreURLParametersMatching: [/.*/],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/\/(mbdata|imdb|steam)\//],
        // Offline MusicBrainz & popularity indexes: fetched on demand, kept indefinitely once cached
        // so the app keeps working even when the hosting server is unreachable.
        runtimeCaching: [
          {
            urlPattern: /\/mbdata\/.*\.json$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'mbdata',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 5000 },
            },
          },
          {
            urlPattern: /\/(imdb|steam)\/.*\.json$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'popularity',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 300 },
            },
          },
        ],
      },
    }),
  ],
  test: { environment: 'node' },
} as any);
