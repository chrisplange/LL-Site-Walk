/* Storage on the device (IndexedDB): surveys, pins and photo/plan blobs. */
import { BRAND } from './brand.js';
import { uid } from './util.js';

/* ---------------- storage (IndexedDB) ---------------- */
let dbp = null;
function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(BRAND.db, 1);   // version 1 for good: an older copy of the app can always open it
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('surveys')) d.createObjectStore('surveys', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('stops')) d.createObjectStore('stops', { keyPath: 'id' }).createIndex('surveyId', 'surveyId');
      if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs', { keyPath: 'id' });
    };
    r.onsuccess = () => { const d = r.result; d.onclose = () => { dbp = null; }; d.onversionchange = () => { d.close(); dbp = null; }; res(d); };
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  return dbp;
}
function done(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
/* A closed connection (iOS can drop it in the background) is reopened once. */
async function os(name, mode = 'readonly', again) {
  const d = await openDB(); let t;
  try { t = d.transaction(name, mode); } catch (e) { if (again || e.name !== 'InvalidStateError') throw e; if (dbp && await dbp.catch(() => null) === d) dbp = null; return os(name, mode, true); }
  const s = t.objectStore(name);
  if (mode === 'readwrite') s._done = new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Save was interrupted')); });
  return s;
}
const idb = {
  async get(s, k) { return done((await os(s)).get(k)); },
  async has(s, k) { return (await done((await os(s)).count(k))) > 0; },
  async all(s) { return done((await os(s)).getAll()); },
  async byIndex(s, i, v) { return done((await os(s)).index(i).getAll(v)); },
  async put(s, v) { const st = await os(s, 'readwrite'); st.put(v); await st._done; },
  async del(s, k) { const st = await os(s, 'readwrite'); st.delete(k); await st._done; }
};
/* Blobs are stored as ArrayBuffer + type (most reliable across iOS versions). */
async function putBlob(blob) {
  const id = uid();
  await idb.put('blobs', { id, type: blob.type || 'image/jpeg', buf: await blob.arrayBuffer() });
  return id;
}
async function getBlob(id) { const r = await idb.get('blobs', id); return r ? new Blob([r.buf], { type: r.type }) : null; }
const urlCache = new Map();
async function blobURL(id) {
  if (!id) return '';
  if (urlCache.has(id)) return urlCache.get(id);
  const b = await getBlob(id); if (!b) return '';
  const u = URL.createObjectURL(b); urlCache.set(id, u); return u;
}
function dropURL(id) { const u = urlCache.get(id); if (u) { URL.revokeObjectURL(u); urlCache.delete(id); } }
function clearURLs() { for (const u of urlCache.values()) URL.revokeObjectURL(u); urlCache.clear(); }
function hydrate(root) {
  root.querySelectorAll('img[data-blob]').forEach(img => blobURL(img.dataset.blob).then(u => { if (u) img.src = u; }));
}

export { blobURL, clearURLs, dropURL, getBlob, hydrate, idb, openDB, putBlob };
