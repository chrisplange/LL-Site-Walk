/* Observer: Opening a survey, and the long-press menu on the start screen. */
import { $, appear, calm, esc, toast, twoTap, vanish } from './util.js';
import { clearURLs, idb } from './db.js';
import { S, show } from './state.js';
import { migrateSheets, renderSurvey, showList, syncSheet } from './sheets.js';
import { deleteSurveyAction } from './settings.js';

/* ---------------- survey view ---------------- */
async function openSurvey(id) {
  clearURLs();
  S.cur = await idb.get('surveys', id);
  if (!S.cur) { toast('That survey could not be found'); return showList(); }
  S.stops = (await idb.byIndex('stops', 'surveyId', id)).sort((a, b) => a.n - b.n);
  S.selId = null; S.armed = false; S.moving = null; S.zoom = 1;
  const z = [...S.stops].reverse().find(p => p.zone); S.lastZone = z ? z.zone : '';
  if (!S.cur.readonly) migrateSheets(); else syncSheet();
  const ro = !!S.cur.readonly;
  document.body.classList.toggle('ro', ro);
  $('roBanner').hidden = !ro;
  if (ro) $('roBanner').innerHTML = `<p>Shared by <b>${esc(S.cur.owner || 'a teammate')}</b> · read-only. You can look through it and build the report.</p>`;
  $('svName').readOnly = ro; $('lbName').readOnly = ro;
  twoTap($('delSurvey'), ro ? 'Remove from this device' : 'Delete survey', ro ? 'Tap again to remove' : 'Tap again to delete for good', deleteSurveyAction);
  $('delHint').textContent = ro ? 'It stays available to the team. Open it from Team surveys to download it again.'
    : S.cur.remote ? 'Deleting removes the survey from all your devices and your account for good. Build and share the report first.'
    : 'Deleting removes the plan, pins and photos from this device for good. Build and share the report first.';
  $('mapPanel').dataset.mode = ''; $('settings').open = false; S.fileMode = 'add'; S.sheetKey = '';
  show('survey'); renderSurvey(true);
}
/* ---- Long press (or right-click) a survey on the start screen: a menu to open it, share its report,
   or jump to its options. The card lifts, everything behind blurs, and a tap anywhere else closes it. ---- */
const CM = { t: 0, card: null, until: 0 };
const cardHeld = () => Date.now() < CM.until;
function openCardMenu(c) {
  const menu = $('cardMenu'); if (CM.card) return;
  CM.card = c; CM.lifting = true; CM.until = Date.now() + 600; // the finger lifting must not also open the survey
  if (navigator.vibrate) try { navigator.vibrate(10); } catch (_) {}
  $('cardMenuName').textContent = c.querySelector('.sname')?.textContent || 'Survey';
  menu.querySelector('[data-act=share]').disabled = !+c.dataset.stops; // nothing to report yet
  c.classList.add('held'); appear($('cardScrim')); appear(menu);
  /* Under the card if it fits, else above it; always inside the screen. */
  const r = c.getBoundingClientRect(), m = menu.getBoundingClientRect(), pad = 12;
  const below = r.bottom + 8 + m.height <= innerHeight - pad;
  const top = below ? r.bottom + 8 : Math.max(pad, r.top - 8 - m.height);
  const left = Math.min(Math.max(pad, r.left + 8), innerWidth - m.width - pad);
  menu.style.transform = ''; menu.style.left = left + 'px'; menu.style.top = top + 'px';
  menu.style.transformOrigin = (below ? 'top' : 'bottom') + ' left';
  (menu.querySelector('[data-act]:not([disabled])')).focus({ preventScroll: true });
}
function closeCardMenu(refocus) {
  const c = CM.card; if (!c) return; CM.card = null;
  vanish($('cardMenu'), 140); vanish($('cardScrim'), 180);
  c.classList.remove('held'); if (refocus) c.focus();
}
async function cardAction(id, act) {
  await openSurvey(id); if (!S.cur || S.cur.id !== id) return;
  if (act === 'share') { if (S.stops.length) $('reportBtn').click(); }   // builds the PDF, then offers Share / Save
  else if (act === 'options') {
    $('settings').open = true;
    requestAnimationFrame(() => $('settings').scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' }));
  }
}

/* Start-up wiring (event handlers and the like): main.js calls this once every module has loaded. */
function start() {
  (function attachCardMenu() {
    const L = $('surveyList'), menu = $('cardMenu'), scrim = $('cardScrim');
    const cancelPress = () => { clearTimeout(CM.t); if (CM.press) CM.press.classList.remove('pressing'); CM.press = null; };
    L.addEventListener('pointerdown', e => {
      const c = e.target.closest('.scard'); if (!c || !L.contains(c) || e.pointerType === 'mouse' || !e.isPrimary) return;
      cancelPress(); CM.press = c; CM.x = e.clientX; CM.y = e.clientY;
      CM.t = setTimeout(() => { c.classList.add('pressing'); CM.t = setTimeout(() => { cancelPress(); openCardMenu(c); }, 300); }, 150);
    });
    L.addEventListener('pointermove', e => { if (CM.press && Math.hypot(e.clientX - CM.x, e.clientY - CM.y) > 10) cancelPress(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => L.addEventListener(t, cancelPress));
    window.addEventListener('pointerup', () => { if (CM.lifting) { CM.lifting = false; CM.until = Date.now() + 400; } }, true); // swallow the click from the finger that opened the menu
    L.addEventListener('scroll', cancelPress, { passive: true }); window.addEventListener('scroll', cancelPress, { passive: true });
    L.addEventListener('contextmenu', e => {
      const c = e.target.closest('.scard'); if (!c) return;
      e.preventDefault(); if (CM.card) return; cancelPress(); openCardMenu(c);
    });
    scrim.addEventListener('click', () => closeCardMenu());
    document.addEventListener('keydown', e => { if (CM.card && e.key === 'Escape') closeCardMenu(true); });
    window.addEventListener('resize', () => { if (CM.card) closeCardMenu(); });
    menu.querySelectorAll('[data-act]').forEach(b => (b.onclick = () => { const id = CM.card && CM.card.dataset.id, act = b.dataset.act; closeCardMenu(); if (id) cardAction(id, act); }));
  })();
}

export { cardHeld, closeCardMenu, CM, openSurvey, start };
