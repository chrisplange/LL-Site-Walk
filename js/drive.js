/* Observer: Google Drive backup, and the Google Drive dialog under the gear menu. */
import { BRAND, DRIVE_CLIENT_ID, DRIVE_WORKER } from './config.js';
import { $, appear, ls, toast, vanish } from './util.js';
import { idb } from './db.js';
import { idleCheck, S, whileBusy } from './state.js';
import { buildReport } from './report.js';
import { exportSurvey } from './files.js';
import { renderTeam, teamCall, teamJoin } from './team.js';

/* ---------------- Google Drive backup ----------------
   While the app is open and signed in, each survey that changed is packed (the same .sitewalk file as Export) and
   saved to an "Observer Backups" folder in the user's Drive; one file per survey, updated in place. Uses the
   drive.file scope, so the app can only ever see the files and folder it made. Google gives a browser app a
   one-hour pass with no refresh, so when it runs out the app pauses and asks for a tap to sign in again. */
const DRIVE = { running: false, timer: 0, tok: '', exp: 0, lib: null, client: null, err: '', folderOk: false, pend: null };
const DRV_API = 'https://www.googleapis.com/drive/v3/files', DRV_UP = 'https://www.googleapis.com/upload/drive/v3/files';
const DRV_FOLDER = BRAND.name + ' Backups', DRV_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRV_WK = DRIVE_WORKER.replace(/\/+$/, ''), DRV_MODE = DRV_WK ? 'worker' : DRIVE_CLIENT_ID ? 'gis' : '';
const drv = {
  on: () => !!DRV_MODE && ls.get('drive.on', '') === '1',
  map() { try { return JSON.parse(ls.get('drive.files', '{}')) || {}; } catch (_) { return {}; } },
  setMap(m) { ls.set('drive.files', JSON.stringify(m)); }
};
const drvForget = () => { DRIVE.tok = ''; DRIVE.exp = 0; ls.set('drive.tok', 'null'); };
const drvTokLive = () => !!DRIVE.tok && DRIVE.exp - 60e3 > Date.now();
/* Worker mode: signed in as long as the device key works (passes are fetched silently). Browser-only: while the pass lasts. */
const drvTeam = () => DRV_MODE === 'worker' && !!ls.get('drive.team', '');   // a team member: backs up into the owner's Drive, no Google sign-in
const drvLive = () => DRV_MODE === 'worker' ? !!ls.get('drive.key', '') || drvTeam() : drvTokLive();
async function drvToken() {
  if (drvTokLive()) return;
  const key = ls.get('drive.key', '');
  if (DRV_MODE !== 'worker' || !key) { const e = new Error('Google sign-in expired'); e.auth = true; throw e; }
  const r = await wfetch('/token', { headers: { Authorization: 'Bearer ' + key } });
  if (r.status === 401) { ls.set('drive.key', ''); const e = new Error('Drive access was removed. Reconnect to continue.'); e.auth = true; throw e; }
  const o = await r.json().catch(() => ({}));
  if (!r.ok || !o.access_token) { const e = new Error(o.message || 'The backup server did not answer.'); e.net = true; throw e; }
  DRIVE.tok = o.access_token; DRIVE.exp = Date.now() + (+o.expires_in || 3600) * 1000;
  ls.set('drive.tok', JSON.stringify({ tok: DRIVE.tok, exp: DRIVE.exp }));
}
async function wfetch(path, opt = {}) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 20e3);
  try { return await fetch(DRV_WK + path, { method: 'POST', ...opt, signal: ac.signal }); }
  catch (_) { const e = new Error('Could not reach the backup server.'); e.net = true; throw e; }
  finally { clearTimeout(t); }
}
/* Worker sign-in. The app keeps a secret (the verifier) and opens Google with its hash. After Google, the browser
   that signed in lands on drive-done.html with a one-time code; the server hands the device key only to whoever
   sends both the verifier and that code, so a sign-in link someone else made is useless to them. Where that page
   shares storage with the app (most computers) it passes the code over by itself; in an iPhone home-screen app the
   user pastes the code in. The app asks the server every few seconds whether Google is done, and the pending
   sign-in is saved, so it carries on if the app is closed meanwhile. */
