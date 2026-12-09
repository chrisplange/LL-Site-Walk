/* Sync with the Cloudflare sync server, when the app is hosted with one. */
import { $, fmtDate, ls, toast } from './util.js';
import { dropURL, idb } from './db.js';
import { idleCheck, S } from './state.js';
import { renderList } from './list.js';
import { openSurvey } from './survey.js';
import { showList } from './sheets.js';
import { deleteLocal, renderSettings } from './settings.js';
import { flushSaves } from './stops.js';
import { copySurvey, stripSync } from './files.js';

/* ---------------- sync ----------------
   Works only when the app is hosted with its sync server (_worker.js, not in this repository; see README → Sync and sharing).
   Elsewhere (GitHub Pages) it stays off and the app is device-only, as before.
   Each survey keeps: owner, rev (the server version this copy is based on), seq (local edit counter) and
   syncedSeq (the seq last uploaded). A survey needs uploading while seq ≠ syncedSeq, or if it has never been
   uploaded. Uploads say which server version they were based on; if another device got there first, nothing is
   overwritten: this device's version is kept as a copy. */
const SYNC = { available: null, me: ls.get('sw.me', '') || null, keepDays: 30, running: null, again: false, last: 0, state: '', team: [], t: 0 };
const isDirty = s => !s.readonly && (!s.remote || (s.seq || 0) !== (s.syncedSeq || 0));
const blobIdsOf = (sv, stops) => [...new Set([sv.mapId, ...(sv.sheets || []).flatMap(sh => [sh.mapId, sh.pdfId]), ...stops.flatMap(p => p.photos || [])].filter(Boolean))];
const pendingDeletes = () => { try { return JSON.parse(ls.get('sw.pendingDel', '[]')) || []; } catch (_) { return []; } };
function addPendingDelete(id) { const a = pendingDeletes(); if (!a.includes(id)) a.push(id); ls.set('sw.pendingDel', JSON.stringify(a)); }
function dropPendingDelete(id) { ls.set('sw.pendingDel', JSON.stringify(pendingDeletes().filter(x => x !== id))); }
async function api(path, opt = {}) {
  const r = await fetch('api/' + path, { credentials: 'include', redirect: 'manual', cache: 'no-store', ...opt });
  if (r.type === 'opaqueredirect' || r.status === 401) { const e = new Error('Sign-in expired'); e.code = 'signin'; throw e; }
  return r;
}
async function apiJSON(path, opt) {
  const r = await api(path, opt);
  if (!r.ok) { const e = new Error(`Server said ${r.status}`); e.status = r.status; try { e.body = await r.json(); } catch (_) {} throw e; }
  return r.json();
}
/* Update stored survey fields without counting it as an edit (keeps the open copy in step). */
async function patchSurvey(id, f) {
  const open = S.cur && S.cur.id === id;
  const r = open ? { ...S.cur } : await idb.get('surveys', id); if (!r) return;
  Object.assign(r, f); await idb.put('surveys', r);
  if (open) Object.assign(S.cur, f);
}
function scheduleSync(ms = 3000) {
  if (SYNC.available === false) return;
  clearTimeout(SYNC.t); SYNC.t = setTimeout(() => syncNow(), ms);
}
function signinNeeded() { SYNC.state = 'signin'; $('signinBanner').hidden = false; renderSyncLine(); }
function syncNow() {
  if (SYNC.running) { SYNC.again = true; return SYNC.running; }
  SYNC.running = (async () => {
    do { SYNC.again = false; await syncPass(); } while (SYNC.again && navigator.onLine);
  })().finally(() => { SYNC.running = null; renderSyncLine(); idleCheck(); });
  renderSyncLine();
  return SYNC.running;
}
async function syncPass() {
  if (!navigator.onLine) { SYNC.state = 'offline'; return; }
  try {
    const r = await api('me');
    const isJSON = (r.headers.get('content-type') || '').includes('json');
    // no sync server here (static host); once signed in before, a 404 or an HTML error page (e.g. a 502) is just a passing problem
    if (!SYNC.me && (r.status === 404 || (r.ok && !isJSON))) { SYNC.available = false; SYNC.state = ''; return; }
    if (!isJSON) { SYNC.state = 'error'; SYNC.error = `Server problem (${r.status}). Retrying soon.`; scheduleSync(60000); return; }
    if (!r.ok) {
      let j = {}; try { j = await r.json(); } catch (_) {}
      SYNC.available = true; SYNC.state = 'error';
      SYNC.error = j.error === 'not-configured' ? 'Sync isn’t set up on the server yet (database or storage not connected).'
        : j.error === 'signin-check-failed' ? 'The server couldn’t check your sign-in. Retrying soon.' : `Server problem (${r.status}). Retrying soon.`;
      scheduleSync(60000); return;
    }
    const me = await r.json();
    if (SYNC.me && SYNC.me !== me.email) SYNC.team = []; // someone else signed in on this device
    SYNC.me = me.email; SYNC.keepDays = me.keepDays || 30; SYNC.available = true; ls.set('sw.me', SYNC.me);
    $('signinBanner').hidden = true;
    SYNC.state = 'syncing'; renderSyncLine();
    let problems = 0;
    // 1. deletions made on this device
    for (const id of pendingDeletes()) {
      try { await apiJSON('surveys/' + id, { method: 'DELETE' }); dropPendingDelete(id); }
      catch (e) { if (e.code === 'signin') throw e; if (e.status === 403 || e.status === 404) dropPendingDelete(id); else problems++; }
    }
    // 2. upload changed surveys
    for (const sv of await idb.all('surveys')) {
      if (!isDirty(sv) || (sv.owner && sv.owner !== SYNC.me)) continue;
      try { await pushSurvey(sv.id); } catch (e) { if (e.code === 'signin') throw e; problems++; }
    }
    // 3. bring this device up to date
    const { surveys: remote } = await apiJSON('surveys');
    const local = new Map((await idb.all('surveys')).map(x => [x.id, x]));
    const gone = new Set(pendingDeletes());
    for (const m of remote) {
      if (gone.has(m.id)) continue;
      try {
        const l = await idb.get('surveys', m.id), open = S.cur && S.cur.id === m.id; // fresh: earlier pulls take time and the user may have edited it meanwhile
        if (m.owner === SYNC.me) {
          if (m.deleted) { if (l && !isDirty(l) && !open) await deleteLocal(m.id); continue; }
          if ((!l || (m.rev > (l.rev || 0) && !isDirty(l))) && !open) await pullSurvey(m, false, l || null);
          else if (l && l.remote && (l.expiresAt !== m.expiresAt || !!l.public !== m.public)) await patchSurvey(m.id, { expiresAt: m.expiresAt, public: m.public });
        } else if (l && l.readonly && m.rev > (l.rev || 0) && !open) await pullSurvey(m, true, l);
      } catch (e) { if (e.code === 'signin') throw e; problems++; }
    }
    // downloaded team surveys that are no longer shared
    const visible = new Set(remote.filter(m => !m.deleted).map(m => m.id));
    for (const l of local.values()) if (l.readonly && !visible.has(l.id) && !(S.cur && S.cur.id === l.id)) await deleteLocal(l.id);
    SYNC.team = remote.filter(m => !m.deleted && m.public && m.owner !== SYNC.me);
    ls.set('sw.team', JSON.stringify(SYNC.team));
    SYNC.last = Date.now(); SYNC.state = problems ? 'error' : 'ok'; SYNC.error = problems ? 'Some surveys didn’t sync. Retrying soon.' : '';
    if (problems) scheduleSync(60000);
  } catch (e) {
    if (e.code === 'signin') signinNeeded();
    else { SYNC.state = navigator.onLine ? 'error' : 'offline'; SYNC.error = 'Couldn’t reach the server. Retrying soon.'; scheduleSync(60000); }
  }
  try { if (!$('listView').hidden) await renderList(); else if (S.cur) renderSettings(); } catch (e) { console.error(e); }
}
async function pushSurvey(id) {
  const open = S.cur && S.cur.id === id;
  const sv = open ? { ...S.cur } : await idb.get('surveys', id);
  const stops = (await idb.byIndex('stops', 'surveyId', id)).sort((a, b) => a.n - b.n);
  const seq = sv.seq || 0;
  const body = JSON.stringify({ baseRev: sv.rev || 0, doc: { survey: stripSync(sv), stops } });
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await api('surveys/' + id, { method: 'PUT', headers: { 'content-type': 'application/json' }, body });
    if (r.ok) {
      const j = await r.json();
      await patchSurvey(id, { owner: SYNC.me, rev: j.rev, syncedSeq: seq, remote: true, expiresAt: j.expiresAt });
      return;
    }
    if (r.status === 412) { // upload the files the server doesn't have yet
      const { missing } = await r.json();
      for (const b of missing) {
        const rec = await idb.get('blobs', b);
        if (!rec) throw new Error('a file is missing on this device');
        const u = await api(`files/${id}/${b}`, { method: 'PUT', headers: { 'content-type': rec.type || 'application/octet-stream' }, body: rec.buf });
        if (!u.ok) throw new Error(`file upload failed (${u.status})`);
      }
      continue;
    }
    if (r.status === 409) { await keepConflictCopy(id, await r.json().catch(() => ({}))); return; }
    throw new Error(`upload failed (${r.status})`);
  }
  throw new Error('upload did not complete');
}
/* Another device changed (or deleted) this survey since this device last synced: keep this device's version as a copy. */
async function keepConflictCopy(id, info) {
  const wasOpen = S.cur && S.cur.id === id;
  if (wasOpen) { await flushSaves(); await showList(); } // close it first so nothing changes while it's copied
  const orig = await idb.get('surveys', id);
  const copy = await copySurvey(id, ' (copy from this device)');
  SYNC.again = true;
  const now = await idb.get('surveys', id);
  if (now && now.seq !== orig?.seq) { if (wasOpen) openSurvey(copy.id); return; } // edited during the copy: keep it, decide next pass
  if (info.deleted) await deleteLocal(id);
  else await patchSurvey(id, { syncedSeq: orig?.seq || 0, remote: true, owner: SYNC.me }); // the server's version comes down next
  toast(`“${orig?.name || 'Survey'}” was ${info.deleted ? 'deleted' : 'also changed'} on another device. This device’s version was saved as “${copy.name}”.`, 7000);
  if (wasOpen) openSurvey(copy.id);
}
/* base: the local copy the decision to pull was made on (undefined: read it now). If the survey is opened or edited
   while downloading, nothing is written; the next pass sorts it out. */
