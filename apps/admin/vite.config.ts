import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cspPolicy } from './csp.config.ts'

const cspMeta = () => ({
  name: 'dendo-csp-meta',
  apply: 'build' as const,
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: cspPolicy() },
      injectTo: 'head-prepend' as const,
    },
  ],
})

export default defineConfig({
  plugins: [react(), cspMeta()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  // `npm run preview` serves the BUILT output, which is the only way to see
  // the Content Security Policy in force locally — the dev server above is
  // deliberately exempt from it. It needs the same API proxy, or the built app
  // has nothing to talk to and the check proves nothing.
  preview: {
    port: 4173,
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
  server: {
    port: 5173,
    // Proxying /api in development means the browser sees one origin, so there
    // are no CORS preflights and cookies/headers behave as they will in
    // production behind a single reverse proxy.
    proxy: {
      // Defaults to the backend's own default port. API_PROXY_TARGET overrides
      // it for the case where port 4000 is already taken by another instance,
      // so a second stack can be run side by side without editing this file.
      '/api': {
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
})
