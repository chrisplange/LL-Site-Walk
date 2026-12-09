/* Service worker: caches the whole app so it opens with no signal.
   To ship an update, change VERSION (and APP_VERSION in js/config.js); phones pick it up the next time they open the app online.
   VERSION is "<brand>-<version>". Other apps on the same web address have their own caches, so only this brand's are cleared. */
const VERSION = 'observer-2.15.1';
const PREFIX = VERSION.slice(0, VERSION.lastIndexOf('-') + 1);
const OLD_NAMES = ['sitewalk-'];   // the cache's name in early versions (up to 2.4.0): nothing uses those now
const ASSETS = [
  './', './index.html', './manifest.webmanifest',
  './js/main.js', './js/pdfjs.js', './js/config.js', './js/brand.js', './js/util.js', './js/dims.js', './js/db.js', './js/state.js', './js/list.js', './js/survey.js', './js/sheets.js', './js/zoom.js', './js/plan.js', './js/settings.js', './js/stops.js', './js/photos.js', './js/planfile.js', './js/report.js', './js/files.js', './js/drive.js', './js/team.js', './js/sync.js', './js/shell.js',
  './vendor/jspdf.umd.min.js', './vendor/pdf-lib.min.js',
  './vendor/pdfjs/pdf.min.mjs', './vendor/pdfjs/pdf.worker.min.mjs', './vendor/pdfjs/wasm/jbig2.wasm', './vendor/pdfjs/wasm/openjpeg.wasm',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png', './icons/favicon.svg', './icons/favicon-32.png',
  './brand/ll-logo.svg', './brand/ll-logo-h.svg', './fonts/inter-var.woff2', './fonts/TimelessSerif-Medium.woff2',
  './fonts/report/Inter-Regular.ttf', './fonts/report/Inter-Bold.ttf', './fonts/report/Inter-Italic.ttf',
  './guide.html', './guide/1-new-survey.jpg', './guide/2-drop-pin.jpg', './guide/3-pin.jpg', './guide/4-photo.jpg', './guide/5-share-button.jpg', './guide/6-report-ready.jpg', './guide/7-export.jpg', './guide/8-list.jpg'
];
/* Some hosts (Cloudflare Pages) redirect /index.html to /. Browsers refuse to open a page from a
   cached redirect, so every file is stored as a clean, non-redirected copy. A redirect that lands on the wrong
   kind of file (a sign-in page in place of a script) fails the install, so the working copy stays. */
const KIND = { js: 'javascript', mjs: 'javascript', wasm: 'wasm|octet-stream', html: 'html', webmanifest: 'json', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg', woff2: 'font', ttf: 'font|octet-stream' }; // patterns: hosts send .ttf as font/ttf, font/sfnt, application/x-font-ttf or octet-stream
const kindOk = (a, r) => { const want = KIND[(a.match(/\.(\w+)$/) || [, 'html'])[1]]; return !want || RegExp(want).test(r.headers.get('content-type') || ''); };
const clean = (r, a) => !r.redirected ? r : a && !kindOk(a, r) ? Promise.reject(new Error(a + ' redirected to ' + r.url))
  : r.blob().then(b => new Response(b, { status: r.status, statusText: r.statusText, headers: r.headers }));
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(ASSETS.map(a =>
    /* ?v= gets past any copy a CDN still holds from the last version; the file is stored under its plain name */
    fetch(a + (a.includes('?') ? '&' : '?') + 'v=' + VERSION, { cache: 'reload' }).then(r => { if (!r.ok) throw new Error(a + ' ' + r.status); return clean(r, a); }).then(r => c.put(a, r))
  ))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => (k.startsWith(PREFIX) || OLD_NAMES.some(o => k.startsWith(o))) && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
/* Cache-first for everything: a weak signal on site never stalls the app. Only this version's own cache is read:
   other caches on the same address (another app's, an old one) can hold different files under the same names. */
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  /* Never touch the host's own pages, such as the Cloudflare Access sign-in (/cdn-cgi/…) */
  if (url.pathname.includes('/cdn-cgi/')) return;
  /* Sync requests always go to the server */
  if (url.pathname.startsWith(new URL(self.registration.scope).pathname + 'api/')) return;
  /* "?signin=…" skips the cache so a sign-in page (team access) can show, then loads the app fresh */
  if (req.mode === 'navigate' && url.searchParams.has('signin')) return;
  /* Only the app's own page and its how-to guide open from the cache; any other page goes to the network */
  const scope = new URL(self.registration.scope).pathname;
  if (req.mode === 'navigate' && url.pathname === scope + 'guide.html') {
    e.respondWith(caches.match('./guide.html', { cacheName: VERSION }).then(hit => hit ? clean(hit) : fetch(req)));
    return;
  }
  if (req.mode === 'navigate' && url.pathname !== scope && url.pathname !== scope + 'index.html') return;
  if (req.mode === 'navigate') {
    e.respondWith(caches.match('./', { cacheName: VERSION }).then(hit => hit || caches.match('./index.html', { cacheName: VERSION })).then(hit => hit ? clean(hit) : fetch(req)));
    return;
  }
  e.respondWith(caches.match(req, { cacheName: VERSION, ignoreSearch: true }).then(hit => hit || fetch(req)));
});
