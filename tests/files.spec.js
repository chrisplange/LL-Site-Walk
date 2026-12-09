// Survey files (.sitewalk): how a survey moves to another device, and the only backup without sync.
import { test, expect, brandOf, openApp, newSurvey, loadPlan, dropPin, fillPin, closePin, pinList, exportSurvey, openSettings, PHOTO_A, PHOTO_B } from './helpers.js';

async function makeSurvey(page) {
  await openApp(page);
  await newSurvey(page, 'Savanna exhibit');
  await loadPlan(page);
  await dropPin(page, 0.4, 0.4);
  await fillPin(page, { location: 'Viewing deck', notes: 'Needs power', issue: true, photos: [PHOTO_A, PHOTO_B] });
  await closePin(page);
}

test('export a survey, delete it, and import it back with everything intact', async ({ page }) => {
  await makeSurvey(page);
  const file = await exportSurvey(page);
  expect(file.name).toMatch(/^Savanna-exhibit-\d{4}-\d\d-\d\d\.sitewalk$/);
  expect(file.bytes.subarray(0, 6).toString()).toBe('SWALK1');

  // Delete takes two taps
  await page.click('#delSurvey');
  await page.click('#delSurvey');
  await expect(page.locator('#listView')).toBeVisible();
  await expect(page.locator('#surveyList')).toContainText('No surveys yet');

  await page.setInputFiles('#importFile', { name: file.name, mimeType: 'application/octet-stream', buffer: file.bytes });
  const card = page.locator('#surveyList .scard');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Savanna exhibit');
  await expect(card).toContainText('1 pin · 2 photos · 1 issue');

  await card.click();
  await expect(page.locator('#mapInner img').first()).toBeVisible();
  await expect.poll(() => pinList(page)).toEqual([{ n: '1', zone: 'Viewing deck', issue: true }]);
  await page.locator('#mapInner .pin').click();
  await expect(page.locator('#sNote')).toHaveValue('Needs power');
  await expect(page.locator('#sPhotos img')).toHaveCount(2);
});

test('importing a survey that is already here asks first, and can keep both', async ({ page }) => {
  await makeSurvey(page);
  const file = await exportSurvey(page);
  await page.click('#backBtn');

  await page.setInputFiles('#importFile', { name: file.name, mimeType: 'application/octet-stream', buffer: file.bytes });
  await expect(page.locator('#impAsk')).toBeVisible();
  await page.click('#impCopy');
  await expect(page.locator('#surveyList .scard .sname')).toHaveText(['Savanna exhibit (copy)', 'Savanna exhibit']);
});

test('a file that is not a survey is refused', async ({ page }) => {
  await openApp(page);
  await page.setInputFiles('#importFile', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.locator('#toast')).toContainText(new RegExp(`not an? ${brandOf().name} survey file`));
  await expect(page.locator('#surveyList')).toContainText('No surveys yet');
});
