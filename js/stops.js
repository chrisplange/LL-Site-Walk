/* Observer: Pins (called stops in the code): creating them, the pin editor, saving edits, GPS, room dimensions. */
import { $, appear, esc, fmtDate, storageMsg, toast, twoTap, uid, vanish } from './util.js';
import { DIM_KEYS, dimsText, hasDims } from './dims.js';
import { dropURL, hydrate, idb } from './db.js';
import { S, sel, touch } from './state.js';
import { renderMap, renderSurvey, sheetById, syncSheet } from './sheets.js';
import { renderStops, startMove } from './plan.js';
import { openLightbox, photoMarks, photoName } from './photos.js';
import { driveSoon } from './drive.js';
import { scheduleSync } from './sync.js';
import { applyUpdate } from './shell.js';

/* ---------------- stops ---------------- */
async function createStop(x, y, kind) {
  const n = S.stops.reduce((m, p) => Math.max(m, p.n || 0), 0) + 1;
  const st = { id: uid(), surveyId: S.cur.id, n, x, y, sheetId: x != null ? S.cur.sheetId : null, zone: '', note: '', photos: [], issue: false, createdAt: new Date().toISOString(), gps: null };
  try { await idb.put('stops', st); } catch (e) { renderSurvey(); return toast(storageMsg(e)); }
  S.stops.push(st); await touch();
  if (kind && x != null) S.land = { id: st.id, kind };
  S.fresh = st.id;
  S.selId = st.id; renderSurvey(); openSheet();
  $('sZone').focus();
  if (S.cur.gps === true && navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(async pos => {
      const cur = S.stops.find(p => p.id === st.id); if (!cur) return;
      cur.gps = { lat: +pos.coords.latitude.toFixed(6), lon: +pos.coords.longitude.toFixed(6), acc: Math.round(pos.coords.accuracy) };
      await saveStopQ(cur);
      if (S.selId === cur.id) renderGps(cur);
    }, () => {}, { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
  }
}
/* Throws (after showing the error) so callers know the stop was not written. */
async function saveStop(st) {
  if (S.cur?.readonly && S.cur.id === st.surveyId) return;
  try { await idb.put('stops', JSON.parse(JSON.stringify(st))); }
  catch (e) { $('sSaved').textContent = 'Not saved'; toast(storageMsg(e)); throw e; }
  if (S.selId === st.id) $('sSaved').textContent = 'Saved on this device';
  if (S.cur && S.cur.id === st.surveyId) touch(); else touchClosed(st.surveyId);
}
const saveStopQ = st => saveStop(st).catch(() => {}); // fire-and-forget: the error is already shown
/* Mark a survey that is no longer open as edited (e.g. a photo finished saving after Back). */
async function touchClosed(id) {
  try {
    const r = await idb.get('surveys', id); if (!r || r.readonly) return;
    r.updatedAt = new Date().toISOString(); r.seq = (r.seq || 0) + 1;
    await idb.put('surveys', r); scheduleSync(5000); driveSoon();
  } catch (e) { toast(storageMsg(e)); }
}
const pending = new Map();
function schedule(st) {
  clearTimeout(pending.get(st.id));
  $('sSaved').textContent = 'Saving…';
  pending.set(st.id, setTimeout(() => { pending.delete(st.id); saveStopQ(st); }, 400));
}
function flushSaves() {
  flushLater();
  const done = [];
  for (const [id, t] of pending) {
    clearTimeout(t); pending.delete(id);
    const st = S.stops.find(p => p.id === id); if (st) done.push(saveStopQ(st));
  }
  return Promise.all(done);
}
/* Debounced survey-field saves (name, surveyor, sheet names), keyed so flushSaves can run them now. */
const later = new Map();
function debounce(key, fn, ms) { clearTimeout(later.get(key)?.t); later.set(key, { fn, t: setTimeout(() => { later.delete(key); fn(); }, ms) }); }
function flushLater() { for (const [k, v] of later) { clearTimeout(v.t); later.delete(k); v.fn(); } }

function openStop(id) { flushSaves(); const ps = S.stops.find(x => x.id === id); if (ps && ps.sheetId && S.cur.sheetId !== ps.sheetId && sheetById(ps.sheetId)) { S.cur.sheetId = ps.sheetId; syncSheet(); S.zoom = 1; touch(false); } S.selId = id; S.armed = false; renderSurvey(); openSheet(); }
function openSheet() { appear($('sheet')); $('sheet').scrollTop = 0; document.body.classList.add('editing'); renderSheet(true); }
function closeSheet() { flushSaves(); vanish($('sheet')); document.body.classList.remove('editing'); S.selId = null; setTimeout(applyUpdate, 300); scheduleSync(1500); }
/* After Done: show the plan (or, with no plan, the top of the survey with + New stop). */
function backToPlan() {
  requestAnimationFrame(() => {
    const target = S.cur && S.cur.mapId ? $('mapPanel') : null;
    if (!target) { window.scrollTo({ top: 0 }); return; }
    const bar = /** @type {HTMLElement | null} */ (document.querySelector('#surveyView .topbar'));
    const y = target.getBoundingClientRect().top + window.scrollY - (bar ? bar.offsetHeight : 0) - 8;
    window.scrollTo({ top: Math.max(0, y) });
  });
}

function renderGps(p) {
  $('sGps').textContent = p.gps ? `GPS ${p.gps.lat}, ${p.gps.lon} (±${p.gps.acc} m)` : (S.cur.gps === true ? 'GPS: waiting for a fix (optional)' : '');
}
function renderSheet(full) {
  const p = sel(); if (!p) { $('sheet').hidden = true; document.body.classList.remove('editing'); return; }
  $('sNum').textContent = 'Pin ' + p.n;
  $('sWhen').textContent = fmtDate(p.createdAt);
  if (full || document.activeElement !== $('sZone')) $('sZone').value = p.zone || '';
  if (full || document.activeElement !== $('sNote')) $('sNote').value = p.note || '';
  for (const [k] of DIM_KEYS) { const el = $('sDim' + k.toUpperCase()); if (full || document.activeElement !== el) el.value = (p.dims && p.dims[k]) || ''; }
  if (full) $('sDims').open = false;                       // tucked away each time a stop opens
  renderDimSum(p);
  const ph = p.photos || [];
  $('sPhotos').innerHTML = ph.map((id, i) => { const n = photoMarks(p, id).length; return `<button data-i="${i}" aria-label="Open photo ${i + 1}${n ? `, ${n} arrow${n === 1 ? '' : 's'}` : ''}"><img data-blob="${id}" alt="">${photoName(p, id) ? `<span class="cap">${esc(photoName(p, id))}</span>` : ''}${n ? `<span class="mk">↗${n > 1 ? n : ''}</span>` : ''}</button>`; }).join('');
  $('sPhotos').querySelectorAll('button').forEach(b => (b.onclick = () => openLightbox(+b.dataset.i)));
  hydrate($('sPhotos'));
  const zones = [...new Set(S.stops.map(x => x.zone).filter(Boolean))].filter(z => z !== p.zone).slice(-6);
  $('sChips').innerHTML = zones.map(z => `<button class="zchip" type="button">${esc(z)}</button>`).join('');
  $('sChips').querySelectorAll('.zchip').forEach((c, i) => (c.onclick = () => { $('sZone').value = zones[i]; setZone(zones[i]); }));
  renderGps(p);
  $('sIssue').checked = !!p.issue; $('sIssueBox').classList.toggle('on', !!p.issue);
  $('sMove').hidden = !S.cur.mapId;
  const ro = !!S.cur.readonly;
  for (const id of ['sZone', 'sNote', 'sDimW', 'sDimD', 'sDimH']) $(id).readOnly = ro;
  $('sDims').hidden = ro && !hasDims(p);
  $('sIssue').disabled = ro; $('sChips').hidden = ro;
  $('sMove').textContent = p.x == null ? 'Place on plan' : 'Move pin';
  if (full) { $('sStatus').textContent = ''; $('sStatus').className = 'status'; $('sSaved').textContent = ''; }
}
/* Collapsed row shows what's filled in, so the twirl never hides data. */
function renderDimSum(p) { const t = hasDims(p) ? dimsText(p) : 'Optional'; const el = $('sDimSum'); el.textContent = t; el.classList.toggle('set', hasDims(p)); }
function setZone(v) { const p = sel(); if (!p) return; p.zone = v; S.lastZone = v; schedule(p); renderStops(); }

function renderIssueCount() {
  const n = S.stops.filter(p => p.issue).length;
  $('cIssues').textContent = n; $('cIssuesWrap').hidden = !n;
  $('cIssuesLbl').textContent = n === 1 ? ' issue' : ' issues';
}

/* Start-up wiring (event handlers and the like): main.js calls this once every module has loaded. */
function start() {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSaves(); });
  window.addEventListener('pagehide', flushSaves);
  $('sClose').onclick = () => { closeSheet(); renderSurvey(); backToPlan(); };
  $('sZone').addEventListener('input', e => setZone(e.target.value.trim()));
  $('sNote').addEventListener('input', e => { const p = sel(); if (!p) return; p.note = e.target.value; schedule(p); });
  $('sZone').addEventListener('blur', () => { flushSaves(); });
  $('sNote').addEventListener('blur', () => { flushSaves(); renderStops(); });
  for (const [k] of DIM_KEYS) {
    const el = $('sDim' + k.toUpperCase());
    el.addEventListener('input', () => {
      const p = sel(); if (!p) return;
      const v = el.value.trim(), d = { ...(p.dims || {}) };
      if (v) d[k] = v; else delete d[k];
      if (Object.keys(d).length) p.dims = d; else delete p.dims;
      schedule(p); renderDimSum(p);
    });
    el.addEventListener('blur', () => { flushSaves(); renderStops(); });
    el.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return; e.preventDefault();
      const next = { W: 'sDimD', D: 'sDimH' }[k.toUpperCase()];
      if (next) $(next).focus(); else el.blur();
    });
  }
  $('sIssue').onchange = async () => {
    const p = sel(); if (!p) return;
    p.issue = $('sIssue').checked;
    $('sIssueBox').classList.toggle('on', p.issue);
    await saveStopQ(p);
    renderMap(); renderStops(); renderIssueCount();
  };
  $('sMove').onclick = startMove;
  twoTap($('sDel'), 'Delete pin', 'Tap again to delete', async () => {
    const p = sel(); if (!p) return;
    try {
      for (const id of (p.photos || [])) { await idb.del('blobs', id); dropURL(id); }
      await idb.del('stops', p.id);
      S.stops = S.stops.filter(x => x.id !== p.id);
      closeSheet(); await touch(); renderSurvey(); toast('Pin ' + p.n + ' deleted');
    } catch (e) { toast('Could not delete: ' + (e.message || e)); }
  });
}

export { backToPlan, closeSheet, createStop, debounce, flushSaves, openStop, renderIssueCount, renderSheet, saveStop, saveStopQ, start };
