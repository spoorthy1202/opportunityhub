import { defineConfig } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000';
const channel =
  process.env.PLAYWRIGHT_CHANNEL !== undefined
    ? process.env.PLAYWRIGHT_CHANNEL || undefined
    : process.platform === 'win32'
      ? 'chrome'
      : undefined;

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL,
    trace: process.env.CI ? 'retain-on-failure' : 'off',
    ...(channel ? { channel } : {}),
  },
});
