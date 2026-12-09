// Making a survey: plans, sheets, pins and photos, and that it is all still there after closing the app.
import { test, expect, openApp, newSurvey, loadPlan, dropPin, addPinNoPlan, fillPin, closePin, pinList, makePlanPdf, PHOTO_A, PHOTO_B } from './helpers.js';

test('a survey with a plan: drop pins, add photos, and find it all again after reopening', async ({ page }) => {
  await openApp(page);
  await newSurvey(page, 'Savanna exhibit');
  await loadPlan(page);

  await dropPin(page, 0.25, 0.4);
  await fillPin(page, { location: 'Viewing deck', notes: 'Needs power', photos: [PHOTO_A, PHOTO_B] });
  await closePin(page);
  await dropPin(page, 0.75, 0.6);
  await fillPin(page, { location: 'Gate', issue: true });
  await closePin(page);

  const pins = page.locator('#mapInner .pin');
  await expect(pins).toHaveCount(2);
  const at = await pins.nth(0).evaluate(e => [parseFloat(e.style.left), parseFloat(e.style.top)]);   // where it was tapped, in % of the plan
  expect(at[0]).toBeCloseTo(25, 0);
  expect(at[1]).toBeCloseTo(40, 0);
  await expect(page.locator('#mapInner .pin.issue')).toHaveCount(1);

  // Close the app, open it again: everything is still on the device
  await page.reload();
  await expect(page.locator('#surveyList .scard')).toHaveCount(1);
  await expect(page.locator('#surveyList .scard')).toContainText('2 pins · 2 photos · 1 issue');
  await page.locator('#surveyList .scard').click();
  expect(await pinList(page)).toEqual([
    { n: '1', zone: 'Viewing deck', issue: false },
    { n: '2', zone: 'Gate', issue: true },
  ]);
  await page.locator('#mapInner .pin').first().click();
  await expect(page.locator('#sZone')).toHaveValue('Viewing deck');
  await expect(page.locator('#sNote')).toHaveValue('Needs power');
  await expect(page.locator('#sPhotos img')).toHaveCount(2);
  await expect(page.locator('#sPhotos img').first()).toHaveJSProperty('complete', true);
});

test('a survey with no plan: add pins one after another', async ({ page }) => {
  await openApp(page);
  await newSurvey(page, 'Roof walk', { plan: false });
  await expect(page.locator('#addBtn')).toHaveText('+ New pin');

  for (const location of ['North parapet', 'Plant room']) {
    await addPinNoPlan(page);
    await fillPin(page, { location });
    await closePin(page);
  }
  expect((await pinList(page)).map(p => p.zone)).toEqual(['North parapet', 'Plant room']);

  await page.click('#backBtn');
  await expect(page.locator('#surveyList .scard')).toContainText('2 pins · 0 photos · no plan');
});

test('a multi-page PDF plan: pick sheets, and each pin stays on its own sheet', async ({ page, browser }) => {
  const pdf = await makePlanPdf(browser, ['Level 1', 'Level 2', 'Roof']);
  await openApp(page);
  await newSurvey(page, 'Office fit-out');
  await page.setInputFiles('#mapFile', { name: 'plans.pdf', mimeType: 'application/pdf', buffer: pdf });

  // The page picker shows every page; pick the first two
  const pages = page.locator('#sheetGrid button');
  await expect(pages).toHaveCount(3);
  await pages.nth(0).click();
  await pages.nth(1).click();
  await page.getByRole('button', { name: 'Add 2 sheets' }).click();

  const tabs = page.locator('.stab[data-id]');
  await expect(tabs).toHaveCount(2, { timeout: 30_000 });
  await dropPin(page, 0.5, 0.5);
  await fillPin(page, { location: 'Reception' });
  await closePin(page);

  await tabs.nth(1).click();
  await expect(page.locator('#mapInner .pin')).toHaveCount(0);   // pin 1 is on the first sheet
  await dropPin(page, 0.3, 0.3);
  await fillPin(page, { location: 'Meeting room' });
  await closePin(page);
  await expect(page.locator('#mapInner .pin')).toHaveText(['2']);   // numbers run on across sheets

  await tabs.nth(0).click();
  await expect(page.locator('#mapInner .pin')).toHaveText(['1']);

  // Zooming in on a PDF sheet goes well past the 8× limit of image sheets
  for (let i = 0; i < 6; i++) await page.click('#zIn');
  await expect(page.locator('#zLbl')).toHaveText(/^(1[1-9]|[2-9]\d)(\.\d)?×$/);
});
