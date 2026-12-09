// The app starts, and keeps working with no signal once installed.
import { test, expect, openApp } from './helpers.js';
import { readFile, readdir } from 'node:fs/promises';

test('opens to an empty Surveys screen', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('#surveyList')).toContainText('No surveys yet');
  await expect(page.locator('#storageInfo')).toContainText(/v\d+\.\d+\.\d+/);
});

test('saves every file of the app for offline use', async ({ page }) => {
  // The files sw.js lists: if one is missing from its cache, the app can't open with no signal.
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const assets = [...sw.match(/const ASSETS = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  const modules = (await readdir(new URL('../js/', import.meta.url))).filter(f => f.endsWith('.js'));
  expect(modules.map(f => './js/' + f).filter(f => !assets.includes(f)), 'files in js/ missing from ASSETS in sw.js').toEqual([]);

  await openApp(page);
  await expect(page.locator('#netChip')).toHaveText('Ready', { timeout: 15_000 });
  const missing = await page.evaluate(async (list) => {
    const out = [];
    for (const a of list) if (!(await caches.match(new URL(a, location.href).href))) out.push(a);
    return out;
  }, assets);
  expect(missing).toEqual([]);
});

test('opens with no signal after the first visit', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'Playwright’s WebKit fails to reload a page while offline is simulated (an internal error, not the app). ' +
    'The test above checks that every file is cached in WebKit too.');
  await openApp(page);
  await expect(page.locator('#netChip')).toHaveText('Ready', { timeout: 15_000 }); // every file is cached

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#surveyList')).toContainText('No surveys yet');
  await expect(page.locator('#newBtn')).toBeEnabled();
});
