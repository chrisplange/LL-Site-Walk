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
  // The same tests in a phone-sized window, in Chrome's engine and in Safari's (WebKit, as on iPhone and iPad),
  // for each brand: Observer (this folder, at /) and LikeNew (built into .build/likenew-site, served at /likenew/).
  // `metadata` holds what the tests expect of each brand, written out here rather than read from brands/, so a
  // changed storage name fails the tests. To run only one: `npm test -- --project=chromium`.
  projects: [
    ['chromium', 'chromium'], ['webkit', 'webkit'], ['likenew-chromium', 'chromium'], ['likenew-webkit', 'webkit'],
  ].map(([name, browserName]) => name.startsWith('likenew') ? {
    name, use: { browserName, viewport: { width: 412, height: 860 }, baseURL: `http://localhost:${PORT}/likenew/` },
    metadata: { brand: 'likenew', name: 'LikeNew', path: '/likenew/', db: 'likenew', lsPrefix: 'likenew.', themeKey: 'likenew.theme', cachePrefix: 'likenew-', drive: false },
  } : {
    name, use: { browserName, viewport: { width: 412, height: 860 } },
    metadata: { brand: 'observer', name: 'Observer', path: '/', db: 'sitewalk', lsPrefix: '', themeKey: 'observer.theme', cachePrefix: 'observer-', drive: true },
  }),
  webServer: {
    // Builds LikeNew first, so its tests always run the current code.
    command: `node tools/build-brand.mjs likenew .build/likenew-site && node tests/serve.js ${PORT}`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,   // always a fresh build of LikeNew
  },
});
