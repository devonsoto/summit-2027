import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// `base: './'` keeps asset URLs relative so the static build works from any path.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    // Offline app shell. The service worker precaches the built files and answers navigations with
    // index.html. There are no runtime-caching rules, so nothing from another origin (in particular
    // *.supabase.co) is ever stored in or served from a cache. The manifest is the hand-written
    // public/manifest.webmanifest and the worker is registered from src/pwa.ts.
    VitePWA({
      strategies: 'generateSW',
      registerType: 'prompt',
      injectRegister: false,
      manifest: false,
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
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
