// End-to-end tests: `npm test`. See README → Working on the code.
import { defineConfig } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    trace: 'retain-on-failure',
  },
  projects: [
    // A phone-sized Chromium window. The app is used on iPhones too; WebKit can be added here
    // (`npx playwright install webkit`) to run the same tests in Safari's engine.
    { name: 'chromium', use: { browserName: 'chromium', viewport: { width: 412, height: 860 } } },
  ],
  webServer: {
    command: `node tests/serve.js ${PORT}`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !process.env.CI,
  },
});
