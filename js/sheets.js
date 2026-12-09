/* The survey screen: plan sheets and their tabs, drawing the plan and its pins, back to the list, the Appearance menu. */
import { $, appear, esc, uid, vanish } from './util.js';
import { blobURL, clearURLs, idb } from './db.js';
import { S, show, touch } from './state.js';
import { renderList } from './list.js';
import { applyZoom, attachPinch, closeDetailDocs, justPinched, onMapTap, scheduleDetail, setZoom, zMax } from './zoom.js';
import { attachPinDrag, cancelPinDrag, G, movingStop, pinDragged, renderStops } from './plan.js';
import { renderSettings } from './settings.js';
import { closeSheet, debounce, flushSaves, openStop, renderIssueCount, renderSheet } from './stops.js';
import { driveSoon } from './drive.js';
import { scheduleSync } from './sync.js';

/* ---- plan sheets: a survey can hold several plan sheets; each pin belongs to one ---- */
function curSheet() { const s = S.cur; return s?.sheets?.find(x => x.id === s.sheetId) || null; }
function sheetById(id) { return S.cur?.sheets?.find(x => x.id === id) || null; }
function syncSheet() { const sh = curSheet(); S.cur.mapId = sh ? sh.mapId : null; S.cur.mapW = sh?.w || 0; S.cur.mapH = sh?.h || 0; }
function migrateSheets() {
  const s = S.cur; let changed = false;
  if (!Array.isArray(s.sheets)) {
    s.sheets = s.mapId ? [{ id: uid(), name: 'Sheet 1', mapId: s.mapId, w: s.mapW || 0, h: s.mapH || 0 }] : [];
    s.sheetId = s.sheets[0]?.id || null; changed = true;
  }
  if (s.sheets.length && !sheetById(s.sheetId)) { s.sheetId = s.sheets[0].id; changed = true; }
  syncSheet();
  const first = s.sheets[0]?.id;
  for (const p of S.stops) if (p.x != null && !p.sheetId && first) { p.sheetId = first; idb.put('stops', JSON.parse(JSON.stringify(p))).catch(() => {}); }
  if (changed) touch(false);
}
function switchSheet(id) {
  if (!S.cur || S.cur.sheetId === id || !sheetById(id)) return;
  S.cur.sheetId = id; syncSheet(); S.zoom = 1; touch(false); renderSurvey();
  const sc = $('mapScroll'); if (sc) { sc.scrollLeft = 0; sc.scrollTop = 0; }
}

async function showList() { await flushSaves(); driveSoon(2000); closeSheet(); S.moving = null; closeDetailDocs(); clearURLs(); S.cur = null; $('surveyView').classList.remove('split'); document.body.classList.remove('split-on', 'ro'); show('list'); await renderList(); scheduleSync(300); }

function renderSurvey(full) {
  const s = S.cur; if (!s) return;
  if (full || document.activeElement !== $('svName')) $('svName').value = s.name || '';
  $('cStops').textContent = S.stops.length; $('cStopsLbl').textContent = S.stops.length === 1 ? 'pin' : 'pins';
  $('cPhotos').textContent = S.stops.reduce((a, p) => a + (p.photos?.length || 0), 0);
  $('svSurveyor').textContent = s.surveyor ? 'Surveyor: ' + s.surveyor : '';
  renderIssueCount();
  const hasMap = !!s.mapId;
  $('actionBar').hidden = (!hasMap && !s.noMap) || !!s.readonly;
  $('surveyView').classList.toggle('split', hasMap);
  document.body.classList.toggle('split-on', hasMap);
  const mv = movingStop();
  $('addBtn').textContent = mv ? `Cancel moving pin ${mv.n}` : hasMap ? (S.armed ? 'Tap the plan… (cancel)' : '+ Drop pin') : '+ New pin';
  $('addBtn').classList.toggle('armed', S.armed || !!mv);
  $('addBtn').classList.toggle('primary', !S.armed && !mv);
  $('reportBtn').setAttribute('aria-disabled', String(!S.stops.length));   // still tappable: it says to add a pin first
  renderMap(); renderStops(); renderSettings(full);
  if (S.selId) renderSheet(false);
}

