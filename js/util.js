/* Small helpers: DOM lookup, escaping, toasts, show/hide animation, image shrinking. */

import { BRAND } from './brand.js';

/* ---------------- helpers ---------------- */
/** @type {(id: string) => any} Typed loosely: elements are inputs, buttons, images… and the code knows which. */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
/* Settings saved on the device. Every key gets the brand's prefix, so two brands on one web address keep apart. */
const ls = {
  get(k, d) { try { const v = localStorage.getItem(BRAND.lsPrefix + k); return v == null ? d : v; } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(BRAND.lsPrefix + k, v); } catch (_) {} }
};
function fmtDate(iso, withTime = true) {
  if (!iso) return '';
  return new Date(iso).toLocaleString([], withTime
    ? { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }
    : { month: 'short', day: 'numeric', year: 'numeric' });
}
/* Show / hide with a short exit animation (CSS .leaving). Every show of an element hidden this way goes
   through appear(), which cancels a hide still in progress. */
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function appear(el) { clearTimeout(el._leave); el.classList.remove('leaving'); el.hidden = false; }
function vanish(el, ms = 200) {
  if (el.hidden || el.classList.contains('leaving')) return;
  if (calm()) { el.hidden = true; return; }
  el.classList.add('leaving');
  el._leave = setTimeout(() => { el.classList.remove('leaving'); el.hidden = true; }, ms);
}
/* A small pill that floats above the bottom action bar (never over it) and lets taps through. */
function toast(msg, ms = 4500) {
  const t = $('toast'); t.textContent = msg;
  if (ms !== Infinity) ms = Math.min(ms, 1200 + String(msg).length * 28);  // as long as it takes to read: ~1.5 s for "Pin 3 moved", 4 s cap for long errors; Infinity: until the next toast or hideToast()
  const bar = $('actionBar');
  const lift = bar && !bar.hidden && !$('surveyView').hidden && $('sheet').hidden && getComputedStyle(bar).position === 'fixed'
    ? Math.max(0, innerHeight - bar.getBoundingClientRect().top) : 0;
  t.style.setProperty('--lift', lift + 'px');
  appear(t); clearTimeout(t._t); if (ms !== Infinity) t._t = setTimeout(() => vanish(t, 180), ms);
}
function hideToast() { const t = $('toast'); clearTimeout(t._t); if (!t.hidden) vanish(t, 180); }
function storageMsg(e) {
  if (e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || '')))
    return 'This device is out of room for the app. Share and delete an old survey to free space.';
  return 'Could not save: ' + (e && e.message ? e.message : e);
}
function twoTap(btn, label, confirmLabel, action) {
  btn.textContent = label;
  btn.onclick = async () => {
    if (!btn.classList.contains('confirm')) {
      btn.classList.add('confirm'); btn.textContent = confirmLabel;
      clearTimeout(btn._t); btn._t = setTimeout(() => { btn.classList.remove('confirm'); btn.textContent = label; }, 5000);
      return;
    }
    clearTimeout(btn._t); btn.classList.remove('confirm'); btn.textContent = label;
    await action();
  };
}
function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That image could not be read')); i.src = src; });
}
/* Downscale + re-encode a picked image. <img> decoding applies the photo's EXIF rotation. */
async function shrink(file, max = 2048, q = 0.82) {
  const u = URL.createObjectURL(file); let c = null;
  try {
    const im = await loadImg(u);
    let s = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
    const px = im.naturalWidth * im.naturalHeight * s * s;
    if (px > 16e6) s *= Math.sqrt(16e6 / px);
    c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * s); c.height = Math.round(im.naturalHeight * s);
    const ctx = ctx2d(c); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(im, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
    if (!b) throw new Error('That image could not be processed');
    return { blob: b, w: c.width, h: c.height };
  } finally { URL.revokeObjectURL(u); dropCanvas(c); }
}

function dropCanvas(c) { if (!c) return; c.width = c.height = 0; c.remove(); } // frees the memory right away on iPhone
/* getContext returns null once iOS's canvas memory budget is used up */
function ctx2d(c) { const x = c.getContext('2d'); if (!x) { dropCanvas(c); throw new Error('the device ran out of memory for images'); } return x; }

export { $, appear, calm, ctx2d, dropCanvas, esc, fmtDate, hideToast, loadImg, ls, shrink, storageMsg, toast, twoTap, uid, vanish };
