import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// `base: './'` keeps asset URLs relative so the static build works from any path.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    // Offline app shell. The service worker precaches the built files and answers navigations with
    // index.html. The one runtime-caching rule is for this site's own sync code chunk, which is left
    // out of the precache (local-only users never download it) and cached the first time a page
    // actually loads it. Nothing from another origin (in particular *.supabase.co) is ever stored in
    // or served from a cache. The manifest is the hand-written public/manifest.webmanifest and the
    // worker is registered from src/pwa.ts.
    VitePWA({
      strategies: 'generateSW',
      registerType: 'prompt',
      injectRegister: false,
      manifest: false,
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        globIgnores: ['**/syncRuntime-*.js'],
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && /\/assets\/syncRuntime-[^/]+\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'summit-sync-code', expiration: { maxEntries: 2 } },
          },
        ],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
