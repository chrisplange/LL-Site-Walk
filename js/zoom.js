/* Observer: Zooming the plan: pinch and the +/− buttons, and sharp zoom (redraws PDF sheets crisply up close). */
import { $, ctx2d, dropCanvas } from './util.js';
import { idb } from './db.js';
import { S } from './state.js';
import { curSheet } from './sheets.js';
import { cancelPinDrag, finishMove, pinDragged } from './plan.js';
import { createStop } from './stops.js';

/* ---------------- sharp zoom ----------------
   Each sheet is stored as a picture (about 4,000 px across) for the overview. Sheets loaded from a PDF also keep
   that page as a small PDF. Zoomed in past the picture's detail, the part of the plan on screen is redrawn from
   the PDF at screen sharpness, so room numbers and fine text stay crisp however far you zoom. */
const DETAIL = { docs: new Map(), task: null, t: 0, gen: 0 };
const DETAIL_MAX_PX = 6e6; // per redraw; keeps phones well inside their canvas memory limits
function scheduleDetail() { clearTimeout(DETAIL.t); DETAIL.t = setTimeout(renderDetail, 160); }

async function sheetPdfPage(sh) {
  let d = DETAIL.docs.get(sh.pdfId);
  if (!d) {
    for (const [k, v] of DETAIL.docs) { v.then(x => x.destroy()).catch(() => {}); DETAIL.docs.delete(k); } // keep one open
    d = idb.get('blobs', sh.pdfId).then(r => { if (!r) throw new Error('missing'); return pdfjsLib.getDocument({ data: new Uint8Array(r.buf.slice(0)) }).promise; });
    DETAIL.docs.set(sh.pdfId, d);
    d.catch(() => DETAIL.docs.delete(sh.pdfId));
  }
  return (await d).getPage(sh.pdfPage || 1);
}
function closeDetailDocs() { for (const v of DETAIL.docs.values()) v.then(x => x.destroy()).catch(() => {}); DETAIL.docs.clear(); }
async function renderDetail() {
  const gen = ++DETAIL.gen;
  const sh = S.cur && curSheet(), inner = $('mapInner'), sc = $('mapScroll');
  const old = inner && inner.querySelector('canvas.detail');
  if (!sh || !sh.pdfId || !inner || !sc || !window.pdfjsLib || $('mapPanel').dataset.mode !== 'map') { dropCanvas(old); return; }
  if (old && old.dataset.sheet !== sh.id) dropCanvas(old);
  const ir = inner.getBoundingClientRect(), sr = sc.getBoundingClientRect();
  const iw = ir.width, ih = ir.height, dpr = Math.min(window.devicePixelRatio || 1, 3);
  if (!iw || !ih || iw * dpr <= (sh.w || 0) * 1.05) { dropCanvas(inner.querySelector('canvas.detail')); return; } // the picture is sharp enough
  let x0 = Math.max(0, sr.left - ir.left), y0 = Math.max(0, sr.top - ir.top);
  let x1 = Math.min(iw, sr.right - ir.left), y1 = Math.min(ih, sr.bottom - ir.top);
  if (x1 - x0 < 2 || y1 - y0 < 2) return;
  // Draw a margin around the screen so small pans stay sharp, when that fits the budget
  const mx = (x1 - x0) * 0.25, my = (y1 - y0) * 0.25;
  const px0 = Math.max(0, x0 - mx), py0 = Math.max(0, y0 - my), px1 = Math.min(iw, x1 + mx), py1 = Math.min(ih, y1 + my);
  if ((px1 - px0) * (py1 - py0) * dpr * dpr <= DETAIL_MAX_PX) { x0 = px0; y0 = py0; x1 = px1; y1 = py1; }
  const area = (x1 - x0) * (y1 - y0);
  const k = Math.min(dpr, Math.sqrt(DETAIL_MAX_PX / area));
  const cur = inner.querySelector('canvas.detail');
  if (cur && Math.abs(+cur.dataset.iw - iw) < 1 && +cur.dataset.x0 <= Math.max(0, sr.left - ir.left) + 1 && +cur.dataset.y0 <= Math.max(0, sr.top - ir.top) + 1 &&
      +cur.dataset.x1 >= Math.min(iw, sr.right - ir.left) - 1 && +cur.dataset.y1 >= Math.min(ih, sr.bottom - ir.top) - 1) return; // already covers the screen
  let c = null;
  try {
    const page = await sheetPdfPage(sh);
    if (gen !== DETAIL.gen) return;
    const v1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: (iw * k) / v1.width });
    c = document.createElement('canvas');
    c.width = Math.max(1, Math.round((x1 - x0) * k)); c.height = Math.max(1, Math.round((y1 - y0) * k));
    const ctx = ctx2d(c); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    if (DETAIL.task) { try { DETAIL.task.cancel(); } catch (_) {} }
    DETAIL.task = page.render({ canvasContext: ctx, viewport: vp, transform: [1, 0, 0, 1, -x0 * k, -y0 * k] });
    await DETAIL.task.promise; DETAIL.task = null;
    if (gen !== DETAIL.gen || !inner.isConnected || curSheet()?.id !== sh.id) { dropCanvas(c); return; }
    c.className = 'detail';
    Object.assign(c.dataset, { sheet: sh.id, iw, x0, y0, x1, y1 });
    Object.assign(c.style, { left: (x0 / iw * 100) + '%', top: (y0 / ih * 100) + '%', width: ((x1 - x0) / iw * 100) + '%', height: ((y1 - y0) / ih * 100) + '%' });
    const prev = inner.querySelector('canvas.detail');
    inner.insertBefore(c, $('mapImg').nextSibling);
    dropCanvas(prev);
  } catch (e) {
    if (c && !c.isConnected) dropCanvas(c); // a cancelled or failed redraw
    if (e && e.name === 'RenderingCancelledException') return;
    DETAIL.task = null; // anything else: stay on the picture, which is still usable
  }
}
/* Sheets that keep their PDF redraw sharp at any zoom, so they can zoom much further. */
const ZMIN = 1, zMax = () => (curSheet()?.pdfId ? 32 : 8);
function applyZoom(z) {
  S.zoom = Math.max(ZMIN, Math.min(zMax(), z));
  scheduleDetail();
  const inner = $('mapInner'); if (inner) inner.style.width = (S.zoom * 100) + '%';
  const l = $('zLbl'); if (l) l.textContent = (Math.round(S.zoom * 10) / 10) + '×';
}
/* Zoom around a point (client coords); defaults to the centre of the plan window. */
function zoomAt(z, px, py) {
  const sc = $('mapScroll'); if (!sc) return;
  const r = sc.getBoundingClientRect();
  const ox = (px ?? r.left + sc.clientWidth / 2) - r.left, oy = (py ?? r.top + sc.clientHeight / 2) - r.top;
  const cx = (sc.scrollLeft + ox) / sc.scrollWidth, cy = (sc.scrollTop + oy) / sc.scrollHeight;
  applyZoom(z);
  sc.scrollLeft = cx * sc.scrollWidth - ox;
  sc.scrollTop = cy * sc.scrollHeight - oy;
}
function setZoom(z) { zoomAt(z); }
/* Two-finger pinch inside the plan window (one finger still scrolls natively). Ctrl/trackpad pinch on desktop too. */
function attachPinch(sc) {
  let st = null;
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const mid = t => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
  sc.addEventListener('touchstart', e => {
    if (e.touches.length !== 2) return;
    e.preventDefault(); cancelPinDrag(); S.pinching = true;
    const r = sc.getBoundingClientRect(), m = mid(e.touches);
    st = { d: dist(e.touches) || 1, z: S.zoom, cx: (sc.scrollLeft + m.x - r.left) / sc.scrollWidth, cy: (sc.scrollTop + m.y - r.top) / sc.scrollHeight };
  }, { passive: false });
  sc.addEventListener('touchmove', e => {
    if (!st || e.touches.length !== 2) return;
    e.preventDefault();
    const r = sc.getBoundingClientRect(), m = mid(e.touches);
    applyZoom(st.z * dist(e.touches) / st.d);
    sc.scrollLeft = st.cx * sc.scrollWidth - (m.x - r.left);
    sc.scrollTop = st.cy * sc.scrollHeight - (m.y - r.top);
  }, { passive: false });
  const end = e => { if (e.touches.length < 2) S.pinching = false; if (st && e.touches.length < 2) { st = null; S.pinchUntil = Date.now() + 400; } };
  sc.addEventListener('touchend', end); sc.addEventListener('touchcancel', end);
  sc.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); zoomAt(S.zoom * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY); }, { passive: false });
}
const justPinched = () => Date.now() < (S.pinchUntil || 0);
function onMapTap(e) {
  if ((!S.armed && !S.moving) || justPinched() || pinDragged()) return;
  const r = $('mapInner').getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return;
  if (S.moving) return finishMove(+x.toFixed(4), +y.toFixed(4));
  S.armed = false;
  createStop(+x.toFixed(4), +y.toFixed(4), 'drop');
}

/* Start-up wiring (event handlers and the like): main.js calls this once every module has loaded. */
function start() {
  window.addEventListener('resize', scheduleDetail);
  /* Stop Safari zooming the whole page */
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive: false }));
}

export { applyZoom, attachPinch, closeDetailDocs, DETAIL, justPinched, onMapTap, scheduleDetail, setZoom, start, zMax };
