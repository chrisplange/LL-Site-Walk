// Photo markup (Markup in the photo viewer): arrows and text labels that can be drawn, moved, resized, deleted,
// undone and redone, and that are saved with the pin. The header stays the same height throughout.
import { test, expect, brandOf, openApp, newSurvey, addPinNoPlan, fillPin, closePin, buildReport, PHOTO_A } from './helpers.js';

/** Opens the pin's first photo and waits for it to load (marks are drawn once it has) */
async function reopenPhoto(page) {
  await page.click('#sPhotos button');
  await expect(page.locator('#lb')).toBeVisible();
  await expect.poll(() => page.locator('#lbImg').evaluate(i => i.complete && i.naturalWidth)).toBeGreaterThan(0);
}
async function openPhoto(page) {
  await openApp(page);
  await newSurvey(page, 'Markup', { plan: false });
  await addPinNoPlan(page);
  await fillPin(page, { location: 'Plant room', photos: [PHOTO_A] });
  await reopenPhoto(page);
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
  await reopenPhoto(page);
  expect((await marks(page))[0].x2).toBeCloseTo(900, -1);
});

test('add a text label, type in it, move it, resize it and delete it', async ({ page }) => {
  await openPhoto(page);
  await page.click('#lbMarkup');
  await page.click('#mkText');
  await expect(page.locator('#mkTextIn')).toBeFocused();
  await page.keyboard.type('Main switch');
  await page.keyboard.press('Enter');
  // Started with a tap, so no keyboard hints or focus ring on the photo afterwards (as on a phone after the keyboard's Done)
  await expect(page.locator('#lbPic')).not.toBeFocused();
  await expect(page.locator('#lbHint')).not.toContainText('Arrow keys');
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
  await reopenPhoto(page);
  expect(await fills(page)).toEqual(['#E5372B', '#FFD60A', '#FFD60A']);
  await page.click('#lbMarkup');
  await expect(page.locator('#mkColour')).toHaveAttribute('aria-label', 'Colour: Blue');
  // Red is stored as no colour at all, so older versions of the app read these marks the same way. Arrows are in
  // p.marks (which older versions know) and labels in p.labels (which they leave alone).
  expect(await stored(page)).toEqual({ marks: [null, 'yellow'], labels: [{ c: 'yellow', text: 'Text' }] });
});

/** What is saved for the photos of every pin: arrow colours from p.marks, labels from p.labels */
const stored = page => page.evaluate(db => new Promise((res, rej) => {
  const open = indexedDB.open(db);
  open.onerror = () => rej(open.error);
  open.onsuccess = () => {
    const q = open.result.transaction('stops').objectStore('stops').getAll();
    q.onsuccess = () => res({
      marks: q.result.flatMap(st => Object.values(st.marks || {})).flat().map(m => m.c ?? null),
      labels: q.result.flatMap(st => Object.values(st.labels || {})).flat().map(m => ({ c: m.c ?? null, text: m.text })),
    });
  };
}), brandOf().db);
/** Reaches the photo with the Tab key, as a keyboard user does (Done comes just before it) */
async function tabToPhoto(page) {
  await page.focus('#mkDone'); await page.keyboard.press('Tab');
  await expect(page.locator('#lbPic')).toBeFocused();
}
/** A tap on a button that leaves the focus where it was, as on iPhone (where the keyboard stays up) */
const tapKeepingFocus = (page, sel) => page.locator(sel).evaluate(b => b.click());

test('on iPhone, undo and redo while still typing a label treat the typing as one step', async ({ page }) => {
  await openPhoto(page);
  await page.click('#lbMarkup');
  await page.click('#mkText');
  await page.keyboard.type('Crack');
  await expect(page.locator('#mkTextIn')).toBeFocused();
  await tapKeepingFocus(page, '#mkUndo');
  expect((await marks(page)).map(m => m.text)).toEqual(['Text']);
  await expect(page.locator('#mkRedo')).toBeEnabled();
  await tapKeepingFocus(page, '#mkRedo');
  expect((await marks(page)).map(m => m.text)).toEqual(['Crack']);

  // Undo the label, start typing in a new one, then Redo: the typing wins and the old redo is gone.
  await tapKeepingFocus(page, '#mkUndo'); await tapKeepingFocus(page, '#mkUndo');
  expect(await marks(page)).toEqual([]);
  await page.click('#mkText'); await page.keyboard.type('Leak');
  await tapKeepingFocus(page, '#mkRedo');
  expect((await marks(page)).map(m => m.text)).toEqual(['Leak']);
  await expect(page.locator('#mkRedo')).toBeDisabled();

  // Typing, then Delete with the keyboard still up: undo brings back the typed words, then the label as added.
  await page.mouse.click(...Object.values(await at(page, 0.5, 0.5)));   // select it
  await page.mouse.click(...Object.values(await at(page, 0.5, 0.5)));   // and type in it
  await page.keyboard.press('End'); await page.keyboard.type(' 2');
  await tapKeepingFocus(page, '#mkDel');
  expect(await marks(page)).toEqual([]);
  await tapKeepingFocus(page, '#mkUndo');
  expect((await marks(page)).map(m => m.text)).toEqual(['Leak 2']);
  await tapKeepingFocus(page, '#mkUndo');
  expect((await marks(page)).map(m => m.text)).toEqual(['Leak']);
});

