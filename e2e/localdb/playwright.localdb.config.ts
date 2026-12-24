import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: '.',
  testMatch: 'localdb.spec.ts',
  workers: 1,
  timeout: 120_000,
  // Real saves on a busy computer can take longer than the usual five seconds.
  expect: { timeout: 20_000 },
  retries: process.env.CI ? 2 : 0,
  reporter: 'line',
  use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${process.env.LOCALDB_PORT || '4320'}`, channel: process.env.CI ? undefined : 'chrome', serviceWorkers: 'block', trace: 'off' },
});
