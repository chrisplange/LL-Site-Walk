// LikeNew 1.4.1 (the version people have before the rebuild) updating itself to the current build, the way a phone
// does: with the old app open, the new files go up at the same address and the old app reloads into them.
// Every survey, pin, photo and plan, and every setting, must come through, and the app must still open offline.
import { test, expect, brandOf, openApp, newSurvey, loadPlan, dropPin, addPinNoPlan, fillPin, closePin, buildReport, readPdf, PLAN_PDF_3_PAGES, PHOTO_A, PHOTO_B } from './helpers.js';
import { devices } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LIKENEW_SITE, ROOT } from './serve.js';

const OLD = join(ROOT, 'tests/fixtures/likenew-1.4.1');

// An iPhone's browser name, so both versions show the install banner (they only show it on iPhone and iPad)
test.use({ userAgent: devices['iPhone 13'].userAgent });

/** Everything LikeNew keeps on the device: its database (photos and plans as size + checksum) and its settings. */
const snapshot = (page) => page.evaluate(async () => {
  const d = await new Promise((res, rej) => { const r = indexedDB.open('likenew'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const all = (s) => new Promise((res, rej) => { const q = d.transaction(s).objectStore(s).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const hex = async (buf) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(x => x.toString(16).padStart(2, '0')).join('');
  const blobs = [];
  for (const b of await all('blobs')) {
    const buf = b.buf instanceof ArrayBuffer ? b.buf : await new Response(b.buf).arrayBuffer();
    blobs.push({ id: b.id, type: b.type, size: buf.byteLength, sha256: await hex(buf) });
  }
  const out = { version: d.version, stores: [...d.objectStoreNames].sort(), surveys: await all('surveys'), stops: await all('stops'), blobs };
  d.close();
  const byId = (a, b) => a.id < b.id ? -1 : 1;
  out.surveys.sort(byId); out.stops.sort(byId); out.blobs.sort(byId);
  out.settings = Object.fromEntries(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)]));
  return out;
});

test('LikeNew 1.4.1 updates to this version with every survey and setting intact', async ({ page, ownServer }) => {
  test.skip(brandOf().brand !== 'likenew', 'LikeNew only');
  test.setTimeout(180_000);
  const site = ownServer.url;                                   // …/likenew/, as on GitHub Pages
  ownServer.mounts['/likenew/'] = [OLD, ROOT];                  // 1.4.1's own files; its icons, fonts, jsPDF and pdf-lib are the same as this repo's

  // ---- 1.4.1: install it and use it ----
  await openApp(page, site);
  await expect(page.locator('#storageInfo')).toContainText('v1.4.1');
  await expect(page.locator('#netChip')).toHaveText('Ready', { timeout: 30_000 });
  await openApp(page, site);                                    // opened again, as every day after installing: now from the offline copy
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await expect(page.locator('#installBanner')).toBeVisible();
  await page.click('#installX');
  await page.click('#gearBtn');
  await page.getByRole('menuitemradio', { name: 'Dark' }).click();

  await newSurvey(page, 'Aviary', { surveyor: 'Robin Banks' });     // a plan from an image, pins with photos
  await loadPlan(page);
  await dropPin(page, 0.3, 0.3);
  await fillPin(page, { location: 'Flight cage', notes: 'Mesh torn', issue: true, photos: [PHOTO_A, PHOTO_B] });
  await closePin(page);
  await dropPin(page, 0.7, 0.6);
  await fillPin(page, { location: 'Keeper door', photos: [PHOTO_A] });
  await closePin(page);
  await page.click('#backBtn');

  await newSurvey(page, 'Visitor centre', { surveyor: 'Robin Banks' });   // a plan from a PDF, read by 1.4.1's pdf.js 3
  await page.setInputFiles('#mapFile', PLAN_PDF_3_PAGES);
  const sheets = page.locator('#sheetGrid button');
  await expect(sheets).toHaveCount(3, { timeout: 30_000 });
  await sheets.nth(0).click();
  await sheets.nth(2).click();
  await page.getByRole('button', { name: 'Add 2 sheets' }).click();
  const tabs = page.locator('.stab[data-id]');
  await expect(tabs).toHaveCount(2, { timeout: 30_000 });
  await dropPin(page, 0.5, 0.5);
  await fillPin(page, { location: 'Reception', notes: 'Desk loose' });
  await closePin(page);
  await tabs.nth(1).click();
  await dropPin(page, 0.4, 0.4);
  await fillPin(page, { location: 'Roof hatch' });
  await closePin(page);
  await page.click('#backBtn');

  await newSurvey(page, 'Car park', { plan: false, surveyor: 'Robin Banks' });   // no plan
  await addPinNoPlan(page);
  await fillPin(page, { location: 'Pay machine', notes: 'Screen cracked', photos: [PHOTO_B] });
  await closePin(page);
  await page.click('#backBtn');
  await expect(page.locator('#surveyList .scard')).toHaveCount(3);

  // Sync's own records (sync isn't on, but a device that once used it has these)
  await page.evaluate(() => localStorage.setItem('likenew.sw.pendingDel', '["an-old-survey"]'));
  // Observer's offline copy, as on a phone that has both apps from the same address: the update must leave it alone
  await page.evaluate(async () => (await caches.open('observer-2.14.0')).put('/Observer/', new Response('Observer')));

  const before = await snapshot(page);
  expect(before.surveys).toHaveLength(3);
  expect(before.stops).toHaveLength(5);
  expect(before.blobs.length).toBeGreaterThanOrEqual(6);   // 4 photos, the image plan, the PDF and its sheet pictures
  expect(before.surveys.find(s => s.name === 'Visitor centre').sheets.every(sh => sh.pdfId)).toBe(true);
  expect(Object.keys(before.settings).every(k => k.startsWith('likenew.'))).toBe(true);
  expect(before.settings).toMatchObject({ 'likenew.theme': 'dark', 'likenew.surveyor': 'Robin Banks', 'likenew.installDismissed': '1' });

  // ---- The update goes up while a pin is open with an edit in progress ----
  await page.locator('#surveyList .scard', { hasText: 'Car park' }).click();
  await page.locator('#stopList .stop').first().click();
  await expect(page.locator('#sheet')).toBeVisible();
  ownServer.mounts['/likenew/'] = [LIKENEW_SITE];
  await page.fill('#sNote', 'Screen cracked, card slot jammed');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));   // the phone comes back to the app: it checks for an update
  await expect(page.locator('#toast')).toContainText('new version is ready', { timeout: 30_000 });
  await expect(page.locator('#sheet')).toBeVisible();                                 // it waits for the open pin
  const reloaded = page.waitForEvent('load', { timeout: 30_000 });
  await closePin(page);                                                               // …and loads the new version once it's closed
  await reloaded;
  await expect(page.locator('#surveyList .scard')).toHaveCount(3);
  await expect(page.locator('#storageInfo')).not.toContainText('v1.4.1');
  expect(await page.evaluate(() => !!document.querySelector('script[src="js/main.js"]'))).toBe(true);

  // ---- Nothing lost, nothing renamed ----
  const after = await snapshot(page);
  const edited = before.stops.find(s => s.zone === 'Pay machine');
  expect(after.stops.find(s => s.id === edited.id).note).toBe('Screen cracked, card slot jammed');
  const unedited = (stops) => stops.filter(s => s.id !== edited.id);
  expect(unedited(after.stops)).toEqual(unedited(before.stops));
  expect(after.blobs).toEqual(before.blobs);
  const asSaved = (s) => s.id === edited.surveyId ? { ...s, updatedAt: 'edited', seq: 'edited' } : s;   // the edit marks its survey as changed
  expect(after.surveys.map(asSaved)).toEqual(before.surveys.map(asSaved));
  expect([after.version, after.stores]).toEqual([1, ['blobs', 'stops', 'surveys']]);
  expect(after.settings).toEqual(before.settings);
  expect((await page.evaluate(() => indexedDB.databases())).map(d => d.name)).toEqual(['likenew']);   // no second, empty database
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#installBanner')).toBeHidden();

  // The new version reads what 1.4.1 saved: photos show, the PDF plan's sheets open, a report builds from them
  await page.locator('#surveyList .scard', { hasText: 'Aviary' }).click();
  await expect(page.locator('#mapInner .pin')).toHaveCount(2);
  await page.locator('#stopList .stop').first().click();
  await expect(page.locator('#sPhotos img')).toHaveCount(2);
  await expect.poll(() => page.locator('#sPhotos img').evaluateAll(ims => ims.every(i => i.complete && i.naturalWidth > 0))).toBe(true);
  await closePin(page);
  await page.click('#backBtn');
  await page.locator('#surveyList .scard', { hasText: 'Visitor centre' }).click();
  await expect(page.locator('.stab[data-id]')).toHaveCount(2);   // it reopens on the sheet last looked at: the second, with pin 2
  await expect(page.locator('#mapInner .pin')).toHaveText(['2']);
  await page.locator('.stab[data-id]').first().click();
  await expect(page.locator('#mapInner .pin')).toHaveText(['1']);
  const report = await buildReport(page);
  const text = (await readPdf(page, report.bytes)).join('\n');
  for (const s of ['Reception', 'Desk loose', 'Roof hatch']) expect(text).toContain(s);
  await page.click('#backBtn');

  // New settings go under LikeNew's names too
  await page.click('#gearBtn');
  await page.getByRole('menuitemradio', { name: 'Linen' }).click();
  await newSurvey(page, 'Penguin pool', { plan: false, surveyor: 'Robin Banks Jr' });
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys.filter(k => !k.startsWith('likenew.')), 'settings saved without the likenew. prefix').toEqual([]);
  expect(await page.evaluate(() => [localStorage.getItem('likenew.theme'), localStorage.getItem('likenew.surveyor')])).toEqual(['linen', 'Robin Banks Jr']);
  await page.click('#backBtn');

  // ---- The offline copy: 1.4.1's is gone, the new one is complete, Observer's is untouched ----
  const sw = await readFile(join(LIKENEW_SITE, 'sw.js'), 'utf8');
  const version = sw.match(/const VERSION = '([^']+)'/)[1];
  const assets = [...sw.match(/const ASSETS = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).sort()), { timeout: 15_000 }).toEqual([version, 'observer-2.14.0'].sort());
  const missing = await page.evaluate(async ([version, list]) => {
    const c = await caches.open(version), out = [];
    for (const a of list) if (!(await c.match(new URL(a, location.href).href))) out.push(a);
    return out;
  }, [version, assets]);
  expect(missing).toEqual([]);

  // ---- And it opens with no signal ----
  await ownServer.stop();
  await page.reload();
  await expect(page.locator('#surveyList .scard')).toHaveCount(4);
  await page.locator('#surveyList .scard', { hasText: 'Visitor centre' }).click();
  await expect(page.locator('.stab[data-id]')).toHaveCount(2);   // on the first sheet, as left; the PDF's other sheet opens too
  await expect(page.locator('#mapInner .pin')).toHaveText(['1']);
  await page.locator('.stab[data-id]').nth(1).click();
  await expect(page.locator('#mapInner .pin')).toHaveText(['2']);
});

