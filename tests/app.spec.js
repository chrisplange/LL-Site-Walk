// The app starts, and keeps working with no signal once installed.
import { test, expect, brandOf, openApp } from './helpers.js';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { LIKENEW_SITE, ROOT } from './serve.js';

const siteDir = () => brandOf().brand === 'likenew' ? LIKENEW_SITE : ROOT;

test('opens to an empty Surveys screen', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('#surveyList')).toContainText('No surveys yet');
  await expect(page.locator('#storageInfo')).toContainText(/v\d+\.\d+\.\d+/);
});

test('saves every file of the app for offline use', async ({ page }) => {
  // The files sw.js lists: if one is missing from its cache, the app can't open with no signal.
  const sw = await readFile(join(siteDir(), 'sw.js'), 'utf8');
  const assets = [...sw.match(/const ASSETS = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  const modules = (await readdir(join(siteDir(), 'js'))).filter(f => f.endsWith('.js'));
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

test('opens with no signal after the first visit', async ({ page, ownServer }) => {
  await openApp(page, ownServer.url);
  await expect(page.locator('#netChip')).toHaveText('Ready', { timeout: 15_000 }); // every file is cached

  await ownServer.stop();   // the site can't be reached any more
  await page.reload();
  await expect(page.locator('#surveyList')).toContainText('No surveys yet');
  await expect(page.locator('#newBtn')).toBeEnabled();
});

test('carries its own name, and one version number', async ({ page }) => {
  const b = brandOf();
  await openApp(page);
  await expect(page).toHaveTitle(b.name);
  await expect(page.locator('#brandMark')).toHaveText(b.name);
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', b.name);
  const manifest = await (await page.request.get('manifest.webmanifest')).json();
  expect([manifest.name, manifest.short_name]).toEqual([b.name, b.name]);
  // The version in the app and the one its offline copy is saved under must be the same, or an update can be missed.
  const sw = await readFile(join(siteDir(), 'sw.js'), 'utf8');
  const shown = (await page.locator('#storageInfo').textContent()).match(/v(\d+\.\d+\.\d+)/)[1];
  expect(sw).toContain(`const VERSION = '${b.cachePrefix}${shown}';`);
  // Google Drive only where the brand has it; with it off there is no Drive item, heading or line left in the ⚙ menu.
  await page.click('#gearBtn');
  await expect(page.locator('#driveItem')).toBeVisible({ visible: b.drive });
  const menu = await page.locator('#gearMenu').evaluate(m => [...m.children].filter(e => !e.hidden && getComputedStyle(e).display !== 'none').map(e => e.tagName + (e.className ? '.' + e.className : '')));
  expect(menu[0], 'menu starts with a heading or item, not a separator').not.toMatch(/sep/);
  expect(menu.at(-1), 'menu ends with an item, not a heading or separator').toMatch(/^BUTTON/);
  for (let i = 1; i < menu.length; i++) expect(/sep/.test(menu[i]) && /sep/.test(menu[i - 1]), 'two separators in a row').toBe(false);
});