const b64u = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function shaHex(s) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join(''); }
function drvPrep() {                                  // ready ahead of the tap, so the window opens inside it (pop-up rules)
  const b = new Uint8Array(32); crypto.getRandomValues(b); const v = b64u(b);
  const p = { v, id: '' }; DRIVE.next = p; shaHex(v).then(id => (p.id = id)).catch(() => {});
}
function drvPair() {
  const p = DRIVE.next;
  if (!p || !p.id) { drvPrep(); return Promise.reject(new Error('Not ready yet. Tap Connect again.')); }
  const ret = new URL('drive-done.html', location.href).href;
  const w = window.open(`${DRV_WK}/auth/start?id=${p.id}&ret=${encodeURIComponent(ret)}`, '_blank');
  // A home-screen app can get no window handle back even though the sign-in page opened, so there it just waits.
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (!w && !standalone) return Promise.reject(new Error('Allow pop-ups for this site, then tap Connect again.'));   // the same id can be tried again
  drvPrep();
  const end = Date.now() + 15 * 60e3;
  ls.set('drive.pend', JSON.stringify({ v: p.v, id: p.id, end })); ls.set('drive.done', '');
  return drvPoll(p.v, p.id, end);
}
const DRV_ERR = { origin: 'The backup server is not set up for this site. Check ALLOWED_ORIGINS in Cloudflare.',
  scope: 'Drive permission was not ticked. Tap Connect and leave it ticked.', access_denied: 'Drive access was declined.', cancelled: 'Drive access was declined.',
  not_configured: 'The backup server is not set up yet.', code_tries: 'Too many wrong codes. Tap Connect to sign in again.' };
