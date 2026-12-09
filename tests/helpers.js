// Shared steps for the end-to-end tests. Each test gets a fresh browser profile, so it starts with no surveys.
import { test as base, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { defaultMounts, startServer } from './serve.js';

export { expect };
/** What the tests expect of the brand under test (playwright.config.js → metadata): name, path, storage names. */
export const brandOf = (testInfo = base.info()) => testInfo.project.metadata;
export const PLAN_PNG = 'icons/icon-512.png';
export const PHOTO_A = 'icons/icon-192.png';
export const PHOTO_B = 'icons/apple-touch-icon.png';
export const PLAN_PDF_3_PAGES = 'tests/fixtures/plans-3-pages.pdf';   // sheets labelled Level 1, Level 2, Roof
/* One page, as in a scanned drawing: a JPEG 2000 colour image on the left (red block on blue) and a CCITT fax
   black-and-white image on the right (black block on white). pdf.js decodes both with its WebAssembly decoders. */
export const PLAN_PDF_SCANNED = 'tests/fixtures/plan-scanned-images.pdf';

/* `page` fails the test on any uncaught error in the app, the most common sign of a broken change.
   When a test fails, the app's console messages and its last on-screen message (toast) go into the test output,
   so a failure on GitHub can be understood from the log alone. */
export const test = base.extend({
  page: async ({ page }, use, testInfo) => {
    const errors = [], consoleLog = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => consoleLog.push(`[${m.type()}] ${m.text()}`.slice(0, 500)));
    await use(page);
    /* Once a test has stopped its own server, WebKit (in Playwright) reports each request that can't connect as an
       uncaught error, even when the app catches it. Those are left out; any other error still fails the test. */
    const stoppedAt = testInfo.annotations.find(a => a.type === 'site stopped')?.description;
    if (stoppedAt && testInfo.project.use.browserName === 'webkit') {
      const host = new URL(stoppedAt).host;   // the errors name the address that refused, e.g. "…localhost:43463/api/me…"
      const isNoise = m => m === 'TypeError: Load failed' || m.includes(host + '/');
      for (let i = errors.length - 1; i >= 0; i--) if (isNoise(errors[i])) consoleLog.push('[ignored page error] ' + errors.splice(i, 1)[0]);
    }
    if (testInfo.status !== testInfo.expectedStatus || errors.length) {
      const toast = await page.locator('#toast').textContent({ timeout: 1000 }).catch(() => null);
      console.log(`\n--- ${testInfo.title} [${testInfo.project.name}]\nLast toast: ${toast || '(none)'}\nConsole:\n${consoleLog.join('\n') || '(empty)'}\n---`);
    }
    expect(errors, 'uncaught errors in the app').toEqual([]);
  },
  /* A copy of the site (of the brand under test) on its own server, for offline tests: go there, wait for Ready, then stop() it. With the
     server gone, everything has to come from the phone's offline cache, as on a site with no signal. (Playwright's
     own offline switch doesn't work for this in WebKit.) */
  ownServer: async ({}, use, testInfo) => {
    const mounts = defaultMounts();
    const server = await startServer(0, mounts);
    const sockets = new Set();
    server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
    let stopped = false;
    const close = () => new Promise(res => {
      if (stopped) return res();
      stopped = true; server.close(() => res()); for (const s of sockets) s.destroy();
    });
    const origin = `http://localhost:${server.address().port}`, url = origin + brandOf(testInfo).path;
    const stop = () => { testInfo.annotations.push({ type: 'site stopped', description: url }); return close(); };
    /* mounts: what each web path serves (see tests/serve.js); change it to put another version in place */
    await use({ url, origin, mounts, stop });
    await close();
  },
});

/** Opens the app (at `url`, or the test server) and waits until the Surveys screen has loaded from storage. */
export async function openApp(page, url = './') {
  await page.goto(url);
  await expect(page.locator('#surveyList')).not.toBeEmpty();
}

/** Creates a survey from the Surveys screen and waits for it to open. */
export async function newSurvey(page, name, { plan = true, surveyor = 'Test Surveyor' } = {}) {
  await page.click('#newBtn');
  await page.fill('#nsName', name);
  await page.fill('#nsSurveyor', surveyor);
  await page.check(plan ? '#nsModePlan' : '#nsModeNoPlan');
  await page.getByRole('button', { name: 'Create survey' }).click();
  await expect(page.locator('#surveyView')).toBeVisible();
  await expect(page.locator('#svName')).toHaveValue(name);
}

/** Loads a plan image (or a one-page PDF) into a survey that has no sheet yet. */
export async function loadPlan(page, file = PLAN_PNG) {
  await page.setInputFiles('#mapFile', file);
  await expect(page.locator('#mapInner')).toBeVisible();
}

