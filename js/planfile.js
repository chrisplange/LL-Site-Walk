/* Observer: Loading a plan from a PDF or an image, and choosing PDF pages. */
import { $, ctx2d, dropCanvas, esc, shrink, toast, uid } from './util.js';
import { dropURL, idb, putBlob } from './db.js';
import { S, touch, whileBusy } from './state.js';
import { curSheet, renderSurvey, syncSheet } from './sheets.js';
import { DETAIL } from './zoom.js';

/* ---------------- plans (PDF or image) ---------------- */

async function renderPdfPage(pdf, n, maxSide) {
  const page = await pdf.getPage(n);
  const v1 = page.getViewport({ scale: 1 });
  let scale = maxSide / Math.max(v1.width, v1.height);
  const px = v1.width * v1.height * scale * scale;
  if (px > 16e6) scale *= Math.sqrt(16e6 / px); // iOS canvas limit
  const vp = page.getViewport({ scale });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = ctx2d(c); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
  try { await page.render({ canvasContext: ctx, viewport: vp }).promise; } catch (e) { dropCanvas(c); throw e; } finally { page.cleanup(); }
  return c;
}
function busy(msg) {
  const P = $('mapPanel'); P.hidden = false; P.dataset.mode = 'busy';
  P.innerHTML = `<div class="empty"><h2>${esc(msg)}</h2><p class="sub">Large plan sets can take a few seconds.</p></div>`;
}
async function pdfSheetBlob(pdf, n) {
  const c = await renderPdfPage(pdf, n, 4096), w = c.width, h = c.height;
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
  dropCanvas(c);
  if (!blob) throw new Error('The sheet could not be converted');
  return { blob, w, h };
}
async function addPdfPages(pdf, pages, labels, base, file) {
  /** @type {any[]} */
  const items = []; let k = 0;
  for (const n of pages) {
    k++; busy(pages.length > 1 ? `Preparing sheet ${k} of ${pages.length}…` : 'Preparing the sheet…');
    const r = await pdfSheetBlob(pdf, n);
    items.push({ ...r, name: (labels && labels[n - 1]) || (pdf.numPages > 1 ? `Page ${n}` : base), page: n });
  }
  if (file && file.size <= PDF_KEEP_MAX) {
    busy('Saving the sheets for sharp zoom…');
    const src = await pdfDetailSources(file, pages, pdf.numPages);
    for (const it of items) if (src[it.page]) { it.pdfBlob = src[it.page].blob; it.pdfPage = src[it.page].page; }
  }
  await applySheets(items);
}
/* pdf-lib (loaded only when a PDF plan is added) copies each picked page into its own small PDF.
   If that can't be done (for example a secured plan set), the whole file is kept once and shared by its sheets. */
