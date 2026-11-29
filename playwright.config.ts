import { defineConfig } from '@playwright/test';

/**
 * The service worker decides what a returning visitor is served offline, and the
 * unit tests never open a page. This runs against the production build at the
 * GitHub Pages base path, because the worker lives there.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://127.0.0.1:5198/SokeriReport/',
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'bun run build && bun run preview -- --port 5198 --strictPort --host 127.0.0.1',
    url: 'http://127.0.0.1:5198/SokeriReport/',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
