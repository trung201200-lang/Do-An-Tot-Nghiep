import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 90000,
  expect: { timeout: 15000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,

  reporter: [['./e2e/safe-reporter.mjs']],
  outputDir: './test-results',
  globalSetup: './e2e/global-setup.mjs',
  globalTeardown: './e2e/global-teardown.mjs',

  use: {
    browserName: 'chromium',
    baseURL: process.env.ACCEPTANCE_WEB_URL || 'http://127.0.0.1:5174',
    headless: true,
    viewport: {
      width: 1440,
      height: 1000
    },
    screenshot: 'off',
    video: 'off',
    trace: 'off'
  }
});
