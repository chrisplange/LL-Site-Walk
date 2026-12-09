// Photo markup (Markup in the photo viewer): arrows and text labels that can be drawn, moved, resized, deleted,
// undone and redone, and that are saved with the pin. The header stays the same height throughout.
import { test, expect, brandOf, openApp, newSurvey, addPinNoPlan, fillPin, closePin, buildReport, PHOTO_A } from './helpers.js';

async function openPhoto(page) {
  await openApp(page);
  await newSurvey(page, 'Markup', { plan: false });
  await addPinNoPlan(page);
  await fillPin(page, { location: 'Plant room', photos: [PHOTO_A] });
  await page.click('#sPhotos button');
  await expect(page.locator('#lb')).toBeVisible();
  await expect.poll(() => page.locator('#lbImg').evaluate(i => i.naturalWidth)).toBeGreaterThan(0);
}
/** A point on the photo, fx/fy from 0 to 1 */
async function at(page, fx, fy) {
  const b = await page.locator('#lbStage').boundingBox();
  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
}
async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y); await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 }); await page.mouse.up();
}
/** The marks as drawn: arrows as their line's tail and the tip of the head (in the 1000-wide drawing space), text as its words, place and size */
const marks = page => page.locator('#lbMarks > g[data-i]').evaluateAll(gs => gs.map(g => {
  const t = g.querySelector('text');
  if (t) return { text: t.textContent, x: +t.getAttribute('x'), y: +t.getAttribute('y'), size: +t.getAttribute('font-size') };
  const l = g.querySelector('line'), tip = g.querySelector('polygon').getAttribute('points').split(' ')[0].split(',').map(Number);
  return { x1: +l.getAttribute('x1'), y1: +l.getAttribute('y1'), x2: tip[0], y2: tip[1] };
}));
const headerHeight = page => page.locator('#lb .bar').evaluate(b => b.getBoundingClientRect().height);
const photoHeight = page => page.locator('#lbPic').evaluate(b => b.getBoundingClientRect().height);

test('draw, move, resize, undo and redo an arrow, without the header changing size', async ({ page }) => {
  await openPhoto(page);
  const h = await headerHeight(page), ph = await photoHeight(page);
  await page.click('#lbMarkup');
  await expect(page.locator('#mkDone')).toBeVisible();
  expect(await headerHeight(page)).toBe(h);
  expect(await photoHeight(page)).toBe(ph);

  await drag(page, await at(page, 0.2, 0.8), await at(page, 0.6, 0.4));
  let m = await marks(page);
  expect(m).toHaveLength(1);
  expect(m[0].x1).toBeCloseTo(200, -1); expect(m[0].x2).toBeCloseTo(600, -1); expect(m[0].y2).toBeCloseTo(400, -1);

  // Tap it to select it (two dots), then drag it along: both ends move.
  await page.mouse.click(...Object.values(await at(page, 0.4, 0.6)));
  await expect(page.locator('#lbMarks .sel .dot')).toHaveCount(2);
  await expect(page.locator('#mkDel')).toBeEnabled();
  await drag(page, await at(page, 0.4, 0.6), await at(page, 0.5, 0.6));
  m = await marks(page);
  expect(m[0].x1).toBeCloseTo(300, -1); expect(m[0].x2).toBeCloseTo(700, -1);

  // Drag the tip's dot: only the tip moves (longer, and turned).
  await drag(page, await at(page, 0.7, 0.4), await at(page, 0.9, 0.1));
  m = await marks(page);
  expect(m[0].x1).toBeCloseTo(300, -1); expect(m[0].x2).toBeCloseTo(900, -1); expect(m[0].y2).toBeCloseTo(100, -1);
  expect(await headerHeight(page)).toBe(h);

  // Undo steps back through each change, redo goes forward again.
  await page.click('#mkUndo');
  expect((await marks(page))[0].x2).toBeCloseTo(700, -1);
  await page.click('#mkUndo'); await page.click('#mkUndo');
  expect(await marks(page)).toEqual([]);
  await expect(page.locator('#mkUndo')).toBeDisabled();
  await page.click('#mkRedo'); await page.click('#mkRedo'); await page.click('#mkRedo');
  expect((await marks(page))[0].x2).toBeCloseTo(900, -1);

  // Saved with the pin: still there after closing and opening the photo again.
  await page.click('#mkDone');
  await expect(page.locator('#lbMarks .sel')).toHaveCount(0);
  expect(await headerHeight(page)).toBe(h);
  await page.click('#lbClose');
  await expect(page.locator('#sPhotos .mk')).toBeVisible();
  await page.click('#sPhotos button');
  expect((await marks(page))[0].x2).toBeCloseTo(900, -1);
});