function drvPoll(v, id, end) {
  DRIVE.pairing = v; DRIVE.needCode = false; DRIVE.code = ''; DRIVE.codeErr = ''; renderDrive();
  const stop = () => { if (DRIVE.pairing === v) { DRIVE.pairing = null; DRIVE.needCode = false; DRIVE.code = ''; DRIVE.codeErr = ''; ls.set('drive.pend', ''); ls.set('drive.done', ''); } };
  return new Promise((ok, no) => {
    let timer = 0, busy = false;
    const later = () => { clearTimeout(timer); timer = setTimeout(tick, document.visibilityState === 'visible' ? 2000 : 4000); };
    const fail = msg => { stop(); renderDrive(); no(new Error(msg)); };
    const tick = async () => {
      if (busy) return; clearTimeout(timer);
      if (DRIVE.pairing !== v) return no(new Error('not ready'));             // superseded by a new sign-in, or disconnected
      if (Date.now() > end) return fail('Sign-in took too long. Tap Connect to try again.');
      let done = null; try { done = JSON.parse(ls.get('drive.done', '') || 'null'); } catch (_) {}
      if (done && done.id === id) {                                          // handed over by drive-done.html in this browser
        if (done.error) return fail(DRV_ERR[done.error] || 'Google could not finish the sign-in. Tap Connect to try again.');
        if (done.code && !DRIVE.code) DRIVE.code = done.code;
      }
      if (DRIVE.needCode && !DRIVE.code) return later();                     // waiting for the user to type the code
      busy = true;
      try {
        const sent = DRIVE.code;
        const r = await wfetch('/pair', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sent ? { verifier: v, code: sent } : { verifier: v }) });
        const o = await r.json().catch(() => ({}));
        if (DRIVE.pairing !== v) return no(new Error('not ready'));
        if (o.key) {
          stop(); ls.set('drive.key', o.key);
          if (o.access_token) { DRIVE.tok = o.access_token; DRIVE.exp = Date.now() + (+o.expires_in || 3600) * 1000; ls.set('drive.tok', JSON.stringify({ tok: DRIVE.tok, exp: DRIVE.exp })); }
          return ok();
        }
        if (o.ready) { if (!DRIVE.needCode) { DRIVE.needCode = true; renderDrive(); setTimeout(() => { if (!$('driveDlg').hidden && !$('driveCodeRow').hidden) $('driveCode').focus(); }, 50); } }
        else if (o.error === 'bad_code') { DRIVE.code = ''; ls.set('drive.done', ''); DRIVE.codeErr = `That code isn’t right. ${o.left} ${o.left === 1 ? 'try' : 'tries'} left.`; renderDrive(); }
        else if (o.error) return fail(DRV_ERR[o.error] || 'Google could not finish the sign-in. Tap Connect to try again.');
      } catch (_) { /* offline for a moment: keep asking */ }
      finally { busy = false; }
      later();
    };
    DRIVE.kick = () => { if (DRIVE.pairing === v) tick(); };
    timer = setTimeout(tick, 2000);
  });
}
const drvDrops = () => { try { const a = JSON.parse(ls.get('drive.drop', '[]')); return Array.isArray(a) ? a : []; } catch (_) { return []; } };
async function drvForgetKey() {                       // tell the server this device is done; retried until it hears it
  if (DRV_MODE !== 'worker') return;
  for (const key of drvDrops()) {                     // 'leave:<key>' is a team member leaving; the rest are this device's Drive keys
    const leave = key.startsWith('leave:');
    try { const r = await wfetch(leave ? '/team/leave' : '/forget', { headers: { Authorization: 'Bearer ' + (leave ? key.slice(6) : key) } }); if (r.ok || r.status === 401) ls.set('drive.drop', JSON.stringify(drvDrops().filter(k => k !== key))); } catch (_) { return; }
  }
}
function drvLib() {                                   // Google's sign-in script, fetched only when Drive backup is used
  if (DRIVE.lib) return DRIVE.lib;
  DRIVE.lib = new Promise((ok, no) => {
    if (window.google?.accounts?.oauth2) return ok();
    const sc = document.createElement('script'); sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true;
    sc.onload = () => ok(); sc.onerror = () => { DRIVE.lib = null; no(new Error('Could not reach Google. Check the connection.')); };
    document.head.appendChild(sc);
  }).then(() => {
    DRIVE.client = google.accounts.oauth2.initTokenClient({
      client_id: DRIVE_CLIENT_ID, scope: DRV_SCOPE,
      callback: r => {
        const p = DRIVE.pend; DRIVE.pend = null;
        if (r && r.access_token) {
          DRIVE.tok = r.access_token; DRIVE.exp = Date.now() + (+r.expires_in || 3600) * 1000;
          ls.set('drive.tok', JSON.stringify({ tok: DRIVE.tok, exp: DRIVE.exp })); DRIVE.folderOk = false; // maybe another account
          p && p.ok();
        } else p && p.no(new Error(r && r.error === 'access_denied' ? 'Drive access was declined.' : (r && r.error_description) || 'Google sign-in was cancelled.'));
      },
      error_callback: e => { const p = DRIVE.pend; DRIVE.pend = null; p && p.no(new Error(e && e.type === 'popup_closed' ? 'Google sign-in was closed.' : 'Google sign-in did not open. Allow pop-ups and try again.')); }
    });
  });
  return DRIVE.lib;
}
/* Must run straight from a tap: browsers only allow the Google window then. The script is loaded ahead of time. */
function drvSignIn(first) {
  if (!DRIVE.client) { toast('Connecting to Google… tap again in a moment.'); drvLib().catch(e => toast(e.message)); return Promise.reject(new Error('not ready')); }
  return new Promise((ok, no) => { DRIVE.pend = { ok, no }; DRIVE.client.requestAccessToken({ prompt: first ? 'consent' : '' }); });
}
async function gfetch(url, opt = {}, ms = 30e3) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);   // a stalled request on weak signal must not hang backups
  let r;
  try { r = await fetch(url, { ...opt, signal: ac.signal, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + DRIVE.tok } }); }
  catch (e) { const x = new Error(ac.signal.aborted ? 'The upload timed out. It will try again.' : 'Could not reach Google Drive.'); x.net = true; throw x; }
  finally { clearTimeout(t); }
  if (r.status === 401) {
    drvForget();
    if (DRV_MODE === 'worker' && !opt._again) { await drvToken(); return gfetch(url, { ...opt, _again: true }, ms); } // a fresh pass, once
    const e = new Error('Google sign-in expired'); e.auth = true; throw e;
  }
  if (!r.ok) { let m = ''; try { m = (await r.json()).error?.message || ''; } catch (_) {} const e = new Error(m || 'Google Drive said ' + r.status); e.status = r.status; throw e; }
  return r;
}
async function drvFolder() {
  let id = ls.get('drive.folder', '');
  if (id && DRIVE.folderOk) return id;
  if (id) {
    try { const f = await (await gfetch(`${DRV_API}/${id}?fields=id,trashed`)).json(); if (!f.trashed) { DRIVE.folderOk = true; return id; } }
    catch (e) { if (e.auth || e.status !== 404) throw e; }
  }
  const q = encodeURIComponent(`name='${DRV_FOLDER.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and 'root' in parents and trashed=false`);
  const found = (await (await gfetch(`${DRV_API}?q=${q}&fields=files(id)&pageSize=1`)).json()).files || [];
  id = found[0]?.id || (await (await gfetch(`${DRV_API}?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: DRV_FOLDER, mimeType: 'application/vnd.google-apps.folder' }) })).json()).id;
  if (id !== ls.get('drive.folder', '')) drv.setMap({});              // a different folder: every survey goes up again
  ls.set('drive.folder', id); DRIVE.folderOk = true;
  return id;
}
/* Resumable upload: create a file in the folder, or replace an existing file's contents (and name). */
async function drvPut(file, name, fileId, folder, key) {
  const meta = fileId ? { name } : { name, parents: [folder], appProperties: { key } };
  const init = await gfetch(`${fileId ? DRV_UP + '/' + fileId : DRV_UP}?uploadType=resumable&fields=id,trashed`, {
    method: fileId ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': file.type || 'application/octet-stream' },
    body: JSON.stringify(meta) });
  const loc = init.headers.get('Location'); if (!loc) throw new Error('Google Drive did not accept the upload.');
  const f = await (await gfetch(loc, { method: 'PUT', body: file }, 60e3 + file.size / 50)).json(); // allow ~50 KB/s
  if (f.trashed) { const e = new Error('in trash'); e.status = 404; throw e; }   // someone binned it: start a fresh file
  return f.id;
}
/* Survey files carry a key (survey id + kind), so a lost id map — another device, Disconnect and reconnect —
   finds the existing file instead of making a duplicate. */
async function drvFind(key, folder) {
  const q = encodeURIComponent(`appProperties has { key='key' and value='${key}' } and '${folder}' in parents and trashed=false`);
  return ((await (await gfetch(`${DRV_API}?q=${q}&fields=files(id)&pageSize=1`)).json()).files || [])[0]?.id || null;
}
async function drvPutOrNew(file, name, fileId, folder, key) {
  if (!fileId) fileId = await drvFind(key, folder);
  try { return await drvPut(file, name, fileId, folder, key); }
  catch (e) {
    if (e.status !== 404) throw e;
    if (!fileId) { DRIVE.folderOk = false; folder = await drvFolder(); }          // the folder itself is gone
    return drvPut(file, name, null, folder, key);                                   // deleted or binned in Drive: a new file
  }
}
/* Team member: the helper opens an upload slot in this person's folder in the team owner's Drive; the file goes straight there. */
async function teamPut(file, name, key) {
  const mk = ls.get('drive.team', '');
  const ask = () => wfetch('/team/upload', { headers: { Authorization: 'Bearer ' + mk, 'Content-Type': 'application/json' }, body: JSON.stringify({ key, name, size: file.size }) });
  let r = await ask();
  if (r.status === 401) { await new Promise(ok => setTimeout(ok, 1500)); r = await ask(); }   // a second look before believing it
  const o = await r.json().catch(() => ({}));
  if (r.status === 401) {                             // removed by the owner: backup turns off here, with a word on why
    if (ls.get('drive.team', '') !== mk) { const e = new Error('left'); e.auth = true; throw e; }   // already left or rejoined meanwhile
    ls.set('drive.team', ''); ls.set('drive.teamName', ''); ls.set('drive.teamFolder', ''); ls.set('drive.on', ''); drv.setMap({});
    const e = new Error('You were removed from the team, so Drive backup is off. Ask the team owner for a new invite to join again.'); e.auth = true;
    toast(e.message, 6000); throw e;
  }
  if (!r.ok || !o.url) {
    const e = new Error(o.error === 'team_owner' ? 'Team backup is paused: the team owner needs to reconnect Google Drive.' : o.error === 'no_team' ? 'The team has been closed by its owner.'
      : o.error === 'too_big' ? 'This survey is too big for team backup (300 MB at most). Export it instead.' : o.error === 'too_many' ? 'Team backup has reached today’s limit of new files. It will carry on tomorrow.' : 'The backup server did not answer.');
    e.status = r.status >= 500 || o.error === 'team_owner' ? 503 : r.status; throw e;
  }
  if (o.folder && o.folder !== ls.get('drive.teamFolder', '')) {   // a new folder (the old one was binned): every survey goes up again
    if (ls.get('drive.teamFolder', '')) { drv.setMap({}); DRIVE.again = true; }
    ls.set('drive.teamFolder', o.folder);
  }
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 60e3 + file.size / 50);
  try {
    const u = await fetch(o.url, { method: 'PUT', body: file, signal: ac.signal });
    if (!u.ok) { const e = new Error('Google Drive said ' + u.status); e.status = u.status; throw e; }
  } catch (e) { if (e.status) throw e; const x = new Error(ac.signal.aborted ? 'The upload timed out. It will try again.' : 'Could not reach Google Drive.'); x.net = true; throw x; }
  finally { clearTimeout(t); }
}
const drvName = (s, ext) => `${(s.name || 'Untitled survey').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80)} (${s.id.slice(0, 6)}).${ext}`;
/* Waits for a pause in editing, but never more than 3 minutes after the first change, so a long walk is backed up as it goes. */
function driveSoon(ms = 45e3) {
  if (!drv.on()) return;
  if (DRIVE.running) { DRIVE.again = true; return; }
  const now = Date.now(); if (!DRIVE.first) DRIVE.first = now;
  clearTimeout(DRIVE.timer); DRIVE.timer = setTimeout(() => driveRun().catch(() => {}), Math.max(0, Math.min(ms, DRIVE.first + 180e3 - now)));
}
async function driveRun(manual) {
  if (!drv.on()) return;
  if (DRIVE.running) { DRIVE.again = true; return; }
  if (!navigator.onLine) { DRIVE.err = 'Waiting for a signal.'; renderDrive(); return; }
  if (!drvLive()) { renderDrive(); return; }          // paused until a tap signs in again
  if (navigator.locks) return navigator.locks.request('drive-backup', { ifAvailable: true }, lk => lk ? driveWork(manual) : null); // one tab at a time
  return driveWork(manual);
}
async function driveWork(manual) {
  clearTimeout(DRIVE.timer); DRIVE.first = 0; DRIVE.again = false;
  DRIVE.running = true; DRIVE.err = ''; renderDrive();
  let n = 0; const bad = [];
  try {
    const team = drvTeam();
    let folder = '';
    if (!team) {
      await drvToken();
      DRIVE.folderOk = false;                          // checked every run: it may have been binned, deleted or swapped
      folder = await drvFolder();
    }
    const put = (f, name, id, key) => team ? teamPut(f, name, key).then(() => null) : drvPutOrNew(f, name, id, folder, key);
    const all = (await idb.all('surveys')).filter(s => !s.readonly);
    for (const s0 of all) {
      const map = drv.map(), e = map[s0.id] || {};
      const pdfOn = ls.get('drive.pdf', '') === '1';
      const stale = e.at !== s0.updatedAt;
      const pdfStale = pdfOn && S.cur && S.cur.id === s0.id && S.stops.length && e.pdfAt !== s0.updatedAt;
      if (!stale && !pdfStale) continue;
      const at = s0.updatedAt;                         // edits made during the upload go up next time
      try {
        if (stale) {
          const f = await whileBusy(() => exportSurvey(s0.id));
          if (f) { e.fileId = await put(f, drvName(s0, 'sitewalk'), e.fileId, s0.id + ':file'); e.at = at; n++; }
        }
        /* The report is built from the open survey, so check again right before: the user may have moved on. */
        if (pdfStale && S.cur && S.cur.id === s0.id && S.stops.length) {
          const blob = await whileBusy(() => buildReport(() => {}));
          if (S.cur && S.cur.id === s0.id) {
            e.pdfId = await put(new File([blob], 'r.pdf', { type: 'application/pdf' }), drvName(s0, 'pdf').replace(/\.pdf$/, ' report.pdf'), e.pdfId, s0.id + ':pdf');
            e.pdfAt = at;
          }
        }
      } catch (err) {
        if (err.auth || err.net || err.status === 429 || err.status >= 500) throw err;   // stop the run; retry later
        bad.push(`${s0.name || 'Untitled survey'}: ${err.message || err}`);           // skip this one, carry on with the rest
      }
      const m2 = drv.map(); m2[s0.id] = { ...(m2[s0.id] || {}), ...e }; drv.setMap(m2); // merge: another tab may have written
      if (!team) folder = ls.get('drive.folder', folder);
    }
    if (bad.length) { DRIVE.err = `Not backed up: ${bad.join('; ')}`; driveSoon(10 * 60e3); }
    else ls.set('drive.last', new Date().toISOString());
    if (manual) toast(bad.length ? DRIVE.err : n ? `Backed up ${n} survey${n === 1 ? '' : 's'} to Drive` : 'Drive backup is up to date', bad.length ? 4500 : undefined);
  } catch (e) {
    DRIVE.err = e.auth ? '' : (e.message || String(e));
    if (manual && !e.auth) toast('Drive backup failed: ' + DRIVE.err, 4500);
    if (!e.auth) { DRIVE.again = false; DRIVE.first = 0; clearTimeout(DRIVE.timer); DRIVE.timer = setTimeout(() => driveRun().catch(() => {}), 5 * 60e3); }
  } finally {
    DRIVE.running = false; renderDrive(); idleCheck();
    if (DRIVE.again) { DRIVE.again = false; driveSoon(5000); }   // changes made while this run was busy
  }
}
function drvAgo(iso) {
  if (!iso) return '';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60e3);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function renderDrive() {
  const item = $('driveItem'); if (!item) return;
  item.hidden = !DRV_MODE; item.previousElementSibling.hidden = item.previousElementSibling.previousElementSibling.hidden = !DRV_MODE;
  const on = drv.on(), paused = on && !drvLive(), last = ls.get('drive.last', '');
  $('driveItemSub').textContent = !on ? 'Off' : paused ? 'Paused · sign in' : DRIVE.running ? 'Backing up…' : DRIVE.err ? 'Problem · tap for details' : last ? 'Backed up ' + drvAgo(last) : 'On';
  const wk = DRV_MODE === 'worker';
  $('driveBanner').hidden = !paused;
  $('driveBanner').querySelector('p').textContent = wk ? 'Drive backup stopped: its access was removed. Reconnect to continue.' : 'Drive backup is paused. Sign in to Google to continue.';
  $('driveBannerGo').textContent = DRIVE.pairing ? 'Finish sign-in' : wk ? 'Reconnect' : 'Sign in';
  $('driveCodeRow').hidden = !(DRIVE.pairing && DRIVE.needCode);
  $('driveCodeErr').textContent = DRIVE.codeErr || ''; $('driveCodeErr').hidden = !DRIVE.codeErr;
  $('driveGo').textContent = DRIVE.pairing ? 'Start sign-in again' : !on ? 'Connect Google Drive' : wk ? 'Reconnect Google Drive' : 'Sign in to Google';
  $('driveGo').classList.toggle('primary', !DRIVE.pairing);
  const tm = drvTeam(), tn = ls.get('drive.teamName', '');
  $('driveGo').hidden = (on && !paused && !DRIVE.pairing) || tm;
  $('driveInfo').textContent = tm ? `Saves every survey to your folder${tn ? ` (“${tn}”)` : ''} in the team’s Google Drive while the app is open. To restore one, ask the team owner for its file and import it.`
    : `Saves every survey to an “${DRV_FOLDER}” folder in your Google Drive while the app is open.${wk ? ' You sign in once.' : ''} To restore one, import its file.`;
  $('driveJoin').hidden = !wk || on || !!DRIVE.pairing || !$('driveJoinRow').hidden;
  $('driveTeam').hidden = !wk || !on || tm || paused;
  $('driveOff').textContent = tm ? 'Leave team' : 'Disconnect';
  $('driveNow').hidden = !on || paused; $('driveNow').disabled = DRIVE.running;
  $('driveOff').hidden = !on; $('drivePdfRow').hidden = !on; $('drivePdf').checked = ls.get('drive.pdf', '') === '1';
  const st = $('driveStat');
  st.hidden = !on && !DRIVE.pairing; st.classList.toggle('bad', !DRIVE.pairing && (!!DRIVE.err || paused));
  st.textContent = tm && !DRIVE.running && !DRIVE.err ? (last ? `Backing up to the team folder. Last backup ${drvAgo(last)}.` : 'Joined the team. The first backup starts shortly.') : DRIVE.pairing ? (DRIVE.needCode ? 'Signed in at Google. Paste the code the sign-in page showed you to finish.' : 'Waiting for Google… Finish signing in on the page that opened, then come back here. If that page didn’t open or you closed it, tap Start sign-in again.') : paused ? (wk ? 'Stopped: Drive access was removed. Reconnect to continue.' : 'Paused: Google sign-in has run out. Sign in to continue.') : DRIVE.running ? 'Backing up…' : DRIVE.err ? DRIVE.err : last ? `Last backup ${drvAgo(last)}.` : 'Connected. The first backup starts shortly.';
}
async function driveConnect() {
  const first = !drv.on();
  try { await (DRV_MODE === 'worker' ? drvPair() : drvSignIn(first)); }
  catch (e) { renderDrive(); if (e.message !== 'not ready') toast(e.message, 4000); return; }
  driveConnected(first);
}
function driveConnected(first) {
  if (first) { ls.set('drive.on', '1'); DRIVE.folderOk = false; }
  if (ls.get('drive.teamOwner', '') === '1') teamCall('claim').catch(e => { if (e.code === 'not_owner') ls.set('drive.teamOwner', ''); });   // the team follows the owner to this new sign-in
  renderDrive(); driveRun(true);
}

/* Start-up wiring (event handlers and the like): main.js calls this once every module has loaded. */
function start() {
  (function loadTok() { try { const t = JSON.parse(ls.get('drive.tok', 'null')); if (t && t.exp > Date.now()) { DRIVE.tok = t.tok; DRIVE.exp = t.exp; } } catch (_) {} })();
  (function attachDrive() {
    if (!DRV_MODE) { renderDrive(); return; }
    const closeDlg = () => { vanish($('driveDlg')); $('gearBtn').focus(); };   // a sign-in in progress keeps waiting
    const openDlg = () => {
      $('gearMenu').hidden = true; $('gearBtn').setAttribute('aria-expanded', 'false');
      if (navigator.onLine && DRV_MODE === 'gis') drvLib().catch(() => {});
      renderDrive(); appear($('driveDlg'));
      ([$('driveCode'), $('driveGo'), $('driveNow'), $('driveClose')].find(b => !b.hidden && !b.closest('[hidden]')) || $('driveClose')).focus();
    };
    $('driveItem').onclick = openDlg;
    $('driveCodeRow').onsubmit = e => {
      e.preventDefault();
      const c = $('driveCode').value.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
      if (c.length !== 10) { DRIVE.codeErr = 'The code has 10 letters and numbers, like 7K3QM-9XD2A. Paste it from the sign-in page.'; renderDrive(); return; }
      DRIVE.code = c; DRIVE.codeErr = ''; $('driveCode').value = ''; renderDrive(); DRIVE.kick && DRIVE.kick();
    };
    window.addEventListener('storage', e => { if (e.key === 'drive.done' && DRIVE.kick) DRIVE.kick(); });
    $('driveClose').onclick = closeDlg;
    $('driveJoin').onclick = () => { $('driveJoinRow').hidden = false; renderDrive(); $('driveJoinCode').focus(); };
    $('driveJoinRow').onsubmit = async e => {
      e.preventDefault();
      const btn = $('driveJoinRow').querySelector('button'), err = $('driveJoinErr'); btn.disabled = true; err.hidden = true;
      try {
        await teamJoin($('driveJoinCode').value);
        $('driveJoinCode').value = ''; $('driveJoinRow').hidden = true;
        renderDrive(); toast(`Joined the team${ls.get('drive.teamName', '') ? ' as ' + ls.get('drive.teamName', '') : ''}. Backing up now.`); driveRun(true);
      } catch (x) { err.textContent = x.message; err.hidden = false; }
      finally { btn.disabled = false; }
    };
    $('driveTeam').onclick = () => { vanish($('driveDlg')); appear($('teamDlg')); renderTeam(); $('teamClose').focus(); };
    $('teamClose').onclick = () => { vanish($('teamDlg')); renderDrive(); appear($('driveDlg')); };
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('teamDlg').hidden) $('teamClose').click(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('driveDlg').hidden) closeDlg(); });
    $('driveGo').onclick = driveConnect;
    $('driveBannerGo').onclick = () => DRIVE.pairing ? openDlg() : driveConnect();
    $('driveNow').onclick = () => driveRun(true);
    $('drivePdf').onchange = e => { ls.set('drive.pdf', e.target.checked ? '1' : ''); if (e.target.checked) driveSoon(1500); };
    $('driveOff').onclick = () => {
      ls.set('drive.on', ''); ls.set('drive.last', ''); clearTimeout(DRIVE.timer); DRIVE.err = ''; DRIVE.pairing = null; DRIVE.needCode = false; ls.set('drive.pend', ''); ls.set('drive.done', '');
      let revoked = false;
      const wasTeam = drvTeam(), owner = ls.get('drive.teamOwner', '') === '1';
      if (wasTeam) {
        const k = ls.get('drive.team', ''); ls.set('drive.team', ''); ls.set('drive.teamName', ''); ls.set('drive.teamFolder', ''); drv.setMap({});
        if (k) { ls.set('drive.drop', JSON.stringify([...drvDrops(), 'leave:' + k])); drvForgetKey(); }   // retried until the helper hears it
        drvForget(); renderDrive(); toast('You left the team. Backups already in the team folder stay there.', 5000); return;
      }
      if (DRV_MODE === 'worker') {                      // this device only: other devices signed in to the same Google account keep backing up
        const key = ls.get('drive.key', ''); ls.set('drive.key', '');
        if (key) { ls.set('drive.drop', JSON.stringify([...drvDrops(), key])); drvForgetKey(); }
        if (owner) { drvForget(); renderDrive(); toast('Drive backup is off on this device. Team backups pause until you connect Google Drive again here or on another device.', 6000); return; }
      } else {
        revoked = drvTokLive() && !!window.google?.accounts?.oauth2;
        if (revoked) try { google.accounts.oauth2.revoke(DRIVE.tok, () => {}); } catch (_) {}
      }
      drvForget(); renderDrive();
      toast(revoked ? 'Drive backup is off and access removed. Files already in Drive stay there.'
        : DRV_MODE === 'worker' ? 'Drive backup is off on this device. Files already in Drive stay there. To remove its access everywhere, see Third-party connections in your Google Account.'
        : 'Drive backup is off. To remove its access too, see Third-party connections in your Google Account.', 6000);
    };
    window.addEventListener('online', () => { drvForgetKey(); driveSoon(3000); });
    if (DRV_MODE === 'worker') {
      drvPrep(); drvForgetKey();
      try {                                             // a sign-in that was still going when the app closed
        const pd = JSON.parse(ls.get('drive.pend', '') || 'null');
        if (pd && pd.v && pd.id && pd.end > Date.now()) { const first = !drv.on(); drvPoll(pd.v, pd.id, pd.end).then(() => driveConnected(first), e => { renderDrive(); if (e.message !== 'not ready') toast(e.message, 4000); }); }
        else ls.set('drive.pend', '');
      } catch (_) { ls.set('drive.pend', ''); }
    }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { renderDrive(); driveSoon(3000); DRIVE.kick && DRIVE.kick(); } });
    if (DRV_MODE === 'gis' && drv.on() && navigator.onLine) drvLib().catch(() => {});   // ready for a one-tap sign-in when the hour runs out
    setInterval(renderDrive, 60e3);
    renderDrive(); driveSoon(4000);
  })();
}

export { driveSoon, drv, start, wfetch };
