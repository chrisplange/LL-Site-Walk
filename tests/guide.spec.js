// The how-to guide (⚙ → How to use): it opens from the app, carries the app's name, and works with no signal.
import { test, expect, brandOf, openApp } from './helpers.js';

/** Every picture in the guide has loaded (they load lazily, so each is asked for now). */
async function allPicturesLoad(page) {
  const broken = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('main img')];
    await Promise.all(imgs.map(i => { i.loading = 'eager'; return i.decode().catch(() => {}); }));
    return { count: imgs.length, broken: imgs.filter(i => !i.complete || !i.naturalWidth).map(i => i.getAttribute('src')) };
  });
  expect(broken.count).toBeGreaterThan(5);
  expect(broken.broken).toEqual([]);
}

async function openGuide(page) {
  await page.click('#gearBtn');
  await page.click('#helpItem');
  await expect(page.locator('h1')).toHaveText('How to use ' + brandOf().name);
}

test('opens from the ⚙ menu with the app’s name, and goes back', async ({ page }) => {
  await openApp(page);
  await openGuide(page);
  await expect(page).toHaveTitle('How to use ' + brandOf().name);
  await expect(page.locator('.top a')).toHaveText('Back to ' + brandOf().name);
  await allPicturesLoad(page);
  await page.click('.top a');
  await expect(page.locator('#surveyList')).toContainText('No surveys yet');
});

test('follows the app’s Dark appearance', async ({ page }) => {
  await openApp(page);
  await page.click('#gearBtn');
  await page.click('[data-theme-opt="dark"]');
  await page.keyboard.press('Escape');
  await openGuide(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('opens with no signal after the first visit', async ({ page, ownServer }) => {
  await openApp(page, ownServer.url);
  await expect(page.locator('#netChip')).toHaveText('Ready', { timeout: 15_000 });
  await ownServer.stop();
  await page.reload();
  await openGuide(page);
  await allPicturesLoad(page);
  await page.click('.top a');
  await expect(page.locator('#surveyList')).toContainText('No surveys yet');
});