test('emptying a label and moving on leaves no stray marks', async ({ page }) => {
  await openPhoto(page);
  await page.click('#lbMarkup');
  // Empty a new label, then tap + Text with the keyboard still up: the empty one goes, the new one is ready to type in.
  await page.click('#mkText'); await page.fill('#mkTextIn', '');
  await tapKeepingFocus(page, '#mkText');
  await page.keyboard.type('Second');
  await page.keyboard.press('Enter');
  expect((await marks(page)).map(m => m.text)).toEqual(['Second']);
  // Empty it, then tap the photo to finish: the label goes and no arrow appears.
  await page.mouse.click(...Object.values(await at(page, 0.5, 0.5)));
  await page.mouse.click(...Object.values(await at(page, 0.5, 0.5)));
  await page.fill('#mkTextIn', '');
  await page.locator('#lbPic').evaluate((pic, p) => {
    const o = { bubbles: true, clientX: p.x, clientY: p.y, button: 0 };
    pic.dispatchEvent(new MouseEvent('mousedown', o)); window.dispatchEvent(new MouseEvent('mouseup', o));
  }, await at(page, 0.8, 0.8));
  expect(await marks(page)).toEqual([]);
});

test('a label stays inside the photo, so the report shows all of it', async ({ page }) => {
  await openPhoto(page);
  await page.click('#lbMarkup');
  await page.click('#mkText'); await page.keyboard.type('Crack along the wall'); await page.keyboard.press('Enter');
  await drag(page, await at(page, 0.5, 0.5), await at(page, 1.3, 1.3));     // far past the bottom right corner
  const inside = await page.evaluate(() => {
    const st = document.getElementById('lbStage').getBoundingClientRect(), t = document.querySelector('#lbMarks text').getBoundingClientRect();
    return t.left >= st.left - 1 && t.right <= st.right + 1 && t.top >= st.top - 1 && t.bottom <= st.bottom + 1;
  });
  expect(inside).toBe(true);
});

test('keyboard: pick, move, resize and delete marks; Escape cancels a drag', async ({ page }) => {
  await openPhoto(page);
  await page.click('#lbMarkup');
  await tabToPhoto(page);
  await page.keyboard.press('a');                          // an arrow at the middle
  expect(await marks(page)).toHaveLength(1);
  const x2 = (await marks(page))[0].x2;
  await page.keyboard.press('Shift+ArrowLeft');            // selected: move it 5% left
  expect((await marks(page))[0].x2).toBeCloseTo(x2 - 50, -1);
  await page.keyboard.press('t'); await page.keyboard.type('Gap'); await page.keyboard.press('Enter');
  await tabToPhoto(page);
  await page.keyboard.press(']');                          // the first mark (the arrow)
  await expect(page.locator('#lbMarks .sel .dot')).toHaveCount(2);
  await page.keyboard.press(']');                          // the label
  await expect(page.locator('#lbMarks .sel .dot')).toHaveCount(1);
  const size = (await marks(page))[1].size;
  await page.keyboard.press('+');
  expect((await marks(page))[1].size).toBeGreaterThan(size);
  await page.keyboard.press('Delete');
  expect((await marks(page)).map(m => m.text ?? 'arrow')).toEqual(['arrow']);

  // Escape in the middle of drawing: nothing is drawn, and nothing goes on the undo list.
  const p0 = await at(page, 0.1, 0.9), p1 = await at(page, 0.4, 0.4);
  await page.mouse.move(p0.x, p0.y); await page.mouse.down(); await page.mouse.move(p1.x, p1.y, { steps: 5 });
  expect(await marks(page)).toHaveLength(2);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await marks(page)).toHaveLength(1);
  await expect(page.locator('#lb')).toHaveClass(/marking/);
});

test('touch: draw with a finger; a second finger stops the drag and puts it back', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'touch is sent through Chrome’s DevTools protocol');
  await openPhoto(page);
  await page.click('#lbMarkup');
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, id) => ({ x: p.x, y: p.y, id })) });
  const a = await at(page, 0.2, 0.8), b = await at(page, 0.6, 0.4);
  await touch('touchStart', [a]);
  for (let i = 1; i <= 6; i++) await touch('touchMove', [{ x: a.x + (b.x - a.x) * i / 6, y: a.y + (b.y - a.y) * i / 6 }]);
  await touch('touchEnd', []);
  expect(await marks(page)).toHaveLength(1);
  // Start moving it, then a second finger lands on the photo (a pinch): the arrow goes back to where it was.
  const before = await marks(page), mid = await at(page, 0.4, 0.6), moved = { x: mid.x + 40, y: mid.y };
  await touch('touchStart', [mid]); await touch('touchEnd', []);              // select it
  await touch('touchStart', [mid]); await touch('touchMove', [moved]);
  await touch('touchStart', [moved, { x: mid.x + 120, y: mid.y }]);
  await touch('touchEnd', []);
  expect(await marks(page)).toEqual(before);
  // The same with the second finger on the header, outside the photo, lifting the photo finger first.
  const cap = await page.locator('#mkDone').boundingBox(), off = { x: cap.x - 60, y: cap.y + cap.height / 2 };
  await touch('touchStart', [mid]); await touch('touchMove', [moved]);
  await touch('touchStart', [moved, off]);
  await touch('touchMove', [off]);                                            // photo finger lifts
  await touch('touchEnd', []);
  expect(await marks(page)).toEqual(before);
  await expect(page.locator('#mkUndo')).toBeEnabled();
  await page.click('#mkUndo');
  expect(await marks(page)).toEqual([]);                                      // only the drawing was an undo step
});

