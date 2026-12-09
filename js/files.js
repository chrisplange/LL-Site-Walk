/* Handing files over: the report/file ready sheet, survey files (.sitewalk) export, export all and import. */
import { APP_VERSION, BRAND } from './config.js';
import { $, appear, esc, fmtDate, hideToast, storageMsg, toast, uid, vanish } from './util.js';
import { dropURL, idb } from './db.js';
import { S, whileBusy } from './state.js';
import { renderList } from './list.js';
import { flushSaves } from './stops.js';
import { buildReport } from './report.js';
import { blobIdsOf, scheduleSync } from './sync.js';
import { applyUpdate } from './shell.js';

let readyFile = null;
const readyList = () => (Array.isArray(readyFile) ? readyFile : readyFile ? [readyFile] : []);

/* Export all: one .sitewalk file per survey, handed over in batches (about 100 MB or 10 surveys at a time)
   so a phone never has to hold every survey in memory at once. */
const EXALL = { ids: [], i: 0, batch: 0 };
const fmtSize = n => n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
async function exportAllBatch() {
  const files = []; let size = 0; const from = EXALL.i;
  $('readyNext').hidden = true; $('readyShare').hidden = true; $('readySave').hidden = true;
  $('readyTitle').textContent = 'Packing surveys…'; appear($('ready'));
  while (EXALL.i < EXALL.ids.length && files.length < 10 && size < 100 * 1048576) {
    $('readyInfo').textContent = `Packing survey ${EXALL.i + 1} of ${EXALL.ids.length}…`;
    const f = await whileBusy(() => exportSurvey(EXALL.ids[EXALL.i])); EXALL.i++;
    if (f) { files.push(f); size += f.size; }
  }
  EXALL.batch++;
  readyFile = files;
  const more = EXALL.i < EXALL.ids.length, total = EXALL.ids.length;
  $('readyTitle').textContent = more || EXALL.batch > 1 ? `Survey files ready (batch ${EXALL.batch})` : 'Survey files ready';
  $('readyInfo').textContent = `Surveys ${from + 1}–${EXALL.i} of ${total} · ${fmtSize(size)}. Tap Share… and choose Save to Files (or AirDrop). ` +
    (more ? 'Then tap Next batch for the rest.' : 'On the other device or app, tap Import and pick all of them at once.');
  $('readySave').hidden = false;
  $('readyShare').hidden = !(navigator.canShare && navigator.canShare({ files }));
  $('readyNext').hidden = !more;
}

/* ---------------- survey files (.sitewalk): move a survey between devices ----------------
   Layout: "SWALK1" · 4-byte little-endian header length · JSON header · raw image bytes back to back.
   Raw bytes (no base64) keep big surveys from running a phone out of memory. */
const SW_MAGIC = 'SWALK1';
const SYNC_FIELDS = ['owner', 'rev', 'seq', 'syncedSeq', 'remote', 'readonly', 'expiresAt'];
const stripSync = s => { const c = { ...s }; for (const k of SYNC_FIELDS) delete c[k]; return c; };
async function exportSurvey(id = S.cur?.id) {
  flushSaves();
  const s0 = S.cur && S.cur.id === id ? S.cur : await idb.get('surveys', id); if (!s0) return;
  const s = stripSync(s0);
  const stops = (await idb.byIndex('stops', 'surveyId', s.id)).sort((a, b) => a.n - b.n);
  const ids = [...new Set([s.mapId, ...(s.sheets || []).flatMap(sh => [sh.mapId, sh.pdfId]), ...stops.flatMap(p => p.photos || [])].filter(Boolean))];
  const index = [], parts = [];
  for (const id of ids) {
    const r = await idb.get('blobs', id); if (!r) continue;
    index.push({ id, type: r.type, size: r.buf.byteLength }); parts.push(r.buf);
  }
  const header = new TextEncoder().encode(JSON.stringify({ app: 'sitewalk', format: 1, appVersion: APP_VERSION, exportedAt: new Date().toISOString(), survey: s, stops, blobs: index }));
  const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, header.length, true);
  const blob = new Blob([new TextEncoder().encode(SW_MAGIC), len, header, ...parts], { type: 'application/octet-stream' });
  const date = new Date().toISOString().slice(0, 10);
  const base = (s.name || 'survey').replace(/[^\p{L}\p{N}\- ]+/gu, '').trim().replace(/\s+/g, '-') || 'survey';
  return new File([blob], `${base}-${date}.sitewalk`, { type: 'application/octet-stream' });
}

