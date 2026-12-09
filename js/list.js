/* Observer: Start screen: my surveys, team surveys, expiry warnings, new survey form. */
import { APP_VERSION } from './config.js';
import { $, appear, esc, fmtDate, ls, storageMsg, toast, uid, vanish } from './util.js';
import { idb } from './db.js';
import { S } from './state.js';
import { cardHeld, closeCardMenu, CM, openSurvey } from './survey.js';
import { isDirty, keepSurvey, pullSurvey, renderSyncLine, signinNeeded, SYNC } from './sync.js';

/* ---------------- survey list ---------------- */
const DAY = 86400e3;
const daysLeft = s => Math.ceil((s.expiresAt - Date.now()) / DAY);
const expSoon = s => !!(s.remote && !s.readonly && s.expiresAt && daysLeft(s) <= 7);
const expText = d => d <= 0 ? 'Deletes today' : d === 1 ? 'Deletes tomorrow' : `Deletes in ${d} days`;
async function renderList() {
  const all = await idb.all('surveys');
  const byDate = (a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '');
  S.surveys = all.filter(s => !s.readonly).sort(byDate);
  const cached = new Map(all.filter(s => s.readonly).map(s => [s.id, s]));
  const allStops = await idb.all('stops');
  const L = $('surveyList'), sync = !!SYNC.available;
  if (!S.surveys.length) {
    L.innerHTML = `<div class="emptycard"><h3>No surveys yet</h3><p>Tap <b>New survey</b>, load a plan and drop a pin at each spot. Everything saves on this device${sync ? ' and syncs when there’s a signal' : ''}. When you’re done, build the report and share it.</p></div>`;
  } else {
    L.innerHTML = S.surveys.map(s => {
      const st = allStops.filter(p => p.surveyId === s.id);
      const ph = st.reduce((a, p) => a + (p.photos?.length || 0), 0);
      const iss = st.filter(p => p.issue).length;
      const badges = [];
      if (sync && isDirty(s)) badges.push('<span class="badge wait">Waiting to sync</span>');
      if (s.public) badges.push('<span class="badge pub">Public</span>');
      if (expSoon(s)) badges.push(`<span class="badge exp">${expText(daysLeft(s))}</span>`);
      return `<button class="scard" data-id="${s.id}" data-stops="${st.length}">
        <span class="sname">${esc(s.name || 'Untitled survey')}</span>
        <span class="smeta">${esc(fmtDate(s.createdAt, false))}${s.surveyor ? ' · ' + esc(s.surveyor) : ''}</span>
        <span class="scount"><b>${st.length}</b> pin${st.length === 1 ? '' : 's'} · <b>${ph}</b> photo${ph === 1 ? '' : 's'}${iss ? ` · <b style="color:var(--issue)">${iss}</b> issue${iss === 1 ? '' : 's'}` : ''}${s.mapId ? '' : ' · no plan'}</span>
        ${badges.length ? `<span class="badges">${badges.join('')}</span>` : ''}</button>`;
    }).join('');
    L.querySelectorAll('.scard').forEach(b => (b.onclick = () => { if (cardHeld()) return; if (CM.card) return closeCardMenu(); openSurvey(b.dataset.id); }));
  }
  // Team surveys: public surveys of other people (from the last sync), plus any already downloaded
  const team = new Map((sync ? SYNC.team : []).map(m => [m.id, m]));
  for (const c of cached.values()) if (!team.has(c.id)) team.set(c.id, { id: c.id, owner: c.owner, name: c.name, updatedAt: Date.parse(c.updatedAt) || 0, cachedOnly: true });
  const T = $('teamList'), list = [...team.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  $('teamHead').hidden = !list.length; $('mineHead').hidden = !list.length;
  T.innerHTML = list.map(m => {
    const c = cached.get(m.id), st = c ? allStops.filter(p => p.surveyId === m.id) : null;
    const n = st ? st.length : m.stops, ph = st ? st.reduce((a, p) => a + (p.photos?.length || 0), 0) : m.photos;
    return `<button class="scard" data-id="${m.id}">
      <span class="sname">${esc(m.name || 'Untitled survey')}</span>
      <span class="smeta">Shared by ${esc(m.owner || 'a teammate')}${m.updatedAt ? ' · ' + esc(fmtDate(new Date(m.updatedAt).toISOString(), false)) : ''}</span>
      <span class="scount">${n != null ? `<b>${n}</b> pin${n === 1 ? '' : 's'} · <b>${ph || 0}</b> photo${ph === 1 ? '' : 's'}` : ''}</span>
      <span class="badges">${c ? '<span class="badge">On this device</span>' : '<span class="badge wait">Tap to download</span>'}</span></button>`;
  }).join('');
  T.querySelectorAll('.scard').forEach(b => (b.onclick = () => openTeam(b.dataset.id)));
  $('exportAllBtn').hidden = S.surveys.length < 2;
  renderExpiry(); renderSyncLine(); renderStorage();
}
function renderExpiry() {
  const soon = S.surveys.filter(expSoon).sort((a, b) => a.expiresAt - b.expiresAt), B = $('expiryBanner');
  B.hidden = !soon.length; if (!soon.length) return;
  B.innerHTML = `<p><b class="t">${soon.length === 1 ? 'A survey is' : soon.length + ' surveys are'} about to be deleted.</b> Surveys are deleted from all devices ${SYNC.keepDays || 30} days after their last change. Keep the ones you still need, or build the report or export them first.</p>` +
    soon.map(s => `<div class="xrow"><span><b>${esc(s.name || 'Untitled survey')}</b> · ${expText(daysLeft(s))}</span><button class="btn" data-keep="${s.id}">Keep 30 more days</button></div>`).join('');
  B.querySelectorAll('[data-keep]').forEach(b => (b.onclick = () => keepSurvey(b.dataset.keep, b)));
}
async function openTeam(id) {
  if (await idb.has('surveys', id)) return openSurvey(id);
  const m = SYNC.team.find(x => x.id === id); if (!m) return;
  if (!navigator.onLine) return toast('Connect to the internet to download this survey. After that it works offline.', 4000);
  toast('Downloading the survey…', 60000);
  try { await pullSurvey(m, true); toast('Downloaded. It stays on this device for offline use.', 2500); openSurvey(id); }
  catch (e) { toast(e.code === 'signin' ? 'Sign in again to download it.' : 'Could not download it: ' + (e.message || e), 4000); if (e.code === 'signin') signinNeeded(); }
}
async function renderStorage() {
  try {
    if (!navigator.storage?.estimate) return;
    const e = await navigator.storage.estimate();
    const mb = (e.usage || 0) / 1048576;
    $('storageInfo').textContent = `Using ${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB on this device · v${APP_VERSION}`;
  } catch (_) {}
}

/* Start-up wiring (event handlers and the like): main.js calls this once every module has loaded. */
function start() {
  $('newBtn').onclick = () => {
    const f = $('newForm'); if (f.hidden || f.classList.contains('leaving')) appear(f); else vanish(f);
    if (!f.hidden) { $('nsSurveyor').value = ls.get('surveyor', ''); $('nsName').focus(); }
  };
  $('nsCancel').onclick = () => vanish($('newForm'));
  $('newForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('nsName').value.trim() || 'Untitled survey';
    const surveyor = $('nsSurveyor').value.trim(); ls.set('surveyor', surveyor);
    const now = new Date().toISOString();
    const noMap = $('nsModeNoPlan').checked;
    const s = { id: uid(), name, surveyor, createdAt: now, updatedAt: now, mapId: null, mapW: 0, mapH: 0, sheets: [], sheetId: null, noMap, gps: false };
    try { await idb.put('surveys', s); } catch (err) { return toast(storageMsg(err)); }
    vanish($('newForm')); $('nsName').value = ''; $('nsModePlan').checked = true;
    openSurvey(s.id);
  });
}

export { expSoon, renderList, start };
