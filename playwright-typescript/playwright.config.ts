import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  // Multi-device/multi-session workflows (e.g. workflow4) chain several real
  // logins plus Homestead's overlay-retry handling each time -- 60s left
  // one run clipped mid-cleanup with the actual assertions already passed
  // (confirmed live).
  timeout: 90_000,
  // 1 retry wasn't enough for db-validation's playCount check specifically
  // under Firefox on three separate scheduled nightly runs in a row (all
  // passed on chromium/webkit, and on manually re-triggered runs against an
  // already-warm container) -- 2 gives that one genuinely flaky path a
  // second real chance without masking a true regression, which would
  // still fail all 3 attempts.
  retries: process.env.CI ? 2 : 0,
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
  // Named so e2e-tests.yml (chromium only) and nightly-regression.yml's
  // cross-browser matrix (doc 08) can select one by name via --project.
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
