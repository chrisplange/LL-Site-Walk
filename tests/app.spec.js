// The app starts, and keeps working with no signal once installed.
import { test, expect, openApp } from './helpers.js';

test('opens to an empty Surveys screen', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('#surveyList')).toContainText('No surveys yet');
  await expect(page.locator('#storageInfo')).toContainText(/v\d+\.\d+\.\d+/);
});

test('opens with no signal after the first visit', async ({ page, context }) => {
  await openApp(page);
  await expect(page.locator('#netChip')).toHaveText('Ready', { timeout: 15_000 }); // every file is cached

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#surveyList')).toContainText('No surveys yet');
  await expect(page.locator('#newBtn')).toBeEnabled();
});