function parseSurveyFile(buf) {
  const bad = new Error(`That is not ${/^[AEIOU]/i.test(BRAND.name) ? 'an' : 'a'} ${BRAND.name} survey file.`);
  if (buf.byteLength < 10 || new TextDecoder().decode(new Uint8Array(buf, 0, 6)) !== SW_MAGIC) throw bad;
  const hl = new DataView(buf, 6, 4).getUint32(0, true);
  if (10 + hl > buf.byteLength) throw bad;
  let h; try { h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 10, hl))); } catch (_) { throw bad; }
  if (h.app !== 'sitewalk' || !h.survey?.id || !Array.isArray(h.stops) || !Array.isArray(h.blobs)) throw bad;
  if (h.format > 1) throw new Error(`This file came from a newer version of ${BRAND.name}. Update the app on this device (open it with a signal), then import again.`);
  return { h, start: 10 + hl };
}
/* mode: 'new' (not on this device yet), 'replace' (overwrite the copy here), 'copy' (keep both) */
async function importSurvey({ h, start }, buf, mode, copySuffix = ' (copy)') {
  const written = [], map = {};
  let off = start;
  try {
    for (const b of h.blobs) {
      if (off + b.size > buf.byteLength) throw new Error('The survey file is incomplete. Export it again.');
      const id = uid();
      await idb.put('blobs', { id, type: b.type || 'image/jpeg', buf: buf.slice(off, off + b.size) });
      written.push(id); map[b.id] = id; off += b.size;
    }
  } catch (e) { for (const id of written) { try { await idb.del('blobs', id); } catch (_) {} } throw e; }
  return saveImported(h, map, written, mode, copySuffix);
}
/* Copy a survey on this device as a new one, one file at a time (export + import would hold every file in memory at once). */
async function copySurvey(id, copySuffix) {
  const s0 = S.cur && S.cur.id === id ? S.cur : await idb.get('surveys', id); if (!s0) throw new Error('The survey is no longer on this device.');
  const stops = (await idb.byIndex('stops', 'surveyId', id)).sort((a, b) => a.n - b.n);
  const written = [], map = {};
  try {
    for (const b of blobIdsOf(s0, stops)) {
      const r = await idb.get('blobs', b); if (!r) continue;
      const nid = uid(); await idb.put('blobs', { id: nid, type: r.type || 'image/jpeg', buf: r.buf });
      written.push(nid); map[b] = nid;
    }
  } catch (e) { for (const x of written) { try { await idb.del('blobs', x); } catch (_) {} } throw e; }
  return saveImported({ survey: stripSync(s0), stops }, map, written, 'copy', copySuffix);
}
/* Second half of an import: the files are in (map: file id in the source → id here); write the stops and survey. */
async function saveImported(h, map, written, mode, copySuffix) {
  const m = id => map[id] || null;
  const rekey = o => { const r = {}; for (const [k, v] of Object.entries(o || {})) if (map[k]) r[map[k]] = v; return r; };
  const s = stripSync(JSON.parse(JSON.stringify(h.survey)));
  if (mode === 'copy') { s.id = uid(); s.name = (s.name || 'Untitled survey') + copySuffix; }
  s.sheets = (s.sheets || []).map(sh => { const r = { ...sh, mapId: m(sh.mapId) }; if (sh.pdfId && m(sh.pdfId)) r.pdfId = m(sh.pdfId); else { delete r.pdfId; delete r.pdfPage; } return r; }).filter(sh => sh.mapId);
  if (!s.sheets.some(sh => sh.id === s.sheetId)) s.sheetId = s.sheets[0]?.id || null;
  s.mapId = m(s.mapId); s.updatedAt = new Date().toISOString();
  const stops = h.stops.map(p0 => {
    const p = JSON.parse(JSON.stringify(p0));
    if (mode === 'copy') p.id = uid();
    p.surveyId = s.id;
    const ph = (p.photos || []), marks = p.marks, labels = p.labels, caps = p.captions;
    p.photos = ph.map(m).filter(Boolean);
    if (marks) { p.marks = rekey(marks); if (!Object.keys(p.marks).length) delete p.marks; }
    /* Labels (2.16.0 on). Versions before that don't know p.labels: importing such a file there keeps the arrows but not the labels */
    if (labels) { p.labels = rekey(labels); if (!Object.keys(p.labels).length) delete p.labels; }
    if (caps) { p.captions = rekey(caps); if (!Object.keys(p.captions).length) delete p.captions; }
    return p;
  });
  // Gather what the replaced copy used, so it can be cleared once the new one is in
  let oldStops = [], oldBlobs = [];
  if (mode === 'replace') {
    const old = await idb.get('surveys', s.id);
    oldStops = await idb.byIndex('stops', 'surveyId', s.id);
    oldBlobs = [...new Set([old?.mapId, ...((old?.sheets) || []).flatMap(sh => [sh.mapId, sh.pdfId]), ...oldStops.flatMap(p => p.photos || [])].filter(Boolean))];
  }
  try {
    for (const p of stops) await idb.put('stops', p);
    await idb.put('surveys', s);
  } catch (e) {
    if (mode !== 'replace') for (const p of stops) { try { await idb.del('stops', p.id); } catch (_) {} }
    for (const id of written) { try { await idb.del('blobs', id); } catch (_) {} }
    throw e;
  }
  const keep = new Set(stops.map(p => p.id));
  for (const p of oldStops) if (!keep.has(p.id)) { try { await idb.del('stops', p.id); } catch (_) {} }
  for (const id of oldBlobs) { try { await idb.del('blobs', id); } catch (_) {} dropURL(id); }
  return s;
}
let impPending = null;
async function runImport(mode) {
  const job = impPending; impPending = null; vanish($('impAsk'));
  if (!job) return;
  S.importing = true; toast('Importing the survey…', 60000);
  try {
    const s = await importSurvey(job.parsed, job.buf, mode);
    toast(`Imported “${s.name || 'Untitled survey'}”: ${job.parsed.h.stops.length} pins, ${job.parsed.h.stops.reduce((a, p) => a + (p.photos?.length || 0), 0)} photos.`, 4000);
    await renderList();
  } catch (e) { toast(storageMsg(e).replace('Could not save', 'Could not import'), 6000); }
  finally { S.importing = false; setTimeout(applyUpdate, 300); }
}
/* Several files picked at once: add each survey that isn't on this device yet; skip ones already here. */
async function importMany(list) {
  S.importing = true; let added = 0, skipped = 0; const bad = [];
  try {
    for (let k = 0; k < list.length; k++) {
      toast(`Importing ${k + 1} of ${list.length}…`, 60000);
      try {
        const buf = await list[k].arrayBuffer(), parsed = parseSurveyFile(buf);
        if (await idb.has('surveys', parsed.h.survey.id)) { skipped++; continue; }
        await importSurvey(parsed, buf, 'new'); added++;
      } catch (err) {
        if (err && (err.name === 'QuotaExceededError' || /quota/i.test(err.message || ''))) { bad.push(list[k].name + ' (out of space)'); break; }
        bad.push(list[k].name);
      }
    }
    await renderList();
    toast(`Imported ${added} survey${added === 1 ? '' : 's'}.` + (skipped ? ` ${skipped} already on this device ${skipped === 1 ? 'was' : 'were'} skipped.` : '') + (bad.length ? ` Not imported: ${bad.join(', ')}.` : ''), 7000);
    if (added) scheduleSync(500);
  } finally { S.importing = false; setTimeout(applyUpdate, 300); }
}

