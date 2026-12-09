// The PDF report: what a client receives, so its contents are checked page by page.
import { test, expect, openApp, newSurvey, loadPlan, dropPin, fillPin, closePin, buildReport, readPdf, PHOTO_A } from './helpers.js';

test('builds a PDF report with the survey, its pins, photos and issues', async ({ page }) => {
  await openApp(page);
  await newSurvey(page, 'Savanna exhibit', { surveyor: 'Dana Field' });
  // Nothing to report yet: the share button looks unavailable and says why when tapped
  const share = page.getByRole('button', { name: 'Share report' });
  await expect(share).toHaveAttribute('aria-disabled', 'true');
  await share.click({ force: true });   // Playwright won't click an aria-disabled button; a finger still can
  await expect(page.locator('#toast')).toContainText('Add a pin first');
  await loadPlan(page);

  await dropPin(page, 0.3, 0.3);
  await fillPin(page, { location: 'Viewing deck', notes: 'Conduit run along the rail', photos: [PHOTO_A] });
  await page.locator('#sDims > summary').click();
  await page.fill('#sDimW', '24 6');
  await closePin(page);
  await expect(share).toHaveAttribute('aria-disabled', 'false');
  await dropPin(page, 0.7, 0.7);
  await fillPin(page, { location: 'Keeper gate', notes: 'Hinge is broken', issue: true });
  await closePin(page);

  const { name, bytes } = await buildReport(page);
  expect(name).toMatch(/^Savanna-exhibit-survey-\d{4}-\d\d-\d\d\.pdf$/);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');

  const pages = await readPdf(page, bytes);
  const all = pages.join('\n');
  expect(pages.length).toBeGreaterThanOrEqual(3);
  expect(pages[0]).toContain('Savanna exhibit');
  expect(pages[0]).toContain('Dana Field');
  for (const text of ['Viewing deck', 'Conduit run along the rail', 'Keeper gate', 'Hinge is broken', 'Issues', `24' 6"`]) {
    expect(all).toContain(text);
  }
  expect(pages.at(-1)).toMatch(new RegExp(`Page ${pages.length} of ${pages.length}`));
});

test('the share button says Share on a wide screen, and is icon-only on a phone', async ({ page }) => {
  await openApp(page);
  await newSurvey(page, 'Savanna exhibit');
  await loadPlan(page);
  const share = page.getByRole('button', { name: 'Share report' }), word = page.locator('#reportBtn .lbl');
  await expect(word).toBeHidden();
  expect((await share.boundingBox()).width).toBe(44);
  await page.setViewportSize({ width: 1180, height: 820 });   // iPad in landscape: plan and pin list side by side
  await expect(word).toHaveText('Share');
  await expect(word).toBeVisible();
});
