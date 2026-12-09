/* Photos on a pin: adding, the photo viewer, photo names and markup (arrows and text). */
import { $, appear, ls, shrink, storageMsg, toast, twoTap, vanish } from './util.js';
import { blobURL, dropURL, idb, putBlob } from './db.js';
import { S, sel, whileBusy } from './state.js';
import { renderSurvey } from './sheets.js';
import { renderStops } from './plan.js';
import { renderSheet, saveStop, saveStopQ } from './stops.js';
import { applyUpdate } from './shell.js';

/* ---------------- photos ---------------- */
/* Keeps going if the stop or survey is closed meanwhile: photos land on the stop they were taken for. */
async function addPhotos(files) {
  const p = sel(), s = S.cur; if (!p || !files.length) return;
  const st = $('sStatus'); let ok = 0, bad = 0;
  return whileBusy(async () => {
    for (const f of files) {
      st.className = 'status'; st.textContent = `Saving photo ${ok + bad + 1} of ${files.length}…`;
      let id = null, cur = null;
      try {
        const { blob } = await shrink(f, 2048, 0.82);
        id = await putBlob(blob);
        /* Always add to the stop's latest version (it may have been edited, or the survey closed and reopened) */
        cur = (S.cur && S.cur.id === s.id && S.stops.find(x => x.id === p.id)) || await idb.get('stops', p.id);
        if (!cur) throw new Error('The pin was deleted before the photo was saved.');
        cur.photos = [...(cur.photos || []), id];
        await saveStop(cur); ok++;
      } catch (e) {
        bad++; st.className = 'status err'; st.textContent = storageMsg(e);
        if (id) { if (cur) cur.photos = cur.photos.filter(x => x !== id); try { await idb.del('blobs', id); } catch (_) {} } // no orphan blob
        continue;
      }
      if (!S.cur || S.cur.id !== s.id) continue;
      renderSheet(false); renderStops(); $('cPhotos').textContent = S.stops.reduce((a, x) => a + (x.photos?.length || 0), 0);
    }
    if (!bad) { st.className = 'status ok'; st.textContent = `${ok} photo${ok === 1 ? '' : 's'} saved on this device.`; }
    return ok;
  });
}

let lbIdx = 0;
function openLightbox(i) {
  const p = sel(); if (!p) return; lbIdx = i;
  $('lbImg').removeAttribute('src'); // until this photo loads: no marks sized to the last one
  lbZoomReset(); setMarkup(false);
  MK.list = clone(photoMarks(p, p.photos[i])); MK.undo = []; MK.redo = []; MK.sel = -1;
  $('lbMarks').innerHTML = '';
  appear($('lb'));
  blobURL(p.photos[i]).then(u => { if (lbIdx === i && sel() === p) $('lbImg').src = u; });
  $('lbCap').textContent = `Pin ${p.n} · ${i + 1} of ${p.photos.length}`;
  renderMarks();
  $('lbName').value = photoName(p, p.photos[i]);
}
/* ---- Photo names: stored per photo id on the stop ---- */
function photoName(p, id) { return (p && p.captions && p.captions[id]) || ''; }
let lbNameT;
/* Size the photo (and its arrow layer) to fit the viewer */
function lbFit() {
  const im = $('lbImg'), st = $('lbStage'), box = $('lbPic');
  if (!im.naturalWidth) return;
  const k = Math.min(box.clientWidth / im.naturalWidth, box.clientHeight / im.naturalHeight);
  st.style.width = Math.round(im.naturalWidth * k) + 'px'; st.style.height = Math.round(im.naturalHeight * k) + 'px';
  renderMarks();
}

/* ---- Markup: arrows and text on a photo, like iOS Markup. The photo itself is untouched.
   Stored per photo id on the stop, in 0..1 image coordinates:
     p.marks[id]  = arrows  [{x1,y1 (tail), x2,y2 (tip)}]
     p.labels[id] = labels  [{t:'text', x,y (centre), s (letter height, as a share of the photo's width), text}]
     either may have c: a colour key from COLOURS (none means red, as in versions before colours).
   Labels have their own field so versions from before labels (which only know p.marks) leave them alone, rather than
   drawing them as nothing or removing them with their "Undo arrow". Labels are always drawn above arrows.
   In markup mode: drag on the photo to draw an arrow (a tap with nothing selected drops a quick one); tap a mark to select it;
   drag it to move it; drag its dots to resize it; + Text adds a label. Every change can be undone and redone. ---- */