/* Start-up wiring (event handlers and the like): main.js calls this once every module has loaded. */
function start() {
  $('reportBtn').onclick = async () => {
    const btn = $('reportBtn');
    if (btn.getAttribute('aria-busy') === 'true') return;
    if (!S.stops.length) { toast('Add a pin first. The report lists every pin.'); return; }
    flushSaves();
    btn.setAttribute('aria-busy', 'true'); btn.setAttribute('aria-label', 'Building the report');
    toast('Building the report…', Infinity);
    try {
      const blob = await whileBusy(() => buildReport(t => toast(t, Infinity)));   // progress in the toast: the button only has room for a spinner
      hideToast();
      const date = new Date().toISOString().slice(0, 10);
      const base = (S.cur.name || 'survey').replace(/[^\p{L}\p{N}\- ]+/gu, '').trim().replace(/\s+/g, '-') || 'survey';
      readyFile = new File([blob], `${base}-survey-${date}.pdf`, { type: 'application/pdf' });
      EXALL.ids = []; $('readyNext').hidden = true; $('readySave').hidden = false;
      $('readyTitle').textContent = 'Report ready';
      const mb = blob.size / 1048576;
      $('readyInfo').textContent = `${readyFile.name} · ${mb < 1 ? Math.round(blob.size / 1024) + ' KB' : mb.toFixed(1) + ' MB'}. Share it, or save it now and send it later.`;
      $('readyShare').hidden = !(navigator.canShare && navigator.canShare({ files: [readyFile] }));
      appear($('ready'));
    } catch (e) { toast('Could not build the report: ' + (e.message || e), 5000); }
    finally { btn.removeAttribute('aria-busy'); btn.setAttribute('aria-label', 'Share report'); }
  };
  $('readyShare').onclick = async () => {
    const files = readyList(); if (!files.length) return;
    try {
      await navigator.share({ files, title: files.length > 1 ? BRAND.name + ' surveys' : (S.cur?.name || 'Site survey') });
      if (EXALL.ids.length > EXALL.i) { $('readyShare').hidden = true; $('readyInfo').textContent = 'Saved. Tap Next batch for the rest.'; }
      else { vanish($('ready')); if (EXALL.ids.length) { toast('All surveys exported.', 3000); EXALL.ids = []; } }
    } catch (e) { if (e.name !== 'AbortError') toast('Sharing did not work here. Use Save / open instead.'); }
  };
  $('readySave').onclick = () => {
    readyList().forEach((f, k) => setTimeout(() => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(f); a.download = f.name; a.rel = 'noopener';
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
    }, k * 700));
  };
  $('readyClose').onclick = () => { vanish($('ready')); readyFile = null; EXALL.ids = []; $('readyNext').hidden = true; setTimeout(applyUpdate, 300); };
  $('exportAllBtn').onclick = async () => {
    await flushSaves();
    EXALL.ids = S.surveys.filter(s => !s.readonly).map(s => s.id); EXALL.i = 0; EXALL.batch = 0;
    if (!EXALL.ids.length) return;
    try { await exportAllBatch(); } catch (e) { vanish($('ready')); toast('Could not export: ' + (e.message || e), 5000); }
  };
  $('readyNext').onclick = async () => { try { await exportAllBatch(); } catch (e) { toast('Could not export: ' + (e.message || e), 5000); } };
  $('exportBtn').onclick = async () => {
    const btn = $('exportBtn'); btn.disabled = true; btn.textContent = 'Packing the survey…';
    try {
      readyFile = await whileBusy(() => exportSurvey()); if (!readyFile) return;
      EXALL.ids = []; $('readyNext').hidden = true; $('readySave').hidden = false;
      const mb = readyFile.size / 1048576;
      $('readyTitle').textContent = 'Survey file ready';
      $('readyInfo').textContent = `${readyFile.name} · ${mb < 1 ? Math.round(readyFile.size / 1024) + ' KB' : mb.toFixed(1) + ' MB'}. Send it to the other device, then tap Import there.`;
      $('readyShare').hidden = !(navigator.canShare && navigator.canShare({ files: [readyFile] }));
      appear($('ready'));
    } catch (e) { toast(storageMsg(e).replace('Could not save', 'Could not export'), 5000); }
    finally { btn.disabled = false; btn.textContent = 'Export survey file'; }
  };
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = async e => {
    const list = [...e.target.files]; e.target.value = ''; if (!list.length) return;
    if (list.length > 1) return importMany(list);
    const f = list[0];
    try {
      const buf = await f.arrayBuffer();
      const parsed = parseSurveyFile(buf);
      impPending = { buf, parsed };
      const here = await idb.get('surveys', parsed.h.survey.id);
      if (!here) return runImport('new');
      $('impAskInfo').innerHTML = `<b>${esc(here.name || 'Untitled survey')}</b> is already here (last changed ${esc(fmtDate(here.updatedAt))}). The file was exported ${esc(fmtDate(parsed.h.exportedAt))}.<br><br><b>Replace</b> swaps this device's copy for the file. <b>Keep both</b> adds the file as a separate survey.`;
      appear($('impAsk'));
    } catch (err) { impPending = null; toast(err.message || String(err), 5000); }
  };
  $('impReplace').onclick = () => runImport('replace');
  $('impCopy').onclick = () => runImport('copy');
  $('impCancel').onclick = () => { impPending = null; vanish($('impAsk')); setTimeout(applyUpdate, 300); };
}

export { copySurvey, exportSurvey, start, stripSync };
