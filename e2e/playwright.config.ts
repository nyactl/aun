import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: true,
  reporter: [['list']],
  timeout: 30_000,
  // One project per build profile; each runs the whole suite against its
  // binary and skips only the tests of modules its profile leaves out.
  projects: [{ name: 'full' }, { name: 'light' }],
  use: {
    // The installed Chrome is used, so no browser download is needed.
    channel: 'chrome',
    trace: 'retain-on-failure',
  },
});
