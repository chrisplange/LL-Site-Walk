/* Observer — offline site survey app (Lumber & Light).
   Everything is saved on the device first (IndexedDB), so it works with no signal. When the app is hosted with
   its sync server on Cloudflare, surveys also sync to the signed-in person's account.

   Entry point. Modules only define things when they load; each one's start() wires up its part of the page.
   They are started in the order the code originally ran in, so handlers attach in the same order. */
import * as list from './list.js';
import * as survey from './survey.js';
import * as sheets from './sheets.js';
import * as zoom from './zoom.js';
import * as plan from './plan.js';
import * as settings from './settings.js';
import * as stops from './stops.js';
import * as photos from './photos.js';
import * as planfile from './planfile.js';
import * as files from './files.js';
import * as drive from './drive.js';
import * as sync from './sync.js';
import * as shell from './shell.js';
import { $, esc } from './util.js';
import { openDB } from './db.js';
import { renderList } from './list.js';
import { scheduleSync } from './sync.js';
import { renderInstall, renderNet } from './shell.js';

/* ---------------- boot ---------------- */
list.start();
survey.start();
sheets.start();
zoom.start();
plan.start();
settings.start();
stops.start();
photos.start();
planfile.start();
files.start();
drive.start();
sync.start();
shell.start();
renderNet(); renderInstall();
openDB().then(renderList).then(() => scheduleSync(300)).catch(e => {
  $('surveyList').innerHTML = `<div class="emptycard"><h3>Storage is not available</h3><p>This browser is blocking on-device storage (${esc(e && e.message || e)}). On iPhone, open the app from the Home Screen or a normal Safari tab, not a private tab.</p></div>`;
});
