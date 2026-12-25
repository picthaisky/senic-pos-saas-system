import { readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { loadEnv, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

/** The font's licence (SIL OFL 1.1) asks that its text goes wherever the font goes. */
function fontLicence(): Plugin {
  return {
    name: 'font-licence',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'licenses/noto-sans-thai-looped-OFL.txt',
        source: readFileSync('node_modules/@fontsource-variable/noto-sans-thai-looped/LICENSE'),
      })
    },
  }
}

/** The same as in index.html. Shown in search results and when a browser asks whether to install. */
const DESCRIPTION =
  'ระบบขายหน้าร้าน: ขาย รับชำระเงิน พิมพ์ใบเสร็จ ดูยอดขายและสต็อก ขายเงินสดต่อได้เมื่อไม่มีอินเทอร์เน็ต'

/** Pictures of the app for that question. e2e-mock/app-pictures.spec.ts makes them. */
const SCREENSHOTS = [
  { file: 'till-phone', sizes: '824x1830', form_factor: 'narrow', label: 'ขายหน้าร้าน' },
  { file: 'dashboard-phone', sizes: '824x1830', form_factor: 'narrow', label: 'แดชบอร์ด' },
  { file: 'orders-phone', sizes: '824x1830', form_factor: 'narrow', label: 'ประวัติการขาย' },
  { file: 'till-wide', sizes: '1280x800', form_factor: 'wide', label: 'ขายหน้าร้านบนแท็บเล็ต' },
].map(({ file, ...rest }) => ({
  src: `screenshots/${file}.png`,
  type: 'image/png',
  form_factor: rest.form_factor as 'narrow' | 'wide',
  sizes: rest.sizes,
  label: rest.label,
}))

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // docker-compose exposes the API on :5000; `dotnet run` uses :5247
  const proxyTarget = env.VITE_PROXY_TARGET || 'http://localhost:5000'

  return {
    plugins: [
      react(),
      tailwindcss(),
      fontLicence(),
      VitePWA({
        registerType: 'prompt',
        includeAssets: ['favicon.ico', 'logo.svg', 'apple-touch-icon-180x180.png'],
        manifest: {
          // What makes it the same app when start_url changes one day.
          id: '/',
          name: 'Senic POS',
          short_name: 'Senic POS',
          description: DESCRIPTION,
          lang: 'th',
          dir: 'ltr',
          categories: ['business', 'shopping'],
          theme_color: '#042f2e',
          background_color: '#f7f5f1',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
            { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
            { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
            {
              src: 'maskable-icon-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
          // A long press on the icon. Someone who may not open the page is sent to their own.
          shortcuts: [
            { name: 'ขายหน้าร้าน', url: '/pos' },
            { name: 'ประวัติการขาย', url: '/orders' },
            { name: 'แดชบอร์ด', url: '/dashboard' },
          ].map((page) => ({
            ...page,
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          })),
          screenshots: SCREENSHOTS,
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          globIgnores: ['screenshots/**'], // only the browser's question shows them
          navigateFallbackDenylist: [/^\/api\//, /^\/hubs\//],
          // Adds the push and notification-click handlers (public/push-sw.js).
          importScripts: ['push-sw.js'],
          // Pictures of items the device has already shown stay available offline. A picture
          // never changes under its address, so the copy is always right; the oldest are
          // dropped beyond 400, to leave the device's storage to the sales kept offline.
          runtimeCaching: [
            {
              urlPattern: ({ url }) => url.pathname.startsWith('/api/images/'),
              handler: 'CacheFirst',
              options: {
                cacheName: 'item-pictures',
                expiration: { maxEntries: 400, maxAgeSeconds: 60 * 60 * 24 * 60 },
                cacheableResponse: { statuses: [200] },
              },
            },
          ],
        },
      }),
    ],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    build: {
      rollupOptions: {
        output: {
          // Libraries in files of their own, apart from the app's code. A release changes the
          // app's code, and a till then downloads only that small file again: the libraries
          // it already has keep their names (scripts/check-bundle.mjs holds the sizes).
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined
            // The package a file belongs to: "react-dom", "@tanstack/react-query", ...
            const path = (id.split('node_modules/').pop() ?? '').split('/')
            const name = path[0].startsWith('@') ? `${path[0]}/${path[1]}` : path[0]
            const scope = path[0]
            if (['react', 'react-dom', 'scheduler', 'react-router'].includes(name)) return 'react'
            if (['zod', 'react-hook-form'].includes(name) || scope === '@hookform') return 'forms'
            if (name === '@microsoft/signalr') return 'realtime'
            if (name === 'lucide-react') return 'icons'
            if (
              ['axios', 'i18next', 'react-i18next', 'zustand', 'idb'].includes(name) ||
              scope === '@tanstack'
            )
              return 'data'
            return undefined
          },
        },
      },
    },
    server: {
      port: 5173,
      // Tests only: one test reads the server's list of error codes from ../backend.
      fs: mode === 'test' ? { allow: ['..'] } : undefined,
      proxy: {
        '/api': { target: proxyTarget, changeOrigin: true },
        '/hubs': { target: proxyTarget, changeOrigin: true, ws: true },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      // Playwright's specs run with `npm run e2e` and `npm run e2e:mock`, not Vitest.
      exclude: ['e2e/**', 'e2e-mock/**', 'node_modules/**', 'dist/**'],
      // Room for several 5s waits (see asyncUtilTimeout in the setup file) within one test.
      testTimeout: 20_000,
      alias: {
        'virtual:pwa-register/react': fileURLToPath(
          new URL('./src/test/pwa-register-stub.ts', import.meta.url),
        ),
      },
    },
  }
})