// A phone still on 1.4.1 (before it updates itself) can get a pin with labels from a newer phone, by sync or backup.
// 1.4.1 only knows arrows (p.marks); labels are kept apart (p.labels) so it leaves them alone, even when its
// "Undo arrow" is used, and the label shows on the photo once it has updated to this version.
test('LikeNew 1.4.1 leaves labels from a newer version alone', async ({ page, ownServer }) => {
  test.skip(brandOf().brand !== 'likenew', 'LikeNew only');
  test.setTimeout(120_000);
  const site = ownServer.url;
  ownServer.mounts['/likenew/'] = [OLD, ROOT];
  await openApp(page, site);
  await expect(page.locator('#storageInfo')).toContainText('v1.4.1');
  await expect(page.locator('#netChip')).toHaveText('Ready', { timeout: 30_000 });
  await openApp(page, site);                                    // from the offline copy, so it can update itself later
  await newSurvey(page, 'Reptile house', { plan: false });
  await addPinNoPlan(page);
  await fillPin(page, { location: 'Vivarium', photos: [PHOTO_A] });
  // In 1.4.1: one arrow on the photo
  await page.click('#sPhotos button');
  await page.click('#lbArrow');
  const b = await page.locator('#lbImg').boundingBox();
  await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.8); await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.4, { steps: 6 }); await page.mouse.up();
  await page.click('#lbClose');
  await closePin(page);
  // A newer phone adds a label to the same photo (arriving as the whole pin, as sync and backup send it)
  const label = { t: 'text', x: 0.5, y: 0.2, s: 0.06, text: 'Heat lamp', c: 'yellow' };
  const edit = (fn, arg) => page.evaluate(([src, a]) => new Promise((res, rej) => {
    const r = indexedDB.open('likenew');
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const st = r.result.transaction('stops', 'readwrite').objectStore('stops'), q = st.getAll();
      q.onsuccess = () => { const p = q.result[0]; const out = new Function('p', 'a', src)(p, a); st.put(p).onsuccess = () => res(out); };
    };
  }), [fn, arg]);
  await edit('p.labels = { [p.photos[0]]: [a] };', label);
  await page.reload();
  await expect(page.locator('#surveyList')).toContainText('Reptile house');
  await page.locator('#surveyList .scard', { hasText: 'Reptile house' }).click();
  await page.locator('#stopList .stop').first().click();
  await page.click('#sPhotos button');
  await expect(page.locator('#lbUndo')).toBeEnabled();
  await page.click('#lbUndo');                                  // 1.4.1's "Undo arrow": takes the arrow, not the label
  await expect(page.locator('#lbUndo')).toBeDisabled();
  await page.click('#lbClose');
  await closePin(page);
  const after = await edit('return { marks: p.marks || null, labels: p.labels };');
  expect(Object.values(after.marks || {}).flat()).toEqual([]);
  expect(Object.values(after.labels)).toEqual([[label]]);

  // ---- It updates itself to this version: the label is on the photo ----
  ownServer.mounts['/likenew/'] = [LIKENEW_SITE];
  const reloaded = page.waitForEvent('load', { timeout: 30_000 });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));   // back to the app: it checks for an update
  await reloaded;
  await expect(page.locator('#storageInfo')).not.toContainText('v1.4.1');
  await page.locator('#surveyList .scard', { hasText: 'Reptile house' }).click();
  await page.locator('#stopList .stop').first().click();
  await page.click('#sPhotos button');
  await expect(page.locator('#lbMarks text')).toHaveText('Heat lamp');
  await expect(page.locator('#lbMarks text')).toHaveAttribute('fill', '#FFD60A');
});
