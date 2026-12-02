import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config'

/**
 * Kept separate from vite.config.ts on purpose. Importing `vitest/config` into
 * the app config drags Vitest's bundler types into `tsc -b`, where they clash
 * with Vite's own and break the production build.
 */
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
    },
  }),
)
