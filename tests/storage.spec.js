// Where each brand keeps its data on the device. People's surveys live under these names: if one changed, the app
// would open empty. The expected names are written out in playwright.config.js, not read from the brand files.
import { test, expect, brandOf, openApp, newSurvey, addPinNoPlan, fillPin, closePin } from './helpers.js';
import { LIKENEW_SITE, ROOT } from './serve.js';

/** Every record in one store of an IndexedDB database, or null if the database or store isn't there. */
const readStore = (page, db, store) => page.evaluate(([db, store]) => new Promise(res => {
  const r = indexedDB.open(db);
  r.onupgradeneeded = () => { r.transaction.abort(); res(null); };   // no such database: don't leave an empty one
  r.onerror = () => res(null);
  r.onsuccess = () => {
    const d = r.result;
    if (!d.objectStoreNames.contains(store)) { d.close(); res(null); return; }
    const q = d.transaction(store).objectStore(store).getAll();
    q.onsuccess = () => { d.close(); res(q.result); };
  };
}), [db, store]);

test('saves surveys and settings under its own names, and finds surveys saved there', async ({ page }) => {
  const b = brandOf();
  await openApp(page);
  await page.click('#gearBtn');
  await page.getByRole('menuitemradio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await newSurvey(page, 'Reptile house', { plan: false, surveyor: 'Sam Field' });
  await addPinNoPlan(page);
  await fillPin(page, { location: 'Gecko tank', notes: 'Lamp out' });
  await closePin(page);

  // What the app wrote
  await expect.poll(async () => (await readStore(page, b.db, 'stops'))?.map(s => s.zone)).toEqual(['Gecko tank']);
  const surveys = await readStore(page, b.db, 'surveys');
  expect(surveys.map(s => s.name)).toEqual(['Reptile house']);
  const keys = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])));
  expect(keys[b.lsPrefix + 'surveyor']).toBe('Sam Field');
  expect(keys[b.themeKey]).toBe('dark');
  if (b.lsPrefix) expect(Object.keys(keys).filter(k => !k.startsWith(b.lsPrefix)), 'settings saved without the brand prefix').toEqual([]);
  const dbs = (await page.evaluate(() => indexedDB.databases())).map(d => d.name);
  expect(dbs).toEqual([b.db]);

  // What the app reads: a survey put straight into the database shows up, with the settings, after a restart
  await page.evaluate(([db, s]) => new Promise((res, rej) => {
    const r = indexedDB.open(db, 1);
    r.onsuccess = () => { const t = r.result.transaction('surveys', 'readwrite'); t.objectStore('surveys').put(s); t.oncomplete = () => { r.result.close(); res(); }; t.onerror = () => rej(t.error); };
  }), [b.db, { ...surveys[0], id: 'seeded-survey', name: 'Seeded survey' }]);
  await page.reload();
  await expect.poll(() => page.locator('#surveyList .scard .sname').allTextContents().then(a => a.sort())).toEqual(['Reptile house', 'Seeded survey']);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.click('#newBtn');
  await expect(page.locator('#nsSurveyor')).toHaveValue('Sam Field');
});

test('Observer and LikeNew on one web address keep apart, and neither clears the other\'s offline copy', async ({ page, ownServer }) => {
  test.skip(brandOf().brand !== 'observer', 'covers both brands; run once');
  ownServer.mounts['/Observer/'] = [ROOT];
  ownServer.mounts['/likenew/'] = [LIKENEW_SITE];
  const obs = ownServer.origin + '/Observer/', ln = ownServer.origin + '/likenew/';

  // Offline copies of older versions of each (Observer's caches were once called sitewalk-), and of some other
  // app on the same address. They hold stale files under the same names as today's; those must never be served.
  await page.goto(obs + 'manifest.webmanifest');
  await page.evaluate(async ([obs, ln]) => {
    const stale = (name) => new Response(JSON.stringify({ name }), { headers: { 'content-type': 'application/manifest+json' } });
    for (const n of ['observer-0.0.1', 'sitewalk-2.4.0', 'likenew-0.0.1', 'otherapp-1']) {
      const c = await caches.open(n);
      await c.put(obs + 'manifest.webmanifest', stale('stale ' + n));
      await c.put(ln + 'manifest.webmanifest', stale('stale ' + n));
    }
  }, [obs, ln]);

  await openApp(page, obs);
  await expect(page.locator('#netChip')).toHaveText('Ready', { timeout: 15_000 });
  await newSurvey(page, 'Observer survey');
  await openApp(page, ln);
  await expect(page.locator('#netChip')).toHaveText('Ready', { timeout: 15_000 });
  await expect(page.locator('#surveyList')).toContainText('No surveys yet');
  await newSurvey(page, 'LikeNew survey');

  const names = await page.evaluate(async () => (await caches.keys()).sort());
  expect(names.filter(n => !/^(observer|likenew)-\d/.test(n) || /-0\.0\.1$/.test(n))).toEqual(['otherapp-1']);   // each cleared only its own old copies
  expect(names.filter(n => n.startsWith('observer-'))).toHaveLength(1);
  expect(names.filter(n => n.startsWith('likenew-'))).toHaveLength(1);

  const manifestName = () => page.evaluate(async () => (await (await fetch('manifest.webmanifest')).json()).name);
  await openApp(page, obs);
  await expect(page.locator('#surveyList .scard .sname')).toHaveText(['Observer survey']);
  expect(await manifestName()).toBe('Observer');   // from its own cache, not a stale one
  await openApp(page, ln);
  await expect(page.locator('#surveyList .scard .sname')).toHaveText(['LikeNew survey']);
  expect(await manifestName()).toBe('LikeNew');
  expect((await page.evaluate(() => indexedDB.databases())).map(d => d.name).sort()).toEqual(['likenew', 'sitewalk']);
});