test('keyboard, continued: typing hands back to the photo, nudges are one undo step, arrows turn and never vanish', async ({ page }) => {
  await openPhoto(page);
  await expect(page.locator('#lbPic')).not.toHaveAttribute('tabindex');        // no tab stop on the photo outside Markup
  await page.click('#lbMarkup');
  await tabToPhoto(page);
  await page.keyboard.press('t'); await page.keyboard.type('Vent'); await page.keyboard.press('Enter');
  await expect(page.locator('#lbPic')).toBeFocused();                           // so the keys below still work
  await page.keyboard.press('a');
  const arrow = async () => (await marks(page)).find(m => m.x1 !== undefined);   // drawn below the label
  const start = await arrow();
  for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight');           // a run of presses…
  await page.keyboard.press('Alt+ArrowUp');                                      // …and the tip turned up
  const moved = await arrow();
  expect(moved.x1).toBeCloseTo(start.x1 + 80, -1);
  expect(moved.y2).toBeCloseTo(start.y2 - 10, -1); expect(moved.y1).toBeCloseTo(start.y1, -1);
  await page.click('#mkUndo');                                                   // …is one undo step
  expect(await arrow()).toEqual(start);
  await tabToPhoto(page); await page.keyboard.press(']');                     // the first mark: the arrow
  for (let i = 0; i < 80; i++) await page.keyboard.press('-');                  // as short as it goes: still an arrow you can see
  const a = await arrow();
  expect(Math.hypot(a.x2 - a.x1, (a.y2 - a.y1))).toBeGreaterThan(25);
  const shortest = Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
  await page.keyboard.press('-');                                               // at the shortest: '-' leaves it be (never longer)
  const c = await arrow();
  expect(Math.hypot(c.x2 - c.x1, c.y2 - c.y1)).toBeLessThanOrEqual(shortest + 0.5);
  for (let i = 0; i < 3; i++) await page.keyboard.press('+');
  const b = await arrow();
  expect(Math.hypot(b.x2 - b.x1, b.y2 - b.y1)).toBeGreaterThan(Math.hypot(a.x2 - a.x1, a.y2 - a.y1) * 1.2);
});

test('a toolbar button pressed from the keyboard mid-drag, and closing the colours from the photo, are handled', async ({ page }) => {
  await openPhoto(page);
  await page.click('#lbMarkup');
  await drag(page, await at(page, 0.1, 0.9), await at(page, 0.4, 0.5));
  await page.click('#mkUndo'); await page.focus('#mkRedo');
  const p0 = await at(page, 0.5, 0.9), p1 = await at(page, 0.8, 0.5);
  await page.mouse.move(p0.x, p0.y); await page.mouse.down(); await page.mouse.move(p1.x, p1.y, { steps: 4 });
  await page.keyboard.press('Enter');                                            // ignored while drawing
  await page.mouse.move(p1.x + 10, p1.y, { steps: 2 }); await page.mouse.up();
  expect(await marks(page)).toHaveLength(1);                                      // just the new arrow: redo didn't run mid-drag
  // Colours open, then a tap on the photo closes them: the keyboard is back on the colour button, not a hidden swatch.
  await page.click('#mkColour');
  await expect(page.locator('#mkColours [aria-pressed="true"]')).toBeFocused();
  await page.mouse.click(...Object.values(await at(page, 0.5, 0.2)));
  await expect(page.locator('#mkColours')).toBeHidden();
  expect(await page.evaluate(() => document.activeElement.closest('#mkColours'))).toBeNull();
});

test('a colour picked straight after keyboard nudges is its own undo step, after the nudges', async ({ page }) => {
  await openPhoto(page);
  await page.click('#lbMarkup');
  await tabToPhoto(page);
  await page.keyboard.press('a');
  const start = (await marks(page))[0];
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  await page.click('#mkColour'); await page.click('#mkColours [data-c="blue"]');   // within the half-second the nudges wait
  const fill = () => page.locator('#lbMarks > g[data-i] polygon').nth(1).getAttribute('fill');
  expect(await fill()).toBe('#0A84FF');
  await page.click('#mkUndo');                                                      // the colour first…
  expect(await fill()).toBe('#E5372B');
  expect((await marks(page))[0].x1).toBeCloseTo(start.x1 + 20, -1);
  await page.click('#mkUndo');                                                      // …then the nudges
  expect((await marks(page))[0]).toEqual(start);
});