test('add a text label, type in it, move it, resize it and delete it', async ({ page }) => {
  await openPhoto(page);
  await page.click('#lbMarkup');
  await page.click('#mkText');
  await expect(page.locator('#mkTextIn')).toBeFocused();
  await page.keyboard.type('Main switch');
  await page.keyboard.press('Enter');
  let m = await marks(page);
  expect(m).toEqual([expect.objectContaining({ text: 'Main switch' })]);
  expect(m[0].x).toBeCloseTo(500, -1);
  const size = m[0].size;

  // Drag the label to the top left, then make it bigger with its corner dot.
  await drag(page, await at(page, 0.5, 0.5), await at(page, 0.3, 0.25));
  m = await marks(page);
  expect(m[0].x).toBeCloseTo(300, -1); expect(m[0].y).toBeCloseTo(250, -1);
  const dot = await page.locator('#lbMarks .sel .dot').boundingBox();
  await drag(page, { x: dot.x + dot.width / 2, y: dot.y + dot.height / 2 }, { x: dot.x + dot.width / 2 + 60, y: dot.y + dot.height / 2 + 30 });
  expect((await marks(page))[0].size).toBeGreaterThan(size * 1.3);

  // Tap the selected label to change its words.
  await page.mouse.click(...Object.values(await at(page, 0.3, 0.25)));
  await expect(page.locator('#mkTextIn')).toBeFocused();
  await page.fill('#mkTextIn', 'Isolator');
  await page.keyboard.press('Enter');
  expect((await marks(page))[0].text).toBe('Isolator');

  await page.click('#mkDel');
  expect(await marks(page)).toEqual([]);
  await page.click('#mkUndo');
  expect((await marks(page))[0].text).toBe('Isolator');

  // The report still builds with the marks on the photo.
  await page.click('#mkDone');
  await page.click('#lbClose');
  await closePin(page);
  await buildReport(page);
});

test('a label left empty disappears', async ({ page }) => {
  await openPhoto(page);
  await page.click('#lbMarkup');
  await page.click('#mkText');
  await page.fill('#mkTextIn', '');
  await page.keyboard.press('Enter');
  expect(await marks(page)).toEqual([]);
  await page.click('#mkDone');
  await page.click('#lbClose');
  await expect(page.locator('#sPhotos .mk')).toHaveCount(0);
});

test('colours: new marks take the chosen colour, a selected mark can be recoloured, and the choice is remembered', async ({ page }) => {
  await openPhoto(page);
  await page.click('#lbMarkup');
  const fills = () => page.locator('#lbMarks > g[data-i]').evaluateAll(gs => gs.map(g => (g.querySelector('text') || g.querySelectorAll('polygon')[1]).getAttribute('fill')));
  await drag(page, await at(page, 0.1, 0.9), await at(page, 0.3, 0.5));            // red, the default
  await page.click('#mkColour');
  await expect(page.locator('#mkColours')).toBeVisible();
  await page.click('#mkColours [data-c="yellow"]');
  await expect(page.locator('#mkColours')).toBeHidden();
  await expect(page.locator('#mkColour')).toHaveAttribute('aria-label', 'Colour: Yellow');
  await drag(page, await at(page, 0.5, 0.9), await at(page, 0.7, 0.5));
  await page.click('#mkText'); await page.keyboard.press('Enter');
  expect(await fills(page)).toEqual(['#E5372B', '#FFD60A', '#FFD60A']);

  // Select the red arrow and make it blue: only that arrow changes, and undo puts it back.
  await page.mouse.click(...Object.values(await at(page, 0.2, 0.7)));
  await expect(page.locator('#mkColour')).toHaveAttribute('aria-label', 'Colour: Red');
  await page.click('#mkColour'); await page.click('#mkColours [data-c="blue"]');
  expect(await fills(page)).toEqual(['#0A84FF', '#FFD60A', '#FFD60A']);
  await page.click('#mkUndo');
  expect(await fills(page)).toEqual(['#E5372B', '#FFD60A', '#FFD60A']);

  // Saved, and the next photo starts with the last colour picked (blue).
  await page.click('#mkDone'); await page.click('#lbClose');
  await page.click('#sPhotos button');
  expect(await fills(page)).toEqual(['#E5372B', '#FFD60A', '#FFD60A']);
  await page.click('#lbMarkup');
  await expect(page.locator('#mkColour')).toHaveAttribute('aria-label', 'Colour: Blue');
  // Red is stored as no colour at all, so older versions of the app read these marks the same way.
  const stored = await page.evaluate(db => new Promise((res, rej) => {
    const open = indexedDB.open(db);
    open.onerror = () => rej(open.error);
    open.onsuccess = () => {
      const q = open.result.transaction('stops').objectStore('stops').getAll();
      q.onsuccess = () => res(q.result.flatMap(st => Object.values(st.marks || {})).flat().map(m => m.c ?? null));
    };
  }), brandOf().db);
  expect(stored).toEqual([null, 'yellow', 'yellow']);
});