async function pullSurvey(m, readonly, base) {
  if (base === undefined) base = (await idb.get('surveys', m.id)) || null;
  const { meta, doc } = await apiJSON('surveys/' + m.id);
  const ids = blobIdsOf(doc.survey, doc.stops);
  for (const b of ids) {
    if (await idb.has('blobs', b)) continue;
    const r = await api(`files/${m.id}/${b}`);
    if (!r.ok) throw new Error(`a file could not be downloaded (${r.status})`);
    await idb.put('blobs', { id: b, type: r.headers.get('content-type') || 'application/octet-stream', buf: await r.arrayBuffer() });
  }
  const local = await idb.get('surveys', m.id);
  const oldStops = await idb.byIndex('stops', 'surveyId', m.id);
  if ((S.cur && S.cur.id === m.id) || !local !== !base || (local && (local.seq || 0) !== (base.seq || 0))) { SYNC.again = true; return; }
  const oldIds = local ? blobIdsOf(local, oldStops) : [];
  for (const p of doc.stops) await idb.put('stops', { ...p, surveyId: m.id });
  const keepStops = new Set(doc.stops.map(p => p.id));
  for (const p of oldStops) if (!keepStops.has(p.id)) await idb.del('stops', p.id);
  const seq = local?.seq || 0;
  const sv = { ...doc.survey, id: m.id, owner: meta.owner, rev: meta.rev, remote: true, readonly: !!readonly, public: meta.public, expiresAt: meta.expiresAt, seq, syncedSeq: seq,
    updatedAt: new Date(meta.updatedAt).toISOString() };
  if (local && local.sheetId && (sv.sheets || []).some(sh => sh.id === local.sheetId)) sv.sheetId = local.sheetId;
  const sh = (sv.sheets || []).find(x => x.id === sv.sheetId) || (sv.sheets || [])[0];
  if (sh) { sv.sheetId = sh.id; sv.mapId = sh.mapId; sv.mapW = sh.w; sv.mapH = sh.h; }
  await idb.put('surveys', sv);
  const keep = new Set(ids);
  for (const b of oldIds) if (!keep.has(b)) { try { await idb.del('blobs', b); } catch (_) {} dropURL(b); }
}
async function keepSurvey(id, btn) {
  if (!navigator.onLine) return toast('Connect to the internet to keep it.', 3000);
  if (btn) btn.disabled = true;
  try {
    const j = await apiJSON(`surveys/${id}/keep`, { method: 'POST' });
    await patchSurvey(id, { expiresAt: j.expiresAt });
    toast(`Kept until ${fmtDate(new Date(j.expiresAt).toISOString(), false)}.`);
  } catch (e) {
    if (e.code === 'signin') signinNeeded();
    else if (e.status === 404) { toast('It hasn’t synced yet. It will be kept automatically when it does.', 4000); scheduleSync(200); }
    else toast('Could not keep it: ' + (e.message || e), 4000);
  }
  if (btn) btn.disabled = false;
  if (!$('listView').hidden) renderList(); else if (S.cur) renderSettings();
}
function renderSyncLine() {
  const line = $('syncLine'); if (!line) return;
  if (!SYNC.available) { line.hidden = true; $('listSub').hidden = true; return; }   // no sync: nothing to say under the title
  line.hidden = false;
  $('listSub').textContent = 'Saved on this device and synced to your account.'; $('listSub').hidden = false;
  const waiting = (S.surveys || []).filter(isDirty).length + pendingDeletes().length;
  const who = SYNC.me ? ` · ${SYNC.me}` : '';
  let t;
  if (SYNC.running && SYNC.state !== 'signin') t = 'Syncing…';
  else if (SYNC.state === 'signin') t = 'Sign in to sync.';
  else if (!navigator.onLine || SYNC.state === 'offline') t = waiting ? `Offline · ${waiting} change${waiting === 1 ? '' : 's'} waiting` : 'Offline · all changes saved here';
  else if (SYNC.state === 'error') t = SYNC.error || 'Couldn’t sync.';
  else if (waiting) t = `${waiting} change${waiting === 1 ? '' : 's'} waiting to sync`;
  else if (SYNC.last) t = `Synced ${new Date(SYNC.last).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  else t = 'Ready to sync';
  $('syncText').textContent = t + who;
  line.classList.toggle('err', SYNC.state === 'error' || SYNC.state === 'signin');
  $('syncNowBtn').hidden = !!SYNC.running || !navigator.onLine;
}

/* Start-up wiring (event handlers and the like): main.js calls this once every module has loaded. */
function start() {
  try { SYNC.team = JSON.parse(ls.get('sw.team', '[]')) || []; } catch (_) {}
  if (SYNC.me) SYNC.available = true; // known from an earlier session, so the status shows even offline
  $('syncNowBtn').onclick = () => syncNow();
  window.addEventListener('online', () => scheduleSync(500));
  window.addEventListener('offline', renderSyncLine);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleSync(800); });
}

export { addPendingDelete, blobIdsOf, isDirty, keepSurvey, pullSurvey, renderSyncLine, scheduleSync, signinNeeded, start, SYNC };
