/* Team backup: colleagues back up into the owner's Drive with invite codes. */
import { BRAND } from './config.js';
import { $, esc, fmtDate, ls, toast } from './util.js';
import { drv, wfetch } from './drive.js';

/* ---------- Team backup: the owner's screen, and joining with an invite code ---------- */
async function teamCall(op, body = {}, key = ls.get('drive.key', '')) {
  const r = await wfetch('/team/' + op, { headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const o = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(o.error || 'server'); e.code = o.error || 'server'; throw e; }
  return o;
}
const TEAM_ERR = { not_owner: 'Only the Google account set as TEAM_OWNER_EMAIL in Cloudflare can run the team. Check you connected Drive with that account.',
  team_off: 'Team backup isn’t switched on in the backup helper.', revoked: 'Drive access was removed. Reconnect Google Drive, then try again.',
  origin: 'The backup server is not set up for this site.', no_name: 'Type the person’s name first.' };
const teamMsg = e => TEAM_ERR[e.code] || (e.net ? 'Could not reach the backup server. Check the connection.' : 'Something went wrong (' + (e.code || e.message) + ').');
async function renderTeam() {
  const b = $('teamBody');
  const say = (html) => { b.innerHTML = html; };
  say('<p class="drivestat">Checking…</p>');
  let st;
  try { st = await teamCall('status'); } catch (e) { say(`<p class="drivestat bad">${esc(teamMsg(e))}</p>`); return; }
  ls.set('drive.teamOwner', st.role === 'owner' ? '1' : '');     // the helper is the judge: another device may have taken the team
  if (!st.enabled) {
    say(`<p>Team backup lets colleagues back up into a folder in your Google Drive with an invite code, without signing in to Google.</p>
      <p class="drivestat">It isn’t switched on yet. In Cloudflare, open the backup helper’s Settings → Variables and Secrets, add <b>TEAM_OWNER_EMAIL</b> (Text) with the Google address that should own the team folder, and click Deploy.</p>`);
    return;
  }
  if (st.role !== 'owner') {
    say(`<p>Colleagues you invite back up into <b>${esc(TEAM_FOLDER_NAME)}</b> in your Google Drive, each in a folder with their name. They don’t sign in to Google, and they can’t see anyone else’s files.</p>
      ${st.owned ? '<p class="drivestat">A team folder already exists. Setting it up here moves the team to this device; it must be the same Google account.</p>' : ''}
      <div class="row"><button class="btn primary" id="teamClaim">Set up the team folder</button></div><p class="codeerr" id="teamErr" role="alert" hidden></p>`);
    $('teamClaim').onclick = async () => {
      $('teamClaim').disabled = true;
      try { await teamCall('claim'); ls.set('drive.teamOwner', '1'); renderTeam(); }
      catch (e) { $('teamErr').textContent = teamMsg(e); $('teamErr').hidden = false; $('teamClaim').disabled = false; }
    };
    return;
  }
  let members = [];
  try { members = (await teamCall('members')).members || []; } catch (e) { say(`<p class="drivestat bad">${esc(teamMsg(e))}</p>`); return; }
  say(`<p>Colleagues back up into <b>${esc(TEAM_FOLDER_NAME)}</b> in your Google Drive, each in a folder with their name. Keep Drive connected on this device (or connect it again on another) for team backups to keep working.</p>
    <h4 class="teamh">People</h4>
    ${members.length ? `<ul class="teamlist">${members.map(m => `<li><span><b>${esc(m.name)}</b><small>joined ${esc(fmtDate(new Date(m.at).toISOString(), false))}</small></span><button class="btn small" data-rm="${esc(m.id)}" data-name="${esc(m.name)}">Remove</button></li>`).join('')}</ul>` : '<p class="drivestat">Nobody has joined yet.</p>'}
    <h4 class="teamh">Invite someone</h4>
    <form class="coderow" id="teamInvite"><label class="fl" for="teamName">Their name (used for their folder)</label>
      <div class="row"><input class="field plainf" id="teamName" maxlength="60" autocomplete="off" placeholder="e.g. Sam Rivera"><button class="btn primary" type="submit">Create invite</button></div></form>
    <div id="teamCode" hidden></div><p class="codeerr" id="teamErr" role="alert" hidden></p>`);
  b.querySelectorAll('[data-rm]').forEach(x => (x.onclick = async () => {
    if (!confirm(`Remove ${x.dataset.name} from the team? Their backups stop; files already in their folder stay in your Drive.`)) return;
    x.disabled = true;
    try { await teamCall('remove', { id: x.dataset.rm }); renderTeam(); } catch (e) { x.disabled = false; toast(teamMsg(e), 4000); }
  }));
  $('teamInvite').onsubmit = async ev => {
    ev.preventDefault();
    const name = $('teamName').value.trim(), err = $('teamErr'); err.hidden = true;
    if (!name) { err.textContent = TEAM_ERR.no_name; err.hidden = false; return; }
    try {
      const o = await teamCall('invite', { name });
      const shown = o.code.slice(0, 5) + '-' + o.code.slice(5);
      const msg = `You're invited to back up your ${BRAND.name} surveys to the team folder. In ${BRAND.name}: ⚙ → Google Drive → Join a team with an invite code, then enter ${shown}\n\n${location.origin + location.pathname}`;
      const box = $('teamCode'); box.hidden = false;
      box.innerHTML = `<p>Invite for <b>${esc(o.name)}</b>. It works once, for ${o.days} days:</p><div class="teamcode">${esc(shown)}</div>
        <div class="row">${navigator.share ? '<button class="btn primary" type="button" id="teamShare">Share invite</button>' : ''}<button class="btn" type="button" id="teamCopy">Copy</button></div>`;
      $('teamName').value = '';
      $('teamCopy').onclick = () => navigator.clipboard?.writeText(msg).then(() => toast('Invite copied'), () => toast('Copy the code by hand: ' + shown, 5000));
      if ($('teamShare')) $('teamShare').onclick = () => navigator.share({ text: msg }).catch(() => {});
    } catch (e) { err.textContent = teamMsg(e); err.hidden = false; }
  };
}
const TEAM_FOLDER_NAME = BRAND.name + ' Team Backups';   // named by the Drive helper (drive-worker/worker.js)
async function teamJoin(code) {
  const c = code.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
  if (c.length !== 10) throw new Error('The invite code has 10 letters and numbers, like 7K3QM-9XD2A.');
  let o;
  try { o = await teamCall('join', { code: c }, ''); }
  catch (e) { throw new Error(e.code === 'bad_code' ? 'That invite code isn’t valid, or it has already been used. Ask the team owner for a new one.' : e.code === 'no_team' ? 'There’s no team to join yet.' : teamMsg(e)); }
  ls.set('drive.team', o.key); ls.set('drive.teamName', o.name || ''); ls.set('drive.teamFolder', ''); drv.setMap({});
  ls.set('drive.on', '1'); ls.set('drive.last', '');
}

export { renderTeam, teamCall, teamJoin };
