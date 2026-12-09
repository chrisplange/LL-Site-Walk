/* Observer: Placing pins on the plan (tap, press and hold, drag), Move pin, and the pin list. */
import { $, esc, fmtDate, toast } from './util.js';
import { dimsText, hasDims } from './dims.js';
import { hydrate } from './db.js';
import { S, sel, touch } from './state.js';
import { renderSurvey, sheetById, syncSheet } from './sheets.js';
import { justPinched } from './zoom.js';
import { backToPlan, closeSheet, createStop, flushSaves, openStop, saveStop } from './stops.js';

/* ---- Press and hold on the plan ----
   While placing a pin (Drop pin, or Move pin), holding a finger still for a moment lifts a pin that hovers just
   above the finger, so the finger never hides where it will land; slide to aim, lift to drop. Holding an existing
   pin picks it up the same way, to drag it somewhere new. A quick tap still drops or opens as before, and a finger
   that moves before the hold kicks in still scrolls the plan. With a mouse, dragging starts as soon as it moves. */
const HOLD_MS = 260, SLOP = 9, LIFT = 46, EDGE = 44;
const G = { st: null, until: 0 };
const pinDragged = () => Date.now() < G.until;
function attachPinDrag(inner, sc) {
  inner.addEventListener('contextmenu', e => e.preventDefault()); // Android long-press menu
  inner.addEventListener('dragstart', e => e.preventDefault());   // Firefox ignores -webkit-user-drag
  sc.addEventListener('scroll', () => { G.scrolled = Date.now(); }, { passive: true });
  sc.addEventListener('pointerdown', e => { if (!e.isPrimary) cancelPinDrag(); }); // a second finger anywhere: a pinch
  inner.addEventListener('pointerdown', e => {
    if (!e.isPrimary || S.pinching) return;
    if (G.st || (e.pointerType === 'mouse' && e.button !== 0) || !S.cur || S.cur.readonly) return;
    if (e.pointerType !== 'mouse' && Date.now() - (G.scrolled || 0) < 150) return; // finger stopping a fling: let it be a scroll
    const placing = S.armed || !!S.moving, pinEl = e.target.closest('.pin');
    if (!placing && !pinEl) return;
    if (placing && pinEl) return;
    G.st = { id: e.pointerId, mouse: e.pointerType === 'mouse', x0: e.clientX, y0: e.clientY, cx: e.clientX, cy: e.clientY,
      pid: placing ? null : pinEl.dataset.id, el: placing ? null : pinEl, on: false, off: 0, gx: 0, gy: 0, raf: 0 };
    if (!G.st.mouse) G.st.t = setTimeout(liftPin, HOLD_MS);
  });
  sc.addEventListener('touchmove', e => { if (G.st && G.st.on && e.cancelable) e.preventDefault(); }, { passive: false });
  if (G.bound) return; G.bound = true;                             // the plan panel is rebuilt per survey; these stay once
  window.addEventListener('pointermove', e => {
    const g = G.st; if (!g || e.pointerId !== g.id) return;
    g.cx = e.clientX; g.cy = e.clientY;
    const far = Math.hypot(g.cx - g.x0, g.cy - g.y0) > SLOP;
    if (!g.on && far) { if (g.mouse) liftPin(); else cancelPinDrag(); }
    else if (g.on && far) g.moved = true;
  });
  window.addEventListener('pointerup', e => { if (G.st && e.pointerId === G.st.id) dropPin(); });
  window.addEventListener('pointercancel', e => { if (G.st && e.pointerId === G.st.id) cancelPinDrag(); });
  window.addEventListener('blur', () => cancelPinDrag());
}
function liftPin() {
  const g = G.st, inner = $('mapInner'); if (!g || g.on) return;
  if (!inner || justPinched() || S.pinching) return cancelPinDrag();
  clearTimeout(g.t); g.on = true;
  if (navigator.vibrate) try { navigator.vibrate(8); } catch (_) {}
  if (g.el) {                                                     // keep the grab point: the pin doesn't jump to the finger
    const r = g.el.getBoundingClientRect();
    g.gx = r.left + r.width / 2 - g.x0; g.gy = r.bottom - g.y0;
    g.el.classList.add('lifted');
  } else {
    const n = S.moving ? (movingStop() || {}).n : S.stops.reduce((m, p) => Math.max(m, p.n || 0), 0) + 1;
    g.el = document.createElement('div'); g.el.className = 'pin ghost'; g.el.innerHTML = `<span>${n || ''}</span><i></i>`;
    inner.appendChild(g.el);
  }
  g.lift = g.mouse ? 0 : LIFT;
  g.moved = g.mouse;          // an existing pin only floats up, and the plan only edge-scrolls, once the finger moves
  g.shadow = document.createElement('div'); g.shadow.className = 'pinshadow'; inner.appendChild(g.shadow);
  inner.classList.add('dragging');
  const step = () => { if (G.st !== g) return; trackPin(g); g.raf = requestAnimationFrame(step); };
  trackPin(g); g.raf = requestAnimationFrame(step);
}
/* One frame: ease the lift, scroll when the finger nears an edge of a zoomed plan, and put the pin under its aim point. */
function trackPin(g) {
  const inner = $('mapInner'), sc = $('mapScroll');
  if (!inner || !g.el.isConnected) return cancelPinDrag();
  const sr = sc.getBoundingClientRect();
  /* Float above the finger, but less near the bottom of the plan window so its last strip can still be reached. */
  const want = (g.pid && !g.moved) ? 0 : Math.min(g.lift, Math.max(0, sr.bottom - g.cy));
  g.off += (want - g.off) * 0.3;
  if (g.moved) {
    const sp = d => Math.min(16, Math.max(0, EDGE - d) * 0.45);
    sc.scrollLeft += sp(sr.right - g.cx) - sp(g.cx - sr.left);
    sc.scrollTop += sp(sr.bottom - g.cy) - sp(g.cy - sr.top);
  }
  const r = inner.getBoundingClientRect();
  g.fx = Math.min(1, Math.max(0, (g.cx + g.gx - r.left) / r.width));
  g.fy = Math.min(1, Math.max(0, (g.cy + g.gy - g.off - r.top) / r.height));
  g.el.style.left = g.shadow.style.left = (g.fx * 100) + '%';
  g.el.style.top = g.shadow.style.top = (g.fy * 100) + '%';
}
function endPinDrag() {
  const g = G.st; G.st = null; if (!g) return null;
  clearTimeout(g.t); cancelAnimationFrame(g.raf);
  if (g.shadow) g.shadow.remove();
  const inner = $('mapInner'); if (inner) inner.classList.remove('dragging');
  return g;
}
function cancelPinDrag() {
  const g = endPinDrag(); if (!g || !g.on) return;
  G.until = Date.now() + 400;
  if (g.pid) { g.el.classList.remove('lifted'); const p = S.stops.find(q => q.id === g.pid); if (p) { g.el.style.left = (p.x * 100) + '%'; g.el.style.top = (p.y * 100) + '%'; } }
  else g.el.remove();
}
function dropPin() {
  const g = G.st; if (!g || !g.on) { endPinDrag(); return; }    // not lifted: a plain tap, handled by click
  const sc = $('mapScroll'), r = sc && sc.getBoundingClientRect();
  if (!r || g.cx < r.left - 8 || g.cx > r.right + 8 || g.cy < r.top - 8 || g.cy > r.bottom + 8) return cancelPinDrag(); // let go off the plan: never mind
  if (g.pid && !g.moved) return cancelPinDrag();                  // held and let go in place: nothing moved
  endPinDrag();
  G.until = Date.now() + 400;                                     // swallow the click that follows the release
  const x = +g.fx.toFixed(4), y = +g.fy.toFixed(4);
  if (g.pid) return relocateStop(g.pid, x, y, g.el);
  g.el.remove();
  if (S.moving) return finishMove(x, y, 'land');
  if (!S.armed) return;
  S.armed = false; createStop(x, y, 'land');
}
/* Dragged pin let go: save its new spot (the stop's data is untouched). */
async function relocateStop(id, x, y, el) {
  const p = S.stops.find(q => q.id === id);
  if (!p) { renderSurvey(); return; }
  if (Math.abs(p.x - x) < 0.001 && Math.abs(p.y - y) < 0.001) { el.classList.remove('lifted'); el.style.left = (p.x * 100) + '%'; el.style.top = (p.y * 100) + '%'; return; }
  const old = { x: p.x, y: p.y };
  p.x = x; p.y = y; S.land = { id, kind: 'land' }; renderSurvey();
  try { await saveStop(p); toast(`Pin ${p.n} moved`, 1800); }
  catch (_) { Object.assign(p, old); renderSurvey(); }           // not saved (saveStop showed why): put it back
}
/* Move pin: the stop keeps all its data; only its spot (and sheet) changes. */
const movingStop = () => S.moving ? S.stops.find(p => p.id === S.moving) || null : null;
function startMove() {
  const p = sel(); if (!p || !S.cur.mapId) return;
  flushSaves();
  if (p.sheetId && S.cur.sheetId !== p.sheetId && sheetById(p.sheetId)) { S.cur.sheetId = p.sheetId; syncSheet(); touch(false); }
  S.moving = p.id; S.armed = false;
  closeSheet(); renderSurvey(); backToPlan();
}
async function finishMove(x, y, kind = 'drop') {
  const p = movingStop(); S.moving = null;
  if (!p) { renderSurvey(); return; }
  const was = p.x == null, old = { x: p.x, y: p.y, sheetId: p.sheetId };
  p.x = x; p.y = y; p.sheetId = S.cur.sheetId; S.land = { id: p.id, kind };
  try { await saveStop(p); await touch(); toast(`Pin ${p.n} ${was ? 'placed on the plan' : 'moved'}`); }
  catch (_) { Object.assign(p, old); } // not saved (saveStop showed why): keep the pin where it was
  renderSurvey();
}
function cancelMove() { S.moving = null; renderSurvey(); }