function renderMap() {
  const s = S.cur, P = $('mapPanel');
  if (!s.mapId) {
    if (P.dataset.mode === 'pick' || P.dataset.mode === 'busy') return;
    if (s.noMap || s.readonly) { P.hidden = true; return; }
    P.hidden = false;
    if (P.dataset.mode !== 'empty') {
      P.dataset.mode = 'empty';
      P.innerHTML = `<div class="empty"><h2>Load the site plan</h2>
        <ol><li>Pick the plan as a PDF or an image. For a multi-page PDF, choose every sheet your walk covers. You can add more sheets later.</li>
        <li>Tap <b>Drop pin</b>, then tap where you're standing.</li>
        <li>Take photos and add notes for that spot. Everything saves on this device.</li></ol>
        <div class="row"><button class="btn primary" id="upMap">Load plan (PDF or image)</button><button class="btn" id="noMap">Walk without a plan</button></div></div>`;
      $('upMap').onclick = () => { S.fileMode = 'add'; $('mapFile').click(); };
      $('noMap').onclick = async () => { s.noMap = true; await touch(); renderSurvey(); };
    }
    return;
  }
  P.hidden = false;
  if (P.dataset.mode !== 'map') {
    P.dataset.mode = 'map';
    P.innerHTML = `<div class="sheetbar" id="sheetBar"></div><div class="mapbar"><span class="hint" id="mapHint"></span>
        <span class="zoom"><button id="zOut" aria-label="Zoom out">−</button><span id="zLbl">1×</span><button id="zIn" aria-label="Zoom in">+</button></span></div>
      <div class="mapscroll" id="mapScroll"><div class="mapinner" id="mapInner"><img id="mapImg" alt="Site plan" draggable="false"></div></div>`;
    $('zIn').onclick = () => setZoom(S.zoom * 1.5);
    $('zOut').onclick = () => setZoom(S.zoom / 1.5);
    $('mapInner').addEventListener('click', onMapTap);
    attachPinDrag($('mapInner'), $('mapScroll'));
    attachPinch($('mapScroll'));
    $('mapScroll').addEventListener('scroll', scheduleDetail, { passive: true });
  }
  blobURL(s.mapId).then(u => { const im = $('mapImg'); if (im && u && im.getAttribute('src') !== u) im.src = u; });
  const sb = $('sheetBar');
  sb.innerHTML = s.sheets.map(sh => {
    const n = S.stops.filter(p => p.sheetId === sh.id && p.x != null).length;
    return `<button class="stab${sh.id === s.sheetId ? ' on' : ''}" data-id="${sh.id}">${esc(sh.name)}<span>${n}</span></button>`;
  }).join('') + `<button class="stab add" id="addSheetBtn">+ Sheet</button>`;
  sb.querySelectorAll('.stab[data-id]').forEach(b => (b.onclick = () => switchSheet(b.dataset.id)));
  $('addSheetBtn').onclick = () => { S.fileMode = 'add'; $('mapFile').click(); };
  sb.querySelector('.stab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const inner = $('mapInner');
  inner.style.width = (S.zoom * 100) + '%';
  const mv = movingStop();
  inner.classList.toggle('armed', S.armed || !!mv);
  $('zLbl').textContent = (Math.round(S.zoom * 10) / 10) + '×';
  const h = $('mapHint');
  h.textContent = mv ? `Tap or hold the new spot for pin ${mv.n}.${s.sheets.length > 1 ? ' Switch sheets above to move it to another sheet.' : ''}` : S.armed ? 'Tap where you are standing, or hold to place precisely.' : (s.readonly ? 'Tap a pin to open it.' : 'Tap a pin to open it. Hold a pin to drag it.');
  h.classList.toggle('live', S.armed || !!mv);
  if (G.st && G.st.on) cancelPinDrag(); // the pins are about to be rebuilt under the finger
  inner.querySelectorAll('.pin, .pinshadow').forEach(n => n.remove());
  for (const p of S.stops) {
    if (p.x == null || p.sheetId !== s.sheetId) continue;
    const b = document.createElement('button');
    b.className = 'pin' + (p.issue ? ' issue' : '') + (p.id === S.selId ? ' sel' : '') + (mv && p.id === mv.id ? ' moving' : '');
    b.dataset.id = p.id;
    if (S.land && S.land.id === p.id) { b.classList.add(S.land.kind); b.addEventListener('animationend', () => b.classList.remove('drop', 'land'), { once: true }); S.land = null; }
    b.style.left = (p.x * 100) + '%'; b.style.top = (p.y * 100) + '%';
    b.setAttribute('aria-label', 'Pin ' + p.n + (p.issue ? ' (issue)' : ''));
    b.innerHTML = `<span>${p.n}</span><i></i>`;
    b.onclick = (e) => { e.stopPropagation(); if (!S.armed && !S.moving && !justPinched() && !pinDragged()) openStop(p.id); };
    inner.appendChild(b);
  }
  S.land = null;
  if (S.zoom > zMax()) applyZoom(zMax());
  scheduleDetail();
}

/* Start-up wiring (event handlers and the like): main.js calls this once every module has loaded. */
function start() {
  $('backBtn').onclick = showList;
  /* Appearance: Linen / Dark / Automatic (applied by the inline script in index.html) */
  /* Settings gear: Appearance menu (Linen / Dark / Automatic) */
  (() => {
    const btn = $('gearBtn'), menu = $('gearMenu'), items = [...menu.querySelectorAll('[data-theme-opt]')];
    const mark = () => { const t = window.appTheme ? window.appTheme.get() : 'linen'; items.forEach(b => b.setAttribute('aria-checked', String(b.dataset.themeOpt === t))); };
    const open = on => {
      if (on) appear(menu); else vanish(menu, 140);
      btn.setAttribute('aria-expanded', String(on));
      if (on) { mark(); (items.find(b => b.getAttribute('aria-checked') === 'true') || items[0]).focus(); }
    };
    btn.onclick = e => { e.stopPropagation(); open(menu.hidden || menu.classList.contains('leaving')); };
    items.forEach(b => b.onclick = () => { if (window.appTheme) window.appTheme.set(b.dataset.themeOpt); mark(); setTimeout(() => { open(false); btn.focus(); }, 160); });
    document.addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target) && e.target !== btn) open(false); });
    document.addEventListener('keydown', e => {
      if (menu.hidden) return;
      if (e.key === 'Escape') { open(false); btn.focus(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const nav = [...menu.querySelectorAll('button')].filter(b => !b.hidden); const i = nav.indexOf(document.activeElement); nav[(i + (e.key === 'ArrowDown' ? 1 : nav.length - 1)) % nav.length].focus(); }
    });
  })();
  $('svName').addEventListener('input', () => {
    debounce('name', () => { if (S.cur) { S.cur.name = $('svName').value.trim(); touch(); } }, 500);
  });
}

export { curSheet, migrateSheets, renderMap, renderSurvey, sheetById, showList, start, syncSheet };
