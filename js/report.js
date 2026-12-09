/* Observer: Building the PDF report. */
import { BRAND } from './config.js';
import { ctx2d, dropCanvas, fmtDate, loadImg } from './util.js';
import { dimsText, dimVal, hasDims } from './dims.js';
import { blobURL, getBlob } from './db.js';
import { S } from './state.js';
import { drawArrowsCanvas, photoMarks, photoName } from './photos.js';

/* ---------------- PDF report ---------------- */
async function reportImage(id, max, drawPins) {
  const b = await getBlob(id); if (!b) return null;
  const u = URL.createObjectURL(b); let c = null;
  try {
    const im = await loadImg(u);
    const s = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
    c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * s); c.height = Math.round(im.naturalHeight * s);
    const ctx = ctx2d(c);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(im, 0, 0, c.width, c.height);
    if (drawPins) drawPins(ctx, c.width, c.height);
    return { data: c.toDataURL('image/jpeg', 0.8), w: c.width, h: c.height };
  } finally { URL.revokeObjectURL(u); dropCanvas(c); }
}
/* Draw one numbered pin whose tip sits at (px, py). */
function drawPin(ctx, px, py, r, p, alpha = 1) {
  ctx.save(); ctx.globalAlpha = alpha;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(r * 1.0)}px Inter, Helvetica, Arial, sans-serif`;
  const y = py - r * 1.4;
  ctx.strokeStyle = '#2B2927'; ctx.lineWidth = Math.max(2, r * 0.16);
  ctx.beginPath(); ctx.moveTo(px, y + r); ctx.lineTo(px, py); ctx.stroke();
  ctx.beginPath(); ctx.arc(px, y, r, 0, Math.PI * 2);
  ctx.fillStyle = p.issue ? '#B0443B' : '#5C5650'; ctx.fill();
  ctx.lineWidth = Math.max(2, r * 0.18); ctx.strokeStyle = '#FFFFFF'; ctx.stroke();
  ctx.beginPath(); ctx.arc(px, y, r + Math.max(2, r * 0.18) / 2, 0, Math.PI * 2);
  ctx.lineWidth = Math.max(1, r * 0.05); ctx.strokeStyle = '#2B2927'; ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.fillText(String(p.n), px, y + r * 0.05);
  ctx.restore();
}
function pinPainter(stops) {
  return (ctx, w, h) => {
    const r = Math.max(14, Math.max(w, h) * 0.016);
    for (const p of stops) if (p.x != null) drawPin(ctx, p.x * w, p.y * h, r, p);
  };
}
/* Fraction of the sheet's longer side shown in each stop's plan close-up. */
const SNIP_FRACTION = 0.28;
/* Report text. The report is set in Inter (fonts/report: static TTFs subset to Latin, Greek, Cyrillic, punctuation,
   arrows, common maths). INTER_CP lists the subset's code points; anything else gets a look-alike or '?'.
   If the TTFs can't load it falls back to jsPDF's built-in Helvetica, which only has WinAnsi (cp1252): one
   character outside it garbles the whole line, so usual offenders get look-alikes, accents it lacks are stripped. */
const PDF_SUB = { '′': "'", '″': '"', '‴': "'''", '→': '->', '←': '<-', '↔': '<->', '⇒': '=>', '≥': '>=', '≤': '<=', '≠': '!=', '≈': '~', '−': '-', '‐': '-', '‑': '-', '‒': '-', '―': '—', 'Ł': 'L', 'ł': 'l', 'Đ': 'D', 'đ': 'd', 'ı': 'i', '\u00a0': ' ', '\u2009': ' ', '\u202f': ' ', '\u00ad': '', '\t': ' ', '\u2028': ' ', '\u2029': ' ' };
const CP1252 = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const pdfOk = ch => ch === '\n' || (ch >= ' ' && ch <= '~') || (ch >= '\u00a0' && ch <= '\u00ff') || CP1252.includes(ch);
const INTER_CP = ('20-7e,a0-ac,ae-148,14a-1c3,1c5-24f,2bb-2bc,2c6-2dd,374-376,37a-37f,384-38a,38c,38e-3a1,3a3-3d7,3dc-3dd,3f0-3f6,3f9-3fa,3fc-479,' +
  '480-49d,4a0-4ff,52f,1e00-1e9b,1e9d-1f15,1f18-1f1d,1f20-1f45,1f48-1f4d,1f50-1f57,1f59,1f5b,1f5d,1f5f-1f7d,1f80-1fb4,1fb6-1fc4,1fc6-1fd3,' +
  '1fd6-1fdb,1fdd-1fef,1ff2-1ff4,1ff6-1ffe,2000-200a,2010-2027,202f-2055,2057,205f,2070-2071,2074-208e,2090-209c,20a0-20af,20b1-20b5,' +
  '20b8-20ba,20bc-20c0,2100-2101,2103,2105-2106,2109,2113,2116-2117,211e-2122,2126,212a-212b,212e,2132,213b,214d,2150-217f,2183-2186,' +
  '2189,2190-2199,21a9-21aa,21b0-21b1,21b3-21b5,21ba-21bb,21d0,21d2,21d4,21de-21df,21e4-21e5,21e7,21ea,2202,2205-2206,220f,2211-2212,' +
  '221a,221e,222b,2236,2248,2260,2264-2265,2295-2298').split(',').map(r => { const [a, b = a] = r.split('-').map(h => parseInt(h, 16)); return [a, b]; });
const interOk = ch => { const c = ch.codePointAt(0); return c === 10 || INTER_CP.some(([a, b]) => c >= a && c <= b); };
function pdfSafe(t, inter) {
  const ok = inter ? interOk : pdfOk;
  let o = '';
  for (const ch of String(t ?? '').normalize('NFC').replace(/[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\u20e3\ufe00-\ufe0f\u{1f3fb}-\u{1f3ff}\u{1f1e6}-\u{1f1ff}\u{e0020}-\u{e007f}]/gu, '')) {
    if (inter && ok(ch)) { o += ch; continue; } // Inter has it: keep as typed
    if (ch in PDF_SUB) { o += PDF_SUB[ch]; continue; }
    if (ok(ch)) { o += ch; continue; }
    if (/\p{Extended_Pictographic}/u.test(ch)) continue; // emoji: leave out
    const b = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (inter && !b) continue; // stray combining mark
    o += b && [...b].every(ok) ? b : '?';
  }
  return o;
}
/* Inter TTFs as base64, fetched on the first report and kept for later ones. A failure isn't kept, so the next report retries. */
const REPORT_FONTS = { normal: 'Inter-Regular', bold: 'Inter-Bold', italic: 'Inter-Italic' };
let reportFonts = null;
async function loadReportFonts() {
  if (reportFonts) return reportFonts;
  const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const got = await Promise.all(Object.entries(REPORT_FONTS).map(async ([st, f]) => {
    const r = await fetch(`fonts/report/${f}.ttf`, AbortSignal.timeout ? { signal: AbortSignal.timeout(8000) } : {}); // a stalled fetch falls back too
    if (!r.ok) throw new Error(f + ' ' + r.status);
    const u = new Uint8Array(await r.arrayBuffer());
    if (u[0] !== 0 || u[1] !== 1 || u[2] !== 0 || u[3] !== 0) throw new Error(f + ' is not a TrueType font'); // e.g. a sign-in page
    return [st, b64(u)];
  }));
  return (reportFonts = Object.fromEntries(got));
}

async function buildReport(progress) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'letter', compress: true });
  let inter = false;
  try {
    const ff = await loadReportFonts();
    for (const [st, f] of Object.entries(REPORT_FONTS)) { doc.addFileToVFS(f + '.ttf', ff[st]); doc.addFont(f + '.ttf', 'Inter', st, undefined, 'Identity-H'); }
    inter = true;
  } catch (e) { console.warn('report font unavailable, using Helvetica', e); }
  const font = st => doc.setFont(inter ? 'Inter' : 'helvetica', st);
  { const t = doc.text, sp = doc.splitTextToSize, tw = doc.getTextWidth, f = x => Array.isArray(x) ? x.map(v => pdfSafe(v, inter)) : pdfSafe(x, inter); // every string is made safe once, here
    doc.text = function (x, ...a) { return t.call(this, f(x), ...a); };
    doc.splitTextToSize = function (x, ...a) { return sp.call(this, f(x), ...a); };
    doc.getTextWidth = function (x) { return tw.call(this, f(x)); }; }
  const W = 612, H = 792, M = 54, CW = W - 2 * M, CT = 64, BOTTOM = H - 58;
  /* Close-up of the plan around one stop's pin, cut from the full-resolution sheet. */
  /** @type {{ id: string, im: HTMLImageElement } | null} */
  let snipSheet = null; // only the sheet in use stays decoded
  const planSnip = async (sh, p, onSheet) => {
    if (snipSheet?.id !== sh.id) { if (snipSheet) snipSheet.im.src = ''; snipSheet = null; snipSheet = { id: sh.id, im: await loadImg(await blobURL(sh.mapId)) }; }
    const im = snipSheet.im, IW = im.naturalWidth, IH = im.naturalHeight;
    let cw = Math.round(Math.max(IW, IH) * SNIP_FRACTION), ch = Math.round(cw * 0.75);
    cw = Math.min(cw, IW); ch = Math.min(ch, IH);
    const sx = Math.max(0, Math.min(IW - cw, Math.round(p.x * IW - cw / 2)));
    const sy = Math.max(0, Math.min(IH - ch, Math.round(p.y * IH - ch / 2)));
    const outW = 800, outH = Math.round(800 * ch / cw), k = outW / cw;
    const c = document.createElement('canvas'); c.width = outW; c.height = outH;
    const ctx = ctx2d(c); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(im, sx, sy, cw, ch, 0, 0, outW, outH);
    for (const q of onSheet) {
      if (q.id === p.id) continue;
      const qx = (q.x * IW - sx) * k, qy = (q.y * IH - sy) * k;
      if (qx > -40 && qy > -10 && qx < outW + 40 && qy < outH + 60) drawPin(ctx, qx, qy, 24, q, 0.5);
    }
    const px = (p.x * IW - sx) * k, py = (p.y * IH - sy) * k;
    ctx.save(); ctx.strokeStyle = p.issue ? '#B0443B' : '#2B2927'; ctx.lineWidth = 6; ctx.setLineDash([18, 12]);
    ctx.beginPath(); ctx.arc(px, py - 30, 92, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    drawPin(ctx, px, py, 36, p);
    const data = c.toDataURL('image/jpeg', 0.82); dropCanvas(c);
    return { data, w: outW, h: outH };
  };
  const ACCENT = [43, 41, 39], BLACK = [43, 41, 39], MID = [110, 104, 98], DIV = [216, 211, 204], LO = [246, 244, 241], RED = [176, 68, 59], RED_SOFT = [247, 236, 234];
  /* Lumber & Light logo, rasterised once for the page headers. The report still builds if it can't load. */
  let logo = null;
  try {
    const im = await loadImg(BRAND.logo), lw = 528, lh = Math.round(lw * im.naturalHeight / im.naturalWidth);
    const lc = document.createElement('canvas'); lc.width = lw; lc.height = lh;
    lc.getContext('2d').drawImage(im, 0, 0, lw, lh);
    logo = { data: lc.toDataURL('image/png'), ar: lh / lw };
    lc.width = lc.height = 0;
  } catch (e) { logo = null; }
  const s = S.cur, stops = [...S.stops].sort((a, b) => a.n - b.n);
  const totalPhotos = stops.reduce((a, p) => a + (p.photos?.length || 0), 0);
  const issues = stops.filter(p => p.issue);
  let y = CT;
  const ensure = (h) => { if (y + h > BOTTOM) { doc.addPage(); y = CT; return true; } return false; };
  /* Tap a pin on the plan, an issue or a summary row to jump to that pin's details. Detail pages come last, so
     links are noted as the page is laid out and added once every pin's page is known. */
  const pageNo = () => doc.internal.getCurrentPageInfo().pageNumber;
  const jumps = [], pinAt = {};          // jumps: {page, x, y, w, h, id, num?: {x, y}}; pinAt[id] = {page, top}
  const jump = (id, x, yy, w, h, num) => jumps.push({ page: pageNo(), x, y: yy, w, h, id, num });
  const sectionHead = (t) => {
    ensure(40);
    font('bold'); doc.setFontSize(12); doc.setTextColor(...BLACK);
    doc.text(t, M, y + 12);
    doc.setDrawColor(...ACCENT); doc.setLineWidth(1.5); doc.line(M, y + 18, M + CW, y + 18);
    y += 30;
  };

  // Title block
  doc.setFillColor(...BLACK); doc.rect(M, y, CW, 108, 'F');
  font('bold'); doc.setFontSize(8.5); doc.setTextColor(176, 170, 163);
  doc.text('SITE SURVEY', M + 18, y + 26, { charSpace: 1.4 });
  doc.setFontSize(21); doc.setTextColor(255, 255, 255);
  const clip = (x, w, n) => { const l = doc.splitTextToSize(x, w); if (l.length > n) { l.length = n; l[n - 1] = l[n - 1].replace(/.{0,3}$/, '…'); } return l; }; // cut text ends in …
  let tl = doc.splitTextToSize(s.name || 'Untitled survey', CW - 36);
  if (tl.length > 1) { doc.setFontSize(19); tl = clip(s.name, CW - 36, 2); } // two lines: smaller and higher, clear of the meta row
  doc.text(tl, M + 18, y + (tl.length > 1 ? 47 : 52));
  const meta = [['Surveyor', s.surveyor || '—'], ['Date', fmtDate(s.createdAt, false)], ['Pins', String(stops.length)]];
  if (issues.length) meta.push(['Issues', String(issues.length)]);   // only when something is flagged; "Issues 0" reads oddly
  let mx = M + 18; doc.setFontSize(9);
  for (const [k, v] of meta) {
    font('normal'); doc.setTextColor(170, 170, 170); doc.text(k.toUpperCase(), mx, y + 88, { charSpace: 0.6 });
    font('bold'); doc.setTextColor(255, 255, 255);
    const vv = clip(v, 140, 1)[0]; doc.text(vv, mx, y + 100);
    mx += Math.max(70, doc.getTextWidth(vv) + 28, doc.getTextWidth(k.toUpperCase()) + 28);
  }
  y += 108 + 20;

  // Plan sheets with pins
  const sheets = (s.sheets || []).filter(sh => sh.mapId);
  const multi = sheets.length > 1;
  const sheetName = id => (sheets.find(x => x.id === id) || {}).name || '';
  let plansDrawn = 0;
  for (const sh of sheets) {
    const pins = stops.filter(p => p.sheetId === sh.id && p.x != null);
    if (multi && !pins.length) continue;
    progress(multi ? `Adding ${sh.name}…` : 'Adding the plan…');
    let img = null; try { img = await reportImage(sh.mapId, 3000, pinPainter(pins)); } catch (e) { console.warn('plan skipped', e); }
    if (img) {
      if (plansDrawn) { doc.addPage(); y = CT; }
      plansDrawn++;
      sectionHead(multi ? `Site plan — ${sh.name}` : 'Site plan');
      let w = CW, h = CW * img.h / img.w;
      const maxH = BOTTOM - y - 18;
      if (h > maxH) { h = maxH; w = h * img.w / img.h; }
      const x = M + (CW - w) / 2;
      doc.addImage(img.data, 'JPEG', x, y, w, h, undefined, 'FAST');
      doc.setDrawColor(...DIV); doc.setLineWidth(0.75); doc.rect(x, y, w, h);
      { const k = w / img.w, r = Math.max(14, Math.max(img.w, img.h) * 0.016) * k, hr = Math.max(r * 1.25, 7);   // same pin size as pinPainter
        for (const p of pins) { const px = x + p.x * w, py = y + p.y * h, cy = py - r * 1.4; jump(p.id, px - hr, cy - hr, hr * 2, py - cy + hr); } }
      y += h + 12;
      font('italic'); doc.setFontSize(8.5); doc.setTextColor(...MID);
      const cap = (multi ? `Pins on this sheet: ${pins.map(p => p.n).join(', ')}. ` : 'Numbered pins mark where each note and photo was taken. ') + (pins.some(p => p.issue) ? 'Red pins are issues. ' : '') + 'Tap a pin to go to its details.';
      doc.text(doc.splitTextToSize(cap, CW), M, y + 4);
      y += 18;
    }
  }

  if (plansDrawn) { doc.addPage(); y = CT; }

  // Issues
  if (issues.length) {
    ensure(40);
    font('bold'); doc.setFontSize(12); doc.setTextColor(...RED);
    doc.text(`Issues (${issues.length})`, M, y + 12);
    doc.setDrawColor(...RED); doc.setLineWidth(3); doc.line(M, y + 18, M + CW, y + 18);
    y += 30;
    for (const p of issues) {
      doc.setFontSize(10);
      let nl = p.note ? doc.splitTextToSize(p.note, CW - 44) : [];
      if (nl.length > 6) { nl = nl.slice(0, 6); nl[5] = nl[5].replace(/.{0,3}$/, '…'); }
      const zl = doc.splitTextToSize(p.zone || 'No location named', CW - 44);
      const dl = hasDims(p) ? doc.splitTextToSize(dimsText(p, true), CW - 44) : [];
      const h = 14 + zl.length * 13 + dl.length * 13 + nl.length * 13 + 14;
      ensure(Math.min(h, 120));
      const top = y;
      doc.setFillColor(...RED_SOFT); doc.rect(M, top, CW, h, 'F');
      doc.setFillColor(...RED); doc.rect(M, top, 3, h, 'F');
      doc.circle(M + 20, top + 17, 9, 'F');
      font('bold'); doc.setFontSize(9); doc.setTextColor(255, 255, 255);
      doc.text(String(p.n), M + 20, top + 20.2, { align: 'center' });
      doc.setFontSize(10.5); doc.setTextColor(...BLACK);
      y = top + 20;
      for (const l of zl) { doc.text(l, M + 38, y); y += 13; }
      font('normal'); doc.setFontSize(10);
      if (dl.length) { doc.setTextColor(...MID); for (const l of dl) { doc.text(l, M + 38, y); y += 13; } doc.setTextColor(...BLACK); }
      for (const l of nl) { doc.text(l, M + 38, y); y += 13; }
      doc.setFontSize(8.5); doc.setTextColor(...MID);
      const lead = `Pin ${p.n}${multi && sheetName(p.sheetId) ? ' · ' + sheetName(p.sheetId) : ''} · details on page `;
      doc.text(lead, M + 38, y);
      jump(p.id, M, top, CW, h, { x: M + 38 + doc.getTextWidth(lead), y, size: 8.5, align: 'left' });
      y = Math.max(y, top + h) + 8;
    }
    y += 16;
  }

  // Summary table
  sectionHead('Pin summary');
  const anyDims = stops.some(hasDims);
  const cols = [{ t: '#', w: 30 }, { t: 'Location', w: 0 }];
  if (multi) cols.push({ t: 'Sheet', w: 80 });
  if (anyDims) cols.push({ t: 'Room (W × D · Clg)', w: 104 });
  cols.push({ t: 'Notes', w: 0 }, { t: 'Page', w: 42 });
  { const free = CW - cols.reduce((a, c) => a + c.w, 0); cols[1].w = Math.round(free * 0.38); cols[cols.length - 2].w = free - cols[1].w; }
  const cNote = cols.length - 2, cSheet = multi ? 2 : -1, cDim = anyDims ? (multi ? 3 : 2) : -1;
  const head = () => {
    doc.setFillColor(...BLACK); doc.rect(M, y, CW, 22, 'F');
    font('bold'); doc.setFontSize(9); doc.setTextColor(255, 255, 255);
    let cx = M; for (const c of cols) { doc.text(c.t, cx + 7, y + 14.5); cx += c.w; }
    y += 22;
  };
  head();
  stops.forEach((p, i) => {
    font('normal'); doc.setFontSize(9);
    const zl = doc.splitTextToSize(p.zone || '—', cols[1].w - 14).slice(0, 3);
    let nl = doc.splitTextToSize((p.note || '—').replace(/\s+/g, ' '), cols[cNote].w - 14);
    if (nl.length > 3) { nl = nl.slice(0, 3); nl[2] = nl[2].replace(/.{0,3}$/, '…'); }
    const shl = multi ? doc.splitTextToSize(sheetName(p.sheetId) || '—', cols[cSheet].w - 14).slice(0, 3) : [];
    let dml = [];
    if (anyDims) {
      const d = p.dims || {}, t = [];
      if (d.w || d.d) t.push([d.w, d.d].map(v => v ? dimVal(v) : '–').join(' × '));
      if (d.h) t.push('Clg ' + dimVal(d.h));
      dml = t.length ? t.flatMap(x => doc.splitTextToSize(x, cols[cDim].w - 14)).slice(0, 3) : ['—'];
    }
    const rh = Math.max(zl.length, nl.length, shl.length, dml.length) * 11.5 + 11;
    if (ensure(rh)) head();
    if (p.issue) { doc.setFillColor(...RED_SOFT); doc.rect(M, y, CW, rh, 'F'); doc.setFillColor(...RED); doc.rect(M, y, 3, rh, 'F'); }
    else if (i % 2 === 0) { doc.setFillColor(...LO); doc.rect(M, y, CW, rh, 'F'); }
    doc.setDrawColor(...DIV); doc.setLineWidth(0.5); doc.line(M, y + rh, M + CW, y + rh);
    doc.setTextColor(...BLACK);
    let cx = M;
    font('bold'); if (p.issue) doc.setTextColor(...RED); doc.text(String(p.n), cx + 7, y + 15); cx += cols[0].w;
    doc.text(zl, cx + 7, y + 15, { lineHeightFactor: 1.28 }); doc.setTextColor(...BLACK); cx += cols[1].w;
    font('normal');
    if (multi) { doc.text(shl, cx + 7, y + 15, { lineHeightFactor: 1.28 }); cx += cols[cSheet].w; }
    if (anyDims) { doc.text(dml, cx + 7, y + 15, { lineHeightFactor: 1.28 }); cx += cols[cDim].w; }
    doc.text(nl, cx + 7, y + 15, { lineHeightFactor: 1.28 }); cx += cols[cNote].w;
    jump(p.id, M, y, CW, rh, { x: cx + cols[cols.length - 1].w - 8, y: y + 15, size: 9, align: 'right' });   // page number filled in at the end
    y += rh;
  });
  y += 24;

  // Stop details
  // Stops with photos always start on a fresh page, so a stop's title never sits apart from its photos
  const hasPhotos = p => (p.photos?.length || 0) > 0;
  if (stops.length && hasPhotos(stops[0]) && y > CT) { doc.addPage(); y = CT; }
  if (stops.length) ensure(30 + 80);                 // the heading never sits alone at the foot of a page
  sectionHead('Pin details');
  const detailsTop = { page: pageNo(), y };
  let done = 0;
  for (const p of stops) {
    const atStart = pageNo() === detailsTop.page && y === detailsTop.y;   // right under the "Pin details" heading
    if (hasPhotos(p) && !atStart && y > CT) { doc.addPage(); y = CT; }
    const shp = p.x != null ? sheets.find(x => x.id === p.sheetId) : null;
    let snip = null;
    if (shp) { progress(`Adding plan detail for pin ${p.n}…`); try { snip = await planSnip(shp, p, stops.filter(q => q.sheetId === shp.id && q.x != null)); } catch (_) {} }
    ensure(snip ? 54 + 210 * snip.h / snip.w + 18 : 70);
    pinAt[p.id] = { page: pageNo(), top: Math.max(0, y - 10) };
    doc.setFillColor(...(p.issue ? RED_SOFT : LO)); doc.rect(M, y, CW, 28, 'F');
    doc.setDrawColor(...(p.issue ? RED : BLACK)); doc.setLineWidth(p.issue ? 2.5 : 1.5); doc.line(M, y, M + CW, y);
    font('bold'); doc.setFontSize(11.5); doc.setTextColor(...BLACK);
    doc.text(doc.splitTextToSize(`Pin ${p.n} — ${p.zone || 'No location named'}`, p.issue ? CW - 180 : CW - 130)[0], M + 10, y + 18);
    font('normal'); doc.setFontSize(8.5); doc.setTextColor(...MID);
    doc.text(fmtDate(p.createdAt), M + CW - 10, y + 18, { align: 'right' });
    if (p.issue) {
      const dw = doc.getTextWidth(fmtDate(p.createdAt));
      font('bold'); doc.setTextColor(...RED);
      doc.text('ISSUE', M + CW - 22 - dw, y + 18, { align: 'right', charSpace: 0.8 });
      font('normal'); doc.setTextColor(...MID);
    }
    y += 38;
    const sub = [];
    if (hasDims(p)) sub.push('Room: ' + dimsText(p, true));
    if (p.gps) sub.push(`GPS ${p.gps.lat}, ${p.gps.lon} (±${p.gps.acc} m)`);
    if (multi && sheetName(p.sheetId)) sub.push('Sheet: ' + sheetName(p.sheetId));
    if (sheets.length && p.x == null) sub.push('not pinned on plan');
    if (sub.length) { doc.text(sub.join('  ·  '), M, y); y += 16; } else y += 2;
    if (snip) {
      // Plan close-up on the left, notes beside it
      const sw = 210, sh2 = sw * snip.h / snip.w;
      ensure(sh2 + 18);
      const top = y;
      doc.addImage(snip.data, 'JPEG', M, top, sw, sh2, undefined, 'FAST');
      doc.setDrawColor(...DIV); doc.setLineWidth(0.75); doc.rect(M, top, sw, sh2);
      font('normal'); doc.setFontSize(7.5); doc.setTextColor(...MID);
      doc.text('Plan detail' + (multi ? ' — ' + shp.name : ''), M, top + sh2 + 10);
      const nx = M + sw + 14, nw = CW - sw - 14;
      let ny = top, broke = false;
      if (p.note) {
        doc.setFontSize(10.5); doc.setTextColor(...BLACK);
        for (const line of doc.splitTextToSize(p.note, nw)) {
          if (ny + 15 > BOTTOM) { doc.addPage(); ny = CT; broke = true; }
          doc.text(line, broke ? M : nx, ny + 10); ny += 14.5;
        }
      }
      y = (broke ? ny : Math.max(top + sh2 + 14, ny)) + 12;
    } else if (p.note) {
      font('normal'); doc.setFontSize(10.5); doc.setTextColor(...BLACK);
      for (const line of doc.splitTextToSize(p.note, CW)) { ensure(15); doc.text(line, M, y + 4); y += 14.5; }
      y += 8;
    }
    const ph = p.photos || [];
    const gap = 12, colW = (CW - gap) / 2;
    /* Up to 4 photos are fitted onto the pin's page, smaller if need be, as long as every photo's long side stays
       at least MIN_PHOTO pt (about 2 in); more than that, or too small, and they flow on to the next page at full size. */
    const MIN_PHOTO = 140, FIT_MAX = 4;
    const loadPhoto = async j => {
      done++; progress(`Adding photo ${done} of ${totalPhotos}…`);
      const mk = photoMarks(p, ph[j]);
      let im = null; // one unreadable photo, or a phone out of image memory, skips that photo, not the report
      try { im = await reportImage(ph[j], 1400, mk.length ? (ctx, w, h) => drawArrowsCanvas(ctx, w, h, mk) : null); } catch (e) { console.warn('photo skipped', e); }
      if (!im) return null;
      let w = colW, h = colW * im.h / im.w;
      if (h > colW * 1.3) { h = colW * 1.3; w = h * im.w / im.h; }
      return { im, w, h, label: `${p.n}.${j + 1}`, name: photoName(p, ph[j]) };
    };
    const CAP_H = 2 * 10.5;                        // a caption is at most 2 lines; the fit reserves that much per row
    const drawRow = (row, scale) => {
      // Photos sit side by side from the left margin, each caption right under its own photo
      doc.setFontSize(8.5);
      row.forEach(q => { q.cw = Math.max(q.w * scale, 110); font(q.name ? 'bold' : 'normal'); q.lines = doc.splitTextToSize(`Photo ${q.label}${q.name ? ' — ' + q.name : ''}`, q.cw); if (q.lines.length > 2) { q.lines.length = 2; q.lines[1] = q.lines[1].replace(/.{0,2}$/, '…'); } });
      const capH = Math.max(...row.map(q => q.lines.length)) * 10.5, imgH = Math.max(...row.map(q => q.h)) * scale;
      ensure(imgH + 6 + capH);
      let x = M;
      row.forEach(q => {
        const qw = q.w * scale, qh = q.h * scale;
        doc.addImage(q.im.data, 'JPEG', x, y, qw, qh, undefined, 'FAST');
        font(q.name ? 'bold' : 'normal'); doc.setFontSize(8.5); doc.setTextColor(...(q.name ? BLACK : MID));
        doc.text(q.lines, x, y + qh + 12, { lineHeightFactor: 1.2 });
        x += Math.max(qw, q.cw) + gap;
      });
      y += imgH + 6 + capH + 8;
    };
    if (ph.length && ph.length <= FIT_MAX) {
      const got = (await Promise.all(ph.map((_, j) => loadPhoto(j)))).filter(Boolean);   // one pin's few photos: fine to hold at once
      const rows = []; for (let i = 0; i < got.length; i += 2) rows.push(got.slice(i, i + 2));
      if (rows.length) {
        const fixed = rows.length * (CAP_H + 6 + 8) + 2, imgs = rows.map(r => Math.max(...r.map(q => q.h)));
        const room = BOTTOM - y - fixed, need = imgs.reduce((a, b) => a + b, 0);
        let scale = 1;
        if (need > room && room > 0) { const f = room / need; if (Math.min(...got.map(q => Math.max(q.w, q.h))) * f >= MIN_PHOTO) scale = f; }
        for (const r of rows) drawRow(r, scale);
      }
    } else {
      for (let i = 0; i < ph.length; i += 2) {
        const row = []; for (let j = i; j < Math.min(i + 2, ph.length); j++) { const q = await loadPhoto(j); if (q) row.push(q); }
        if (row.length) drawRow(row, 1);
      }
    }
    y += 14;
  }

  if (snipSheet) snipSheet.im.src = ''; snipSheet = null;
  for (const j of jumps) {
    const to = pinAt[j.id]; if (!to) continue;
    doc.setPage(j.page);
    doc.link(j.x, j.y, j.w, j.h, { pageNumber: to.page, top: to.top });
    if (j.num) { font('bold'); doc.setFontSize(j.num.size); doc.setTextColor(...BLACK); doc.text(String(to.page), j.num.x, j.num.y, { align: j.num.align }); }
  }
  // Header + footer on every page
  const N = doc.getNumberOfPages();
  for (let i = 1; i <= N; i++) {
    doc.setPage(i);
    font('bold'); doc.setFontSize(9); doc.setTextColor(...BLACK);
    doc.text(BRAND.name, M, 38);
    const cw = doc.getTextWidth(BRAND.name);
    font('normal'); doc.setTextColor(...MID);
    doc.text('  |  ' + BRAND.tagline, M + cw, 38);
    if (logo) { const lw = 33, lh = lw * logo.ar; doc.addImage(logo.data, 'PNG', M + CW - lw, 40 - lh, lw, lh, 'llogo'); }
    doc.setDrawColor(...ACCENT); doc.setLineWidth(1); doc.line(M, 46, M + CW, 46);
    doc.setLineWidth(0.5); doc.line(M, H - 44, M + CW, H - 44);
    font('normal'); doc.setFontSize(8.5); doc.setTextColor(...MID);
    const foot = (s.name ? clip(s.name, 260, 1)[0] + '  ·  ' : '') + (BRAND.site || ('Generated ' + fmtDate(new Date().toISOString())));
    doc.text(foot, M, H - 30);
    doc.text(`Page ${i} of ${N}`, M + CW, H - 30, { align: 'right' });
  }
  return doc.output('blob');
}

export { buildReport };