const MK = { on: false, list: [], sel: -1, drag: null, undo: [], redo: [], typing: false, colour: 'red', kb: false, kbEdit: false, nudge: null };
/* The colours on offer, as in iOS Markup. Light ones get a dark outline, the rest a white one, so each reads on any photo. */
const COLOURS = [
  { k: 'red', v: '#E5372B', name: 'Red' }, { k: 'yellow', v: '#FFD60A', name: 'Yellow', light: true }, { k: 'green', v: '#30B94D', name: 'Green' },
  { k: 'blue', v: '#0A84FF', name: 'Blue' }, { k: 'white', v: '#FFFFFF', name: 'White', light: true }, { k: 'black', v: '#1C1C1E', name: 'Black' },
];
const colourOf = m => COLOURS.find(c => c.k === (m && m.c)) || COLOURS[0];
const inkOf = m => colourOf(m).v, edgeOf = m => colourOf(m).light ? 'rgba(0,0,0,.8)' : '#fff';
const TEXT_MIN = 0.02, TEXT_MAX = 0.25, TEXT_DEFAULT = 0.06;
const isText = m => m && m.t === 'text';
/* Every mark on a photo: arrows, then labels */
function photoMarks(p, id) { return [...((p && p.marks && p.marks[id]) || []), ...((p && p.labels && p.labels[id]) || [])]; }
const clone = list => JSON.parse(JSON.stringify(list));
const r4 = n => Math.round(n * 10000) / 10000;
const clamp01 = n => Math.max(0, Math.min(1, n));
function arrowGeom(a, W, H, unit) {
  const x1 = a.x1 * W, y1 = a.y1 * H, x2 = a.x2 * W, y2 = a.y2 * H;
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
  const L = Math.min(52 * unit, len * 0.6), hw = L * 0.5;
  const bx = x2 - ux * L, by = y2 - uy * L, px = -uy, py = ux;
  return { x1, y1, sx: x2 - ux * L * 0.6, sy: y2 - uy * L * 0.6, tip: [x2, y2], b1: [bx + px * hw, by + py * hw], b2: [bx - px * hw, by - py * hw] };
}
const escXml = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const TEXT_FONT = 'Inter, -apple-system, system-ui, sans-serif';
function markSVG(m, i, W, H) {
  if (isText(m)) {
    const f = m.s * W;
    return `<g data-i="${i}"><text x="${(m.x * W).toFixed(1)}" y="${(m.y * H).toFixed(1)}" font-size="${f.toFixed(1)}" font-family="${TEXT_FONT}" font-weight="700"
      text-anchor="middle" dominant-baseline="central" fill="${inkOf(m)}" stroke="${edgeOf(m)}" stroke-width="${(f * 0.22).toFixed(1)}" stroke-linejoin="round" paint-order="stroke">${escXml(m.text)}</text></g>`;
  }
  const g = arrowGeom(m, W, H, 1), pts = [g.tip, g.b1, g.b2].map(p => p.map(n => n.toFixed(1)).join(',')).join(' '), ink = inkOf(m), edge = edgeOf(m);
  return `<g data-i="${i}"><line x1="${g.x1}" y1="${g.y1}" x2="${g.sx}" y2="${g.sy}" stroke="${edge}" stroke-width="18" stroke-linecap="round"/>
    <polygon points="${pts}" fill="${edge}" stroke="${edge}" stroke-width="9" stroke-linejoin="round"/>
    <line x1="${g.x1}" y1="${g.y1}" x2="${g.sx}" y2="${g.sy}" stroke="${ink}" stroke-width="10" stroke-linecap="round"/>
    <polygon points="${pts}" fill="${ink}"/></g>`;
}
/* For the report: draws the marks onto the photo, W×H pixels */
function drawMarksCanvas(ctx, W, H, marks) {
  const unit = W / 1000;
  for (const m of marks) {
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (isText(m)) {
      const f = m.s * W;
      ctx.font = `700 ${f}px ${TEXT_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.strokeStyle = edgeOf(m); ctx.lineWidth = f * 0.22; ctx.strokeText(m.text, m.x * W, m.y * H);
      ctx.fillStyle = inkOf(m); ctx.fillText(m.text, m.x * W, m.y * H);
    } else {
      const g = arrowGeom(m, W, H, unit);
      const tri = () => { ctx.beginPath(); ctx.moveTo(...g.tip); ctx.lineTo(...g.b1); ctx.lineTo(...g.b2); ctx.closePath(); };
      const ink = inkOf(m), edge = edgeOf(m);
      ctx.strokeStyle = edge; ctx.lineWidth = 18 * unit; ctx.beginPath(); ctx.moveTo(g.x1, g.y1); ctx.lineTo(g.sx, g.sy); ctx.stroke();
      tri(); ctx.fillStyle = edge; ctx.lineWidth = 9 * unit; ctx.fill(); ctx.stroke();
      ctx.strokeStyle = ink; ctx.lineWidth = 10 * unit; ctx.beginPath(); ctx.moveTo(g.x1, g.y1); ctx.lineTo(g.sx, g.sy); ctx.stroke();
      tri(); ctx.fillStyle = ink; ctx.fill();
    }
    ctx.restore();
  }
}
/* Photo size in the 1000-wide drawing space */
function vb() { const im = $('lbImg'); return { W: 1000, H: Math.round(1000 * im.naturalHeight / im.naturalWidth) }; }
/* Drawing units per screen pixel (so the dots stay finger-sized at any zoom) */
function perPx() { return 1000 / ($('lbStage').getBoundingClientRect().width || 1000); }
/* Drawing order (indices into MK.list): arrows below, labels on top, as they come back after saving */
function order() { const a = [], t = []; MK.list.forEach((m, i) => (isText(m) ? t : a).push(i)); return [...a, ...t]; }
function textBox(i) { const t = $('lbMarks').querySelector(`[data-i="${i}"] text`); return t ? t.getBBox() : null; }
function renderMarks() {
  const svg = $('lbMarks'), im = $('lbImg');
  renderTools();
  if (!im.naturalWidth) { svg.innerHTML = ''; return; }
  const { W, H } = vb();
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = order().map(i => markSVG(MK.list[i], i, W, H)).join('');
  const m = MK.on && MK.list[MK.sel]; if (!m) return;
  const k = perPx(), dot = (x, y, h) => `<circle class="dot" data-h="${h}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(9 * k).toFixed(1)}" fill="#fff" stroke="#0a84ff" stroke-width="${(3 * k).toFixed(1)}"/>`;
  let sel = '';
  if (isText(m)) {
    const b = textBox(MK.sel); if (!b) return;
    const pad = 6 * k;
    sel = `<rect x="${(b.x - pad).toFixed(1)}" y="${(b.y - pad).toFixed(1)}" width="${(b.width + 2 * pad).toFixed(1)}" height="${(b.height + 2 * pad).toFixed(1)}" fill="none" stroke="#0a84ff" stroke-width="${(2 * k).toFixed(1)}" stroke-dasharray="${(6 * k).toFixed(1)} ${(4 * k).toFixed(1)}"/>`
      + dot(b.x + b.width + pad, b.y + b.height + pad, 'size');
  } else sel = dot(m.x1 * W, m.y1 * H, 'tail') + dot(m.x2 * W, m.y2 * H, 'tip');
  svg.insertAdjacentHTML('beforeend', `<g class="sel">${sel}</g>`);
}
function renderTools() {
  const m = MK.list[MK.sel];
  $('mkUndo').disabled = !MK.undo.length; $('mkRedo').disabled = !MK.redo.length;
  $('mkDel').disabled = !m;
  const cur = m ? colourOf(m).k : MK.colour;
  $('mkColour').style.setProperty('--sw', colourOf({ c: cur }).v);
  $('mkColour').setAttribute('aria-label', 'Colour: ' + colourOf({ c: cur }).name);
  for (const b of $('mkColours').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.c === cur));
  const ti = $('mkTextIn'), showText = MK.on && isText(m);
  ti.hidden = !showText;
  if (showText && document.activeElement !== ti) ti.value = m.text;
  const h = $('lbHint');
  h.textContent = !MK.on ? 'Pinch or double-tap to zoom'
    : MK.kb ? (m ? (isText(m) ? 'Arrow keys move it · + and − resize · [ ] pick another · Delete removes' : 'Arrow keys move it · Option+arrows turn it · + and − resize · [ ] pick another')
      : '[ and ] pick a mark · A adds an arrow · T adds a label')
    : !m ? (MK.list.length ? 'Drag to draw an arrow · tap a mark to change it' : 'Drag from the start of the arrow to what it points at')
    : isText(m) ? 'Drag to move · drag the dot to resize' : 'Drag to move · drag a dot to resize or turn';
}
/* Save the marks for the current photo (after a change, with the list as it was before for undo) */
async function commit(before) {
  if (before !== undefined) { MK.undo.push(before); if (MK.undo.length > 100) MK.undo.shift(); MK.redo = []; }
  const p = sel(); if (!p) return;
  const id = p.photos[lbIdx];
  const clean = MK.list.filter(m => !isText(m) || m.text.trim());
  /** @param {'marks'|'labels'} key @param {any[]} list */
  const store = (key, list) => {
    p[key] = p[key] || {};
    if (list.length) p[key][id] = clone(list); else delete p[key][id];
    if (!Object.keys(p[key]).length) delete p[key];
  };
  store('marks', clean.filter(m => !isText(m))); store('labels', clean.filter(isText));
  renderMarks();
  await saveStopQ(p); renderSheet(false);
}
function setMarkup(on) {
  if (MK.drag) mkCancel();
  if (!on && MK.on) settle();
  MK.on = on; MK.sel = -1; MK.drag = null; MK.typing = false;
  showColours(false);
  $('lb').classList.toggle('marking', on);
  if (on) $('lbPic').tabIndex = 0; else { if (document.activeElement === $('lbPic')) $('lbPic').blur(); $('lbPic').removeAttribute('tabindex'); }
  renderMarks();
}
/* A text label left empty disappears when it is let go */
function dropEmptyText() {
  const m = MK.list[MK.sel];
  if (isText(m) && !m.text.trim()) { MK.list.splice(MK.sel, 1); MK.sel = -1; commit(); }
}
/* Before any action: finish typing (on iPhone, tapping a button leaves the keyboard up), close the colours, and drop a
   label left empty. Callers work out indices only after this, as it can remove a label. */
function settle() {
  if (MK.drag) mkCancel(); // e.g. a toolbar button pressed from the keyboard in the middle of a drag
  flushNudge();
  showColours(false);
  if (document.activeElement === $('mkTextIn')) $('mkTextIn').blur(); // runs doneTyping, which saves the typing as one undo step
  dropEmptyText();
}
function select(i) { MK.sel = i; renderMarks(); }
/* Keeps a label inside the photo: the report draws only the photo, so anything over its edge would be cut off */
function fitText(i) {
  const m = MK.list[i]; if (!isText(m)) return;
  const { W, H } = vb(), edge = () => m.s * W * 0.11; // the outline reaches this far past the letters
  let b = textBox(i); if (!b) return;
  const w = b.width + 2 * edge(), h = b.height + 2 * edge();
  if (w > W || h > H) { m.s = Math.max(TEXT_MIN, m.s * Math.min(W / w, H / h)); renderMarks(); b = textBox(i); if (!b) return; }
  const l = b.x - edge(), r = b.x + b.width + edge(), t = b.y - edge(), bt = b.y + b.height + edge();
  const dx = l < 0 ? -l : r > W ? W - r : 0, dy = t < 0 ? -t : bt > H ? H - bt : 0;
  if (dx || dy) { m.x = clamp01(m.x + dx / W); m.y = clamp01(m.y + dy / H); renderMarks(); }
}
function lbNorm(x, y) {
  const r = $('lbStage').getBoundingClientRect();
  return { u: clamp01((x - r.left) / r.width), v: clamp01((y - r.top) / r.height) };
}
/* What is under the finger: a dot of the selected mark, then the marks from the top down */
function hitTest(x, y) {
  const r = $('lbStage').getBoundingClientRect(), sx = u => r.left + u * r.width, sy = v => r.top + v * r.height;
  const near = 24;
  const dots = [...$('lbMarks').querySelectorAll('.sel .dot')];
  for (const d of dots) { const b = d.getBoundingClientRect(); if (Math.hypot(x - (b.left + b.width / 2), y - (b.top + b.height / 2)) <= near) return { i: MK.sel, h: d.dataset.h }; }
  for (const i of order().reverse()) {
    const m = MK.list[i];
    if (isText(m)) {
      const t = $('lbMarks').querySelector(`[data-i="${i}"] text`); if (!t) continue;
      const b = t.getBoundingClientRect();
      if (x >= b.left - 10 && x <= b.right + 10 && y >= b.top - 10 && y <= b.bottom + 10) return { i, h: 'move' };
    } else {
      const ax = sx(m.x1), ay = sy(m.y1), bx = sx(m.x2), by = sy(m.y2), dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(x - (ax + t * dx), y - (ay + t * dy)) <= 18) return { i, h: 'move' };
    }
  }
  return null;
}
function mkDown(x, y) {
  if (!$('lbImg').naturalWidth) return; // the photo hasn't loaded yet
  const hadSel = MK.sel >= 0; // before settling: a tap that only finishes a label mustn't also drop an arrow
  settle(); // a touch on the photo doesn't take the focus from the label box by itself
  const hit = hitTest(x, y), n = lbNorm(x, y), before = clone(MK.list);
  if (hit) {
    const wasSel = hit.i === MK.sel;
    select(hit.i);
    MK.drag = { kind: hit.h, i: hit.i, n0: n, orig: clone(MK.list[hit.i]), before, moved: false, wasSel, x0: x, y0: y };
  } else {
    select(-1);
    MK.drag = { kind: 'new', n0: n, before, moved: false, hadSel, x0: x, y0: y };
  }
}
function mkMove(x, y) {
  const d = MK.drag; if (!d) return;
  if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < 6) return;
  d.moved = true;
  const n = lbNorm(x, y), du = n.u - d.n0.u, dv = n.v - d.n0.v, o = d.orig;
  if (d.kind === 'new') {
    if (d.i === undefined) { MK.list.push(withColour({ x1: d.n0.u, y1: d.n0.v, x2: n.u, y2: n.v })); d.i = MK.list.length - 1; }
    Object.assign(MK.list[d.i], { x2: n.u, y2: n.v });
  } else if (d.kind === 'move') {
    if (isText(o)) { Object.assign(MK.list[d.i], { x: clamp01(o.x + du), y: clamp01(o.y + dv) }); renderMarks(); fitText(d.i); return; }
    else {
      const cu = Math.max(-Math.min(o.x1, o.x2), Math.min(1 - Math.max(o.x1, o.x2), du)), cv = Math.max(-Math.min(o.y1, o.y2), Math.min(1 - Math.max(o.y1, o.y2), dv));
      Object.assign(MK.list[d.i], { x1: o.x1 + cu, y1: o.y1 + cv, x2: o.x2 + cu, y2: o.y2 + cv });
    }
  } else if (d.kind === 'tail') Object.assign(MK.list[d.i], { x1: n.u, y1: n.v });
  else if (d.kind === 'tip') Object.assign(MK.list[d.i], { x2: n.u, y2: n.v });
  else if (d.kind === 'size') {
    const ar = vb().H / 1000, dist = q => Math.hypot(q.u - o.x, (q.v - o.y) * ar);
    MK.list[d.i].s = Math.max(TEXT_MIN, Math.min(TEXT_MAX, o.s * dist(n) / (dist(d.n0) || 1e-3)));
    renderMarks(); fitText(d.i); return;
  }
  renderMarks();
}
function mkUp() {
  const d = MK.drag; MK.drag = null; if (!d) return;
  if (d.kind === 'new') {
    if (!d.moved) {
      if (d.hadSel) return; // a tap on the photo just lets go of the selected mark
      MK.list.push(quickArrow(d.n0.u, d.n0.v)); // a tap: a quick arrow pointing at it
    } else {
      const a = MK.list[d.i];
      if (Math.hypot(a.x2 - a.x1, (a.y2 - a.y1) * vb().H / 1000) < 0.02) { MK.list.splice(d.i, 1); renderMarks(); return; } // too short to see
    }
    const i = MK.list.length - 1, a = MK.list[i];
    Object.assign(a, { x1: r4(a.x1), y1: r4(a.y1), x2: r4(a.x2), y2: r4(a.y2) });
    MK.sel = -1; // drawn: ready to draw the next one
    commit(d.before);
    return;
  }
  if (!d.moved) { if (d.wasSel && isText(MK.list[d.i])) editText(); return; } // tap on a selected label: type in it
  const m = MK.list[d.i];
  for (const k of ['x', 'y', 'x1', 'y1', 'x2', 'y2', 's']) if (typeof m[k] === 'number') m[k] = r4(m[k]);
  commit(d.before);
}
/* Two fingers on the photo: whatever one finger was doing stops, and the change is put back */
function mkCancel() {
  const d = MK.drag; MK.drag = null; if (!d) return;
  if (d.moved) { MK.list = d.before; if (MK.sel >= MK.list.length) MK.sel = -1; }
  renderMarks();
}
/* An arrow pointing at (tx, ty) from lower-left (or wherever there is room) */
function quickArrow(tx, ty) {
  const ar = vb().H / 1000, off = 0.15;
  return withColour({ x1: tx - off >= 0 ? tx - off : tx + off, y1: ty + off / ar <= 1 ? ty + off / ar : ty - off / ar, x2: tx, y2: ty });
}
/* The middle of what is on screen, even zoomed in */
function viewCentre() { const box = $('lbPic').getBoundingClientRect(); return lbNorm(box.left + box.width / 2, box.top + box.height / 2); }
/* Red is stored as no colour, so marks read the same in versions from before colours */
function withColour(m) { if (MK.colour !== 'red') m.c = MK.colour; return m; }
function showColours(on) {
  if (!on && $('mkColours').contains(document.activeElement)) $('mkColour').focus(); // not left on a hidden button
  $('mkColours').hidden = !on; $('mkColour').setAttribute('aria-expanded', String(on));
  if (on) ($('mkColours').querySelector('[aria-pressed="true"]') || $('mkColours').querySelector('button')).focus();
}
/* A colour picked: it is used for the next marks, and the selected mark (if any) takes it too */
function pickColour(k) {
  flushNudge(); // keyboard nudges just before: their own undo step, first
  MK.colour = k; ls.set('markup.colour', k);
  showColours(false);
  const m = MK.list[MK.sel];
  if (m && colourOf(m).k !== k) {
    const before = clone(MK.list);
    if (k === 'red') delete m.c; else m.c = k;
    commit(before);
  } else renderMarks();
}
function editText() {
  MK.kbEdit = MK.kb; // started from the keyboard (T, with the photo focused): Enter hands the keyboard back to the photo
  const ti = $('mkTextIn'); ti.hidden = false; ti.focus(); ti.select();
}
function addText() {
  if (!$('lbImg').naturalWidth) return;
  settle();
  const before = clone(MK.list), c = viewCentre();
  const m = withColour({ t: 'text', x: r4(c.u), y: r4(c.v), s: TEXT_DEFAULT, text: 'Text' });
  MK.list.push(m);
  select(MK.list.indexOf(m)); fitText(MK.sel);
  commit(before);
  editText();
}
function addArrow() { // from the keyboard
  if (!$('lbImg').naturalWidth) return;
  settle();
  const before = clone(MK.list), c = viewCentre();
  MK.list.push(quickArrow(c.u, c.v));
  select(MK.list.length - 1);
  commit(before);
}
function undoRedo(dir) {
  settle(); // first: finishing the typing adds an undo step and clears redo
  const from = dir === 'undo' ? MK.undo : MK.redo, to = dir === 'undo' ? MK.redo : MK.undo;
  if (!from.length) return;
  to.push(clone(MK.list)); MK.list = from.pop(); MK.sel = -1;
  commit();
}
function deleteSel() {
  const m = MK.list[MK.sel]; if (!m) return;
  if (document.activeElement === $('mkDel') && $('mkDel').matches(':focus-visible')) $('lbPic').focus(); // pressed from the keyboard, and about to be disabled: keep the keyboard on the photo
  settle();
  const i = MK.list.indexOf(m); if (i < 0) { MK.sel = -1; renderMarks(); return; } // an emptied label: already gone
  const before = clone(MK.list);
  MK.list.splice(i, 1); MK.sel = -1;
  commit(before);
}
/* Keyboard: with the photo focused in Markup, [ and ] pick a mark, arrow keys move it, + and − resize it */
function keyEdit(e) {
  const k = e.key;
  if (k === '[' || k === ']') {
    settle(); const o = order(); if (!o.length) return;
    const at = o.indexOf(MK.sel), next = at < 0 ? (k === ']' ? 0 : o.length - 1) : (at + (k === ']' ? 1 : o.length - 1)) % o.length;
    select(o[next]); return true;
  }
  if (k === 'a' || k === 'A') { addArrow(); return true; }
  if (k === 't' || k === 'T') { addText(); return true; }
  const m = MK.list[MK.sel]; if (!m) return false;
  const step = e.shiftKey ? 0.05 : 0.01, mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[k];
  const grow = k === '+' || k === '=' ? 1.1 : k === '-' || k === '_' ? 1 / 1.1 : 0;
  if (!mv && !grow) return false;
  if (!$('lbImg').naturalWidth) return true; // the photo hasn't loaded yet
  if (!MK.nudge) { settle(); MK.nudge = { before: clone(MK.list), t: 0 }; } // a run of presses (or a held key) is one undo step
  const i = MK.list.indexOf(m); if (i < 0) return true;
  if (isText(m)) {
    if (mv) { m.x = r4(clamp01(m.x + mv[0])); m.y = r4(clamp01(m.y + mv[1])); }
    else m.s = r4(Math.max(TEXT_MIN, Math.min(TEXT_MAX, m.s * grow)));
    renderMarks(); fitText(i);
  } else if (mv && e.altKey) Object.assign(m, { x2: r4(clamp01(m.x2 + mv[0])), y2: r4(clamp01(m.y2 + mv[1])) }); // Option/Alt: the tip only, to turn it
  else if (mv) {
    const du = Math.max(-Math.min(m.x1, m.x2), Math.min(1 - Math.max(m.x1, m.x2), mv[0])), dv = Math.max(-Math.min(m.y1, m.y2), Math.min(1 - Math.max(m.y1, m.y2), mv[1]));
    Object.assign(m, { x1: r4(m.x1 + du), y1: r4(m.y1 + dv), x2: r4(m.x2 + du), y2: r4(m.y2 + dv) });
  } else { // longer or shorter from its tail, keeping its direction, never so short it can't be seen or past the edge
    const ar = vb().H / 1000, dx = m.x2 - m.x1, dy = m.y2 - m.y1, len = Math.hypot(dx, dy * ar) || 1e-6;
    let f = grow < 1 ? (len <= 0.03 ? 1 : Math.max(grow, 0.03 / len)) : grow; // shrinking stops at the shortest that can be seen
    for (const [p0, d] of [[m.x1, dx], [m.y1, dy]]) if (d) { const lim = ((d > 0 ? 1 : 0) - p0) / d; if (lim > 0) f = Math.min(f, lim); } // the tip stops at the edge
    Object.assign(m, { x2: r4(m.x1 + dx * f), y2: r4(m.y1 + dy * f) });
  }
  renderMarks();
  clearTimeout(MK.nudge.t); MK.nudge.t = setTimeout(flushNudge, 500);
  return true;
}
/* Saves a run of keyboard nudges as one undo step (if anything moved) */
function flushNudge() {
  const n = MK.nudge; if (!n) return;
  clearTimeout(n.t); MK.nudge = null;
  if (JSON.stringify(n.before) !== JSON.stringify(MK.list)) commit(n.before);
}

/* Photo viewer zoom: pinch, one-finger pan while zoomed, double-tap, ctrl/trackpad pinch on desktop */
const LB = { s: 1, x: 0, y: 0 };
function lbApply() { $('lbStage').style.transform = `translate(${LB.x}px,${LB.y}px) scale(${LB.s})`; if (MK.on && MK.sel >= 0) renderMarks(); } // dots stay finger-sized
function lbZoomReset() { LB.s = 1; LB.x = 0; LB.y = 0; lbApply(); }
function lbClamp() {
  if (LB.s <= 1.001) { LB.s = 1; LB.x = 0; LB.y = 0; return; }
  const img = $('lbStage'), box = $('lbPic').getBoundingClientRect();
  const mx = Math.max(0, (img.clientWidth * LB.s - box.width) / 2), my = Math.max(0, (img.clientHeight * LB.s - box.height) / 2);
  LB.x = Math.max(-mx, Math.min(mx, LB.x)); LB.y = Math.max(-my, Math.min(my, LB.y));
}
function lbZoomTo(s, fx, fy) { // fx, fy: point relative to the viewer centre
  const u = (fx - LB.x) / LB.s, v = (fy - LB.y) / LB.s;
  LB.s = Math.max(1, Math.min(6, s)); LB.x = fx - u * LB.s; LB.y = fy - v * LB.s;
  lbClamp(); lbApply();
}

/* Start-up wiring (event handlers and the like): main.js calls this once every module has loaded. */
function start() {
  $('sCam').onclick = () => $('camFile').click();
  $('sLib').onclick = () => $('libFile').click();
  /* After taking a photo, open it straight away with the name box ready */
  $('camFile').onchange = async e => {
    const files = [...e.target.files]; e.target.value = '';
    const ok = await addPhotos(files);
    const p = sel();
    if (ok && p && p.photos.length) {
      openLightbox(p.photos.length - 1);
      const n = $('lbName'); n.classList.add('prompt'); n.focus();
      setTimeout(() => n.classList.remove('prompt'), 2500);
    }
  };
  $('libFile').onchange = e => { addPhotos([...e.target.files]); e.target.value = ''; };
  $('lbName').addEventListener('input', () => {
    const p = sel(); if (!p) return;
    const id = p.photos[lbIdx], v = $('lbName').value.trim();
    p.captions = p.captions || {};
    if (v) p.captions[id] = v; else delete p.captions[id];
    clearTimeout(lbNameT); lbNameT = setTimeout(() => { saveStopQ(p); renderSheet(false); }, 400);
  });
  $('lbName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('lbName').blur(); } });
  $('lbName').addEventListener('blur', () => { const p = sel(); if (p) { clearTimeout(lbNameT); saveStopQ(p); renderSheet(false); } });
  $('lbClose').onclick = () => { $('lbName').blur(); setMarkup(false); vanish($('lb')); setTimeout(applyUpdate, 300); };
  $('lbImg').addEventListener('load', lbFit);
  if (window.ResizeObserver) new ResizeObserver(() => { if (!$('lb').hidden) { lbFit(); lbClamp(); lbApply(); } }).observe($('lbPic'));
  $('lbMarkup').onclick = () => setMarkup(true);
  $('mkDone').onclick = () => setMarkup(false);
  $('mkUndo').onclick = () => undoRedo('undo');
  $('mkRedo').onclick = () => undoRedo('redo');
  $('mkText').onclick = addText;
  $('mkDel').onclick = deleteSel;
  MK.colour = COLOURS.some(c => c.k === ls.get('markup.colour', '')) ? ls.get('markup.colour', '') : 'red';
  $('mkColours').innerHTML = COLOURS.map(c => `<button type="button" aria-pressed="false" data-c="${c.k}" aria-label="${c.name}" title="${c.name}" style="--sw:${c.v}"></button>`).join('');
  $('mkColours').addEventListener('focusout', e => { if (!$('mkColours').hidden && !e.relatedTarget?.closest?.('.mkcol') && e.relatedTarget) showColours(false); });
  $('mkColour').onclick = () => {
    flushNudge();
    const open = $('mkColours').hidden;
    if (document.activeElement === $('mkTextIn')) $('mkTextIn').blur(); // finish typing first, so a recolour is its own undo step
    showColours(open);
  };
  $('mkColours').onclick = e => { const b = e.target.closest('button[data-c]'); if (b) pickColour(b.dataset.c); };
  $('mkColours').addEventListener('keydown', e => {
    const bs = [...$('mkColours').querySelectorAll('button')], i = bs.indexOf(document.activeElement);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); bs[(i + (e.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); showColours(false); $('mkColour').focus(); }
  });
  const ti = $('mkTextIn');
  ti.addEventListener('input', () => {
    const m = MK.list[MK.sel]; if (!isText(m)) return;
    if (!MK.typing) MK.typing = clone(MK.list); // the list before this round of typing, for undo
    m.text = ti.value; renderMarks(); fitText(MK.sel);
  });
  const doneTyping = () => {
    if (!MK.typing) return;
    const before = MK.typing; MK.typing = false;
    const m = MK.list[MK.sel];
    if (isText(m) && !m.text.trim()) { MK.list.splice(MK.sel, 1); MK.sel = -1; }
    commit(before);
  };
  ti.addEventListener('blur', doneTyping);
  /* Enter (or Escape) ends the typing; the keyboard goes back to the photo, so [ ] and the arrow keys carry on working */
  ti.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (MK.kbEdit) $('lbPic').focus(); else ti.blur(); } });
  document.addEventListener('keydown', e => {
    if (!MK.on || $('lb').hidden || e.target === ti || e.target === $('lbName') || $('mkColours').contains(e.target)) return;
    if (MK.drag) { e.preventDefault(); if (e.key === 'Escape') mkCancel(); return; } // nothing else mid-drag (not even Enter on a button)
    if ((e.key === 'Backspace' || e.key === 'Delete') && MK.sel >= 0) { e.preventDefault(); deleteSel(); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undoRedo(e.shiftKey ? 'redo' : 'undo'); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); undoRedo('redo'); }
    else if (e.key === 'Escape') { e.preventDefault(); if (MK.sel >= 0) { settle(); select(-1); } else setMarkup(false); }
    else if (e.target === $('lbPic') && !e.metaKey && !e.ctrlKey && keyEdit(e)) e.preventDefault();
  });
  /* Keyboard hints (and the focus ring) only for keyboard users, not after a tap */
  $('lbPic').addEventListener('focus', () => { MK.kb = $('lbPic').matches(':focus-visible'); renderTools(); });
  $('lbPic').addEventListener('blur', () => { MK.kb = false; renderTools(); });
  (function attachLbZoom() {
    const pic = $('lbPic');
    const rel = (x, y) => { const r = pic.getBoundingClientRect(); return { x: x - (r.left + r.width / 2), y: y - (r.top + r.height / 2) }; };
    let pinch = null, pan = null, lastTap = 0;
    pic.addEventListener('touchstart', e => {
      e.preventDefault();
      const t = e.touches;
      if (MK.on && t.length === 1) { mkDown(t[0].clientX, t[0].clientY); if (MK.drag) MK.drag.tid = t[0].identifier; pan = null; return; }
      if (t.length === 2) mkCancel();
      if (t.length === 2) {
        const m = rel((t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2);
        pinch = { d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1, s: LB.s, u: (m.x - LB.x) / LB.s, v: (m.y - LB.y) / LB.s };
        pan = null;
      } else if (t.length === 1) {
        const now = Date.now(), p = rel(t[0].clientX, t[0].clientY);
        if (now - lastTap < 300) { lbZoomTo(LB.s > 1 ? 1 : 2.5, p.x, p.y); lastTap = 0; pan = null; return; }
        lastTap = now;
        pan = { x0: t[0].clientX, y0: t[0].clientY, x: LB.x, y: LB.y };
      }
    }, { passive: false });
    pic.addEventListener('touchmove', e => {
      e.preventDefault();
      const t = e.touches;
      if (MK.on && MK.drag && t.length === 1) { mkMove(t[0].clientX, t[0].clientY); return; }
      if (pinch && t.length === 2) {
        const m = rel((t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2);
        LB.s = Math.max(1, Math.min(6, pinch.s * Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) / pinch.d));
        LB.x = m.x - pinch.u * LB.s; LB.y = m.y - pinch.v * LB.s;
        lbClamp(); lbApply();
      } else if (pan && t.length === 1 && LB.s > 1) {
        LB.x = pan.x + (t[0].clientX - pan.x0); LB.y = pan.y + (t[0].clientY - pan.y0);
        lbClamp(); lbApply();
      }
    }, { passive: false });
    const end = e => {
      if (MK.drag && (!e.touches.length || [...e.changedTouches].some(c => c.identifier === MK.drag.tid))) { if (e.type === 'touchcancel') mkCancel(); else mkUp(); return; }
      if (e.touches.length < 2) pinch = null;
      if (e.touches.length === 1) pan = { x0: e.touches[0].clientX, y0: e.touches[0].clientY, x: LB.x, y: LB.y };
      if (!e.touches.length) pan = null;
    };
    pic.addEventListener('touchend', end); pic.addEventListener('touchcancel', end);
    /* A second finger anywhere else (a button, the caption) stops a drag on the photo and puts the change back */
    document.addEventListener('touchstart', e => { if (MK.drag && !pic.contains(e.target)) mkCancel(); }, { capture: true, passive: true });
    pic.addEventListener('wheel', e => {
      e.preventDefault();
      const p = rel(e.clientX, e.clientY);
      if (e.ctrlKey) lbZoomTo(LB.s * Math.exp(-e.deltaY * 0.01), p.x, p.y);
      else if (LB.s > 1) { LB.x -= e.deltaX; LB.y -= e.deltaY; lbClamp(); lbApply(); }
    }, { passive: false });
    pic.addEventListener('dblclick', e => { if (MK.on) return; const p = rel(e.clientX, e.clientY); lbZoomTo(LB.s > 1 ? 1 : 2.5, p.x, p.y); });
    pic.addEventListener('mousedown', e => { if (MK.on && e.button === 0) { e.preventDefault(); mkDown(e.clientX, e.clientY); } });
    window.addEventListener('mousemove', e => { if (MK.on && MK.drag) mkMove(e.clientX, e.clientY); });
    window.addEventListener('mouseup', () => { if (MK.on && MK.drag) mkUp(); });
    window.addEventListener('resize', () => { if (!$('lb').hidden) { lbFit(); lbClamp(); lbApply(); } });
  })();
  twoTap($('lbDel'), 'Remove', 'Tap again to remove', async () => {
    const p = sel(); if (!p) return;
    const gone = p.photos[lbIdx], before = { photos: p.photos, marks: p.marks && { ...p.marks }, labels: p.labels && { ...p.labels }, captions: p.captions && { ...p.captions } };
    p.photos = p.photos.filter((_, i) => i !== lbIdx);
    if (p.marks) delete p.marks[gone];
    if (p.labels) { delete p.labels[gone]; if (!Object.keys(p.labels).length) delete p.labels; }
    if (p.captions) delete p.captions[gone];
    try { await saveStop(p); } catch (_) { Object.assign(p, before); return; } // not saved: keep the photo
    try { await idb.del('blobs', gone); } catch (_) {}
    dropURL(gone);
    vanish($('lb')); renderSurvey(); toast('Photo removed');
  });
}

export { drawMarksCanvas, openLightbox, photoMarks, photoName, start };