/** Drops a new pin at a spot on the plan, given as fractions of its width and height. The pin editor opens. */
export async function dropPin(page, fx, fy) {
  await page.click('#addBtn');
  const box = await page.locator('#mapInner').boundingBox();
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
  await expect(page.locator('#sheet')).toBeVisible();
}

/** Adds a pin to a survey without a plan. The pin editor opens. */
export async function addPinNoPlan(page) {
  await page.click('#addBtn');
  await expect(page.locator('#sheet')).toBeVisible();
}

/** Fills in the open pin editor. */
export async function fillPin(page, { location, notes, issue, photos } = {}) {
  if (location != null) await page.fill('#sZone', location);
  if (notes != null) await page.fill('#sNote', notes);
  if (issue) await page.check('#sIssue');
  if (photos) {
    const before = await page.locator('#sPhotos button').count();
    await page.setInputFiles('#libFile', photos);
    await expect(page.locator('#sPhotos button')).toHaveCount(before + photos.length);
  }
}

export async function closePin(page) {
  await page.click('#sClose');
  await expect(page.locator('#sheet')).toBeHidden();
}

/** The pin list under the plan, one entry per pin: its number and location. It can lag a moment behind a tap:
    check it with expect.poll(() => pinList(page)), which retries, rather than expect(await pinList(page)). */
export async function pinList(page) {
  return page.locator('#stopList .stop').evaluateAll(els => els.map(e => ({
    n: e.querySelector('.num')?.textContent.trim(),
    zone: (z => { if (!z) return undefined; z = z.cloneNode(true); z.querySelectorAll('.tag').forEach(t => t.remove()); return z.textContent.trim(); })(e.querySelector('.zone')),
    issue: e.classList.contains('issue'),
  })));
}

/** Taps Save / open on the "ready" sheet and returns the downloaded file as { name, bytes }. */
async function saveReady(page) {
  await expect(page.locator('#ready')).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#readySave')]);
  const bytes = await readFile(await download.path());
  await page.click('#readyClose');
  await expect(page.locator('#ready')).toBeHidden();
  return { name: download.suggestedFilename(), bytes };
}

/** Builds the report for the open survey and returns the PDF. */
export async function buildReport(page) {
  // A spinner while it builds… (watched from before the tap: a small report can be ready before a check after it)
  await page.locator('#reportBtn').evaluate(b => {
    window.__sawBusy = false;
    new MutationObserver((_, o) => { if (b.getAttribute('aria-busy') === 'true') { window.__sawBusy = true; o.disconnect(); } }).observe(b, { attributes: true });
  });
  await page.click('#reportBtn');
  await expect(page.locator('#readyTitle')).toHaveText('Report ready', { timeout: 60_000 });
  expect(await page.evaluate(() => window.__sawBusy), 'the share button showed a spinner while building').toBe(true);
  await expect(page.locator('#reportBtn')).not.toHaveAttribute('aria-busy');        // …and the share icon again once it's done
  return saveReady(page);
}

/** Opens Survey settings (a collapsible section under the plan). */
export async function openSettings(page) {
  await page.locator('#settings > summary').click();
  await expect(page.locator('#settings')).toHaveAttribute('open', '');
}

/** Exports the open survey as a .sitewalk file. */
export async function exportSurvey(page) {
  await openSettings(page);
  await page.click('#exportBtn');
  await expect(page.locator('#readyTitle')).toHaveText('Survey file ready', { timeout: 60_000 });
  return saveReady(page);
}

/** Reads a PDF with the app's own copy of pdf.js: the number of pages and the text on each. */
export async function readPdf(page, bytes) {
  return page.evaluate(async (b64) => {
    const data = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const { openPdf, closePdf } = await import(new URL('js/pdfjs.js', location.href).href);
    const pdf = await openPdf(data);
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const content = await (await pdf.getPage(i)).getTextContent();
      pages.push(content.items.map(it => it.str).join(' '));
    }
    await closePdf(pdf);
    return pages;
  }, Buffer.from(bytes).toString('base64'));
}

/** The colour [r, g, b] of the open sheet's stored plan picture at a spot, given as fractions of its width and height. */
export async function planColour(page, fx, fy) {
  return page.locator('#mapImg').evaluate(async (im, [fx, fy]) => {
    await im.decode();
    const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
    const x = c.getContext('2d'); x.drawImage(im, 0, 0);
    return [...x.getImageData(Math.round(fx * c.width), Math.round(fy * c.height), 1, 1).data.slice(0, 3)];
  }, [fx, fy]);
}
