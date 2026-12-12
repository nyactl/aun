import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: true,
  reporter: [['list']],
  timeout: 30_000,
  use: {
    // The installed Chrome is used, so no browser download is needed.
    channel: 'chrome',
    trace: 'retain-on-failure',
  },
});
