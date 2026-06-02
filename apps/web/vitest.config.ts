import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/**
 * apps/web vitest runner (payroll-2s0). SOLE OWNER of the web unit/component
 * test harness consumed by payroll-7mk (format helpers), payroll-d9w (theme /
 * branding) and payroll-cjl (sidebar shell, nav model, notification bell).
 *
 * - `environment: 'jsdom'` globally: DOM globals are available for RTL component
 *   tests and harmless for the pure-Intl format specs.
 * - `globals: true`: describe/it/expect without imports (imports still allowed).
 * - The `@` alias mirrors vite.config.ts so `@/lib/*` resolves under the runner
 *   (vitest does NOT inherit vite.config's resolve.alias automatically).
 * - Excludes node_modules / dist / the tanstack-generated route tree.
 *
 * No app server, no Better Auth, no Postgres — pure unit/component specs.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['node_modules', 'dist', 'src/routeTree.gen.ts'],
    setupFiles: ['./src/test/setup.ts'],
  },
});
