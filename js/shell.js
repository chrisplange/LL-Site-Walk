/* Connectivity chip, install prompt, sign-in, service worker and updates. */
import { BRAND } from './config.js';
import { $, ls, toast, vanish } from './util.js';
import { BUSY, S } from './state.js';
import { G } from './plan.js';
import { flushSaves } from './stops.js';
import { SYNC } from './sync.js';

/* ---------------- connectivity, install, offline ---------------- */
/* Offline status: quiet when all is well. Green "Ready" once the app is stored for offline use, a grey pulsing dot
   while the first setup runs, red "Not ready" if setup failed, stalled (20 s online) or there's no signal yet. */
let swReady = false, swFailed = !('serviceWorker' in navigator), swStalled = false;
const NET_INFO = {
  ready: `Ready. ${BRAND.name} works with no signal and saves everything on this device.`,
  setup: `Saving ${BRAND.name} for offline use. Keep it open with a signal for a moment.`,
  fail: `Not ready for offline use yet. Open ${BRAND.name} with a signal and keep it open for a moment. Surveys still save on this device.`
};
const netState = () => swReady ? 'ready' : (swFailed || !navigator.onLine || swStalled) ? 'fail' : 'setup';
function renderNet() {
  const st = netState();
  for (const id of ['netChip', 'netChip2']) {
    const c = $(id);
    c.textContent = st === 'ready' ? 'Ready' : st === 'fail' ? 'Not ready' : '';
    c.className = 'chip ' + st;
    c.setAttribute('aria-label', NET_INFO[st]); c.title = NET_INFO[st];
  }
}

const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let deferredPrompt = null;
function renderInstall() {
  const b = $('installBanner');
  if (isStandalone() || ls.get('installDismissed', '') === '1') { b.hidden = true; return; }
  if (isIOS()) { $('installText').innerHTML = 'To install, tap <b>Share</b> in Safari, then <b>Add to Home Screen</b>.'; b.hidden = false; }
  else if (deferredPrompt) { $('installText').textContent = `Install ${BRAND.name} so it opens without a signal.`; $('installGo').hidden = false; b.hidden = false; }
}

/* Team sign-in (when the app is hosted behind a sign-in such as Cloudflare Access).
   The app opens from the phone's cache, so an expired sign-in never shows by itself; it only blocks updates.
   A request that gets redirected means the sign-in has expired; offer a button to sign in again. */
async function checkSignin() {
  try {
    const r = await fetch('sw.js?signin-check=' + Date.now(), { cache: 'no-store', redirect: 'manual', credentials: 'include' });
    $('signinBanner').hidden = !(r.type === 'opaqueredirect' || r.status === 401 || r.status === 403);
  } catch (_) { /* offline or blocked: leave it */ }
}

/* Updates: check for a new version on launch and every time the app comes back to the foreground
   (home-screen apps on iPhone usually resume rather than restart). When a new version takes over,
   reload into it right away, or as soon as the open stop / photo / report window is closed. */
const busyEditing = () => BUSY > 0 || !!SYNC.running || !!S.moving || S.armed || !!G.st || !$('sheet').hidden || !$('lb').hidden || !$('ready').hidden || !$('impAsk').hidden || S.importing || $('mapPanel').dataset.mode === 'pick' || $('mapPanel').dataset.mode === 'busy';
function applyUpdate() {
  if (!S.pendingReload) return;
  if (busyEditing()) return;
  flushSaves();
  toast('Updating to the latest version…', 1500);
  setTimeout(() => { if (busyEditing()) return; location.reload(); }, 600); // a task started meanwhile: wait for it
}

/* Start-up wiring (event handlers and the like): main.js calls this once every module has loaded. */
function start() {
  setTimeout(() => { swStalled = true; renderNet(); }, 20000);
  for (const id of ['netChip', 'netChip2']) {
    const c = $(id); c.setAttribute('role', 'button'); c.tabIndex = 0;
    const tell = () => toast(NET_INFO[netState()], 4000);
    c.onclick = tell; c.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tell(); } };
  }
  window.addEventListener('online', renderNet);
  window.addEventListener('offline', renderNet);
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredPrompt = e; renderInstall(); });
  $('installGo').onclick = async () => { if (!deferredPrompt) return; deferredPrompt.prompt(); await deferredPrompt.userChoice.catch(() => {}); deferredPrompt = null; vanish($('installBanner')); };
  $('installX').onclick = () => { ls.set('installDismissed', '1'); vanish($('installBanner')); };
  $('helpItem').onclick = () => { flushSaves(); location.href = 'guide.html'; };
  $('signinGo').onclick = () => { flushSaves(); location.href = './?signin=' + Date.now(); };
  /* After signing in, drop the ?signin marker from the address */
  if (/[?&]signin=/.test(location.search)) history.replaceState(null, '', location.pathname);
  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then(reg => {
      const check = () => { if (navigator.onLine) { reg.update().catch(() => {}); checkSignin(); } };
      check();
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      window.addEventListener('online', check);
      setInterval(() => { if (document.visibilityState === 'visible') check(); }, 30 * 60 * 1000); // left open all day
      return navigator.serviceWorker.ready;
    }).then(() => { swReady = true; renderNet(); }).catch(() => { swFailed = true; renderNet(); });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      swReady = true; renderNet();
      if (!hadController || S.pendingReload) return; // first install: nothing to reload
      S.pendingReload = true;
      if (busyEditing()) toast('A new version is ready. It will load when you close this window.', 4000);
      applyUpdate();
    });
  }
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
}

export { applyUpdate, renderInstall, renderNet, start };
