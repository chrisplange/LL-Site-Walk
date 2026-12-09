/* Observer: The open survey and app-wide state, plus saving the open survey. */
import { $, storageMsg, toast } from './util.js';
import { idb } from './db.js';
import { driveSoon } from './drive.js';
import { scheduleSync } from './sync.js';
import { applyUpdate } from './shell.js';

/* ---------------- state ---------------- */
const S = { surveys: [], cur: null, stops: [], selId: null, armed: false, moving: null, zoom: 1, lastZone: '' };
const sel = () => S.stops.find(p => p.id === S.selId);
/* Long tasks (report, export, photos, plan loading) that a version update must not cut short. */
let BUSY = 0;
async function whileBusy(fn) { BUSY++; try { return await fn(); } finally { BUSY--; idleCheck(); } }
function idleCheck() { if (!BUSY) setTimeout(applyUpdate, 300); }
function show(view) { $('listView').hidden = view !== 'list'; $('surveyView').hidden = view !== 'survey'; window.scrollTo(0, 0); }
/* Save the open survey. `changed` = false for view-only changes (which sheet is showing), so they don't count as edits. */
async function touch(changed = true) {
  if (!S.cur || S.cur.readonly) return;
  if (changed) { S.cur.updatedAt = new Date().toISOString(); S.cur.seq = (S.cur.seq || 0) + 1; }
  try { await idb.put('surveys', { ...S.cur }); } catch (e) { toast(storageMsg(e)); }
  if (changed) { scheduleSync(5000); driveSoon(); }
}

export { BUSY, idleCheck, S, sel, show, touch, whileBusy };