function renderStops() {
  const L = $('stopList');
  if (!S.stops.length) {
    L.innerHTML = `<div class="listempty">No pins yet. ${S.cur.mapId ? 'Tap <b>Drop pin</b>, then tap your spot on the plan.' : (S.cur.noMap ? 'Tap <b>New pin</b> each time you reach a new location.' : 'Load the plan above, or walk without one.')}</div>`;
    return;
  }
  L.innerHTML = S.stops.map(p => {
    const ph = p.photos || [];
    return `<button class="stop${p.issue ? ' issue' : ''}${p.id === S.selId ? ' sel' : ''}${p.id === S.fresh ? ' fresh' : ''}" data-id="${p.id}"><span class="num">${p.n}</span><span class="body">
      <span class="zone ${p.zone ? '' : 'none'}">${esc(p.zone || 'No location named')}${p.issue ? '<span class="tag issue">Issue</span>' : ''}</span>
      ${hasDims(p) ? `<span class="dim">${esc(dimsText(p))}</span>` : ''}
      ${p.note ? `<span class="note">${esc(p.note)}</span>` : ''}
      ${ph.length ? `<span class="thumbs">${ph.slice(0, 8).map(id => `<img data-blob="${id}" alt="">`).join('')}</span>` : ''}
      <span class="sf"><span>${esc(fmtDate(p.createdAt))}</span><span>${ph.length} photo${ph.length === 1 ? '' : 's'}</span>${p.x == null && S.cur.mapId ? '<span>not on the plan</span>' : ''}${S.cur.sheets.length > 1 && sheetById(p.sheetId) ? `<span>${esc(sheetById(p.sheetId).name)}</span>` : ''}</span>
    </span></button>`;
  }).join('');
  L.querySelectorAll('.stop').forEach(b => (b.onclick = () => openStop(b.dataset.id)));
  S.fresh = null;                                      // the new row animates once, not on every re-render
  hydrate(L);
}

/* Start-up wiring (event handlers and the like): main.js calls this once every module has loaded. */
function start() {
  $('addBtn').onclick = () => {
    if (S.moving) return cancelMove();
    if (S.cur.mapId) {
      S.armed = !S.armed; renderSurvey();
      if (S.armed) backToPlan();
    } else { $('addBtn').disabled = true; createStop(null, null).finally(() => { $('addBtn').disabled = false; }); }
  };
}

export { attachPinDrag, cancelPinDrag, finishMove, G, movingStop, pinDragged, renderStops, start, startMove };
