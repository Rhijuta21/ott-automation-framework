import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  // Multi-device/multi-session workflows (e.g. workflow4) chain several real
  // logins plus Homestead's overlay-retry handling each time -- 60s left
  // one run clipped mid-cleanup with the actual assertions already passed
  // (confirmed live).
  timeout: 90_000,
  retries: process.env.CI ? 1 : 0,
  // Single shared Jellyfin container, single admin API key -- running tests
  // concurrently against it caused Homestead's own household-state checks to
  // flap under contention (confirmed live: the "Who's Watching?" gate kept
  // re-appearing after being dismissed only when two specs ran in parallel).
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.JELLYFIN_BASE_URL ?? 'http://localhost:8096',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