let pdfLibP = null;
const loadPdfLib = () => pdfLibP || (pdfLibP = new Promise((res, rej) => {
  if (window.PDFLib) return res(window.PDFLib);
  const sc = document.createElement('script'); sc.src = 'vendor/pdf-lib.min.js';
  sc.onload = () => (window.PDFLib ? res(window.PDFLib) : rej(new Error('pdf-lib missing')));
  sc.onerror = () => { pdfLibP = null; rej(new Error('pdf-lib did not load')); };
  document.head.appendChild(sc);
}));
/* Above this a plan set is too big to parse again on a phone or to store and sync: its sheets keep only the picture. */
const PDF_KEEP_MAX = 40e6;
async function pdfDetailSources(file, pages, numPages) {
  const out = {};
  if (numPages === 1) { out[1] = { blob: new Blob([file], { type: 'application/pdf' }), page: 1 }; return out; }
  try {
    const L = await loadPdfLib();
    const src = await L.PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true, updateMetadata: false });
    if (src.isEncrypted) throw new Error('secured');
    for (const n of pages) {
      const d = await L.PDFDocument.create();
      const [pg] = await d.copyPages(src, [n - 1]); d.addPage(pg);
      out[n] = { blob: new Blob([await d.save()], { type: 'application/pdf' }), page: 1 };
    }
  } catch (_) {
    const whole = new Blob([file], { type: 'application/pdf' });
    for (const n of pages) out[n] = { blob: whole, page: n };
  }
  return out;
}
/* Delete a sheet's stored files unless another sheet in the survey still uses them (a shared plan-set PDF). */
async function releaseSheetBlobs(sh, others) {
  for (const id of [sh.mapId, sh.pdfId]) {
    if (!id || others.some(o => o.mapId === id || o.pdfId === id)) continue;
    try { await idb.del('blobs', id); } catch (_) {}
    dropURL(id); DETAIL.docs.delete(id);
  }
}
/* Add sheets to the survey, or replace the image of the current sheet. */
async function applySheets(items) {
  const s = S.cur; if (!s) return;
  const made = []; // blobs stored here, removed again if the survey is closed before they are used
  const put = async b => { const id = await putBlob(b); made.push(id); return id; };
  const pdfIds = new Map(); // one stored copy per PDF, even when several sheets share it
  const setPdf = async (sh, it) => {
    delete sh.pdfId; delete sh.pdfPage;
    if (!it.pdfBlob) return;
    if (!pdfIds.has(it.pdfBlob)) { let id = null; try { id = await put(it.pdfBlob); } catch (_) {} pdfIds.set(it.pdfBlob, id); }
    const id = pdfIds.get(it.pdfBlob);
    if (id) { sh.pdfId = id; if (it.pdfPage > 1) sh.pdfPage = it.pdfPage; }
  };
  const replace = S.fileMode === 'replace' && curSheet() && items.length, cur = replace && curSheet(), add = [];
  let rep = null;
  try {
    if (replace) { const it = items[0]; rep = { mapId: await put(it.blob), w: it.w, h: it.h }; await setPdf(rep, it); }
    else for (const it of items) { const sh = { id: uid(), name: String(it.name || 'Sheet').slice(0, 40), mapId: await put(it.blob), w: it.w, h: it.h }; await setPdf(sh, it); add.push(sh); }
  } catch (e) { for (const id of made) { try { await idb.del('blobs', id); } catch (_) {} } throw e; }
  if (S.cur !== s) { // went Back (or opened another survey) while the sheets were prepared
    for (const id of made) { try { await idb.del('blobs', id); } catch (_) {} }
    S.fileMode = 'add'; $('mapPanel').dataset.mode = ''; if (S.cur) renderSurvey(true);
    return toast('The plan was not added: its survey was closed first.', 4000);
  }
  if (replace) {
    const old = { mapId: cur.mapId, pdfId: cur.pdfId };
    delete cur.pdfId; delete cur.pdfPage; Object.assign(cur, rep);
    await releaseSheetBlobs(old, s.sheets);
  } else if (add.length) { s.sheets.push(...add); s.sheetId = add[0].id; }
  s.noMap = false; syncSheet(); await touch();
  const n = items.length, replaced = !!replace;
  S.zoom = 1; S.fileMode = 'add'; S.sheetKey = ''; $('mapPanel').dataset.mode = ''; renderSurvey(true);
  toast(replaced ? 'Sheet replaced.' : n > 1 ? `${n} sheets added. Switch between them with the tabs above the plan.` : (s.sheets.length > 1 ? 'Sheet added.' : 'Plan loaded. Tap Drop pin to start.'), 4000);
}
async function pickSheets(pdf, labels, file) {
  const P = $('mapPanel'); P.hidden = false; P.dataset.mode = 'pick';
  const N = pdf.numPages, M = Math.min(N, 60), replace = S.fileMode === 'replace';
  P.innerHTML = `<div class="empty"><h2>${replace ? 'Pick the replacement sheet' : 'Pick the sheets'}</h2>
    <p class="sub">This PDF has ${N} pages${N > 60 ? ' (showing the first 60)' : ''}. ${replace ? 'Tap the page to use.' : 'Tap every page your walk covers, then tap Add.'}</p>
    <div class="sheets" id="sheetGrid"></div>
    <div class="row"><button class="btn primary" id="sheetAdd" ${replace ? 'hidden' : ''} disabled>Add sheets</button><button class="btn" id="sheetCancel">Cancel</button></div></div>`;
  const picked = new Set();
  $('sheetCancel').onclick = () => { P.dataset.mode = ''; S.fileMode = 'add'; dropPickPdf(); renderSurvey(); };
  const go = async (pages) => {
    try { await whileBusy(() => addPdfPages(pdf, pages, labels, 'Sheet', file)); }
    catch (err) { P.dataset.mode = ''; renderSurvey(); toast('Could not use that sheet: ' + (err.message || err)); }
    finally { dropPickPdf(); }
  };
  $('sheetAdd').onclick = () => { if (picked.size) go([...picked].sort((a, b) => a - b)); };
  const grid = $('sheetGrid');
  for (let i = 1; i <= M; i++) {
    const b = document.createElement('button');
    b.innerHTML = `<span class="hint">${esc((labels && labels[i - 1]) || 'Page ' + i)}</span>`;
    b.onclick = () => {
      if (replace) { grid.querySelectorAll('button').forEach(x => (x.disabled = true)); go([i]); return; }
      if (picked.has(i)) { picked.delete(i); b.classList.remove('picked'); } else { picked.add(i); b.classList.add('picked'); }
      const a = $('sheetAdd'); a.disabled = !picked.size;
      a.textContent = picked.size ? `Add ${picked.size} sheet${picked.size === 1 ? '' : 's'}` : 'Add sheets';
    };
    grid.appendChild(b);
  }
  for (let i = 1; i <= M; i++) {
    if (P.dataset.mode !== 'pick') break;
    try { const c = await renderPdfPage(pdf, i, 260); grid.children[i - 1]?.prepend(c); } catch (_) {}
  }
}
/* The PDF behind the sheet picker. pdf.js keeps the whole file in its worker until destroy(). */
let pickPdf = null;
function dropPickPdf() { if (pickPdf) pickPdf.destroy().catch(() => {}); pickPdf = null; }

/* Start-up wiring (event handlers and the like): main.js calls this once every module has loaded. */
function start() {
  if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  $('mapFile').onchange = e => whileBusy(async () => {
    const f = e.target.files[0]; e.target.value = ''; if (!f || !S.cur) return;
    dropPickPdf();
    if (S.fileMode === 'replace' && !curSheet()) S.fileMode = 'add';
    const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
    const base = f.name.replace(/\.[^.]+$/, '').trim().slice(0, 40) || 'Sheet';
    try {
      if (isPdf) {
        if (!window.pdfjsLib) throw new Error('the PDF reader did not load');
        toast('Opening PDF…');
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
        let labels = null; try { labels = await pdf.getPageLabels(); } catch (_) {}
        if (pdf.numPages > 1) { pickPdf = pdf; await pickSheets(pdf, labels, f); }
        else try { await addPdfPages(pdf, [1], labels, base, f); } finally { pdf.destroy().catch(() => {}); }
      } else {
        busy('Preparing the plan…');
        const r = await shrink(f, 4096, 0.88);
        await applySheets([{ ...r, name: base }]);
      }
    } catch (err) { $('mapPanel').dataset.mode = ''; S.fileMode = 'add'; dropPickPdf(); renderSurvey(); toast('Could not load that plan: ' + (err.message || err), 4500); }
  });
}

export { releaseSheetBlobs, start };
