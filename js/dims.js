/* Observer: Room dimensions (width, depth, ceiling) as typed on a pin, and how they are shown. */

/* Room dimensions: stored as typed on the stop (p.dims = {w, d, h}); a bare number is read as feet. */
const DIM_KEYS = [['w', 'Width', 'W'], ['d', 'Depth', 'D'], ['h', 'Ceiling', 'Clg']];
/* Shown as 24' or 24' 6": reads 24, .5, 12,5, 24', 24' 6", 24'6, 24'-6, 24 6, 24ft 6in, 6in. Anything else (1,000, a range like
   8-10) stays as typed. */
const DIM_N = '(\\d+(?:\\.\\d*)?|\\.\\d+)', DIM_FT = `(?:'|ft\\.?|feet|foot)`, DIM_IN = '(?:"|in\\.?|inch(?:es)?)';
const DIM_RES = [new RegExp(`^${DIM_N}\\s*${DIM_FT}?$`), new RegExp(`^(\\d+)(?:\\s*${DIM_FT}\\s*-?|\\s)\\s*${DIM_N}\\s*${DIM_IN}?$`), new RegExp(`^${DIM_N}\\s*${DIM_IN}$`)];
const dimVal = v => {
  v = String(v || '').trim();
  const t = v.toLowerCase().replace(/[’′‘]/g, "'").replace(/[”″“]|''/g, '"').replace(/^(\d+),(\d{1,2})(?=\D*$)/, '$1.$2'), n = x => String(+x);
  let m;
  if ((m = t.match(DIM_RES[0]))) return n(m[1]) + "'";
  if ((m = t.match(DIM_RES[1])) && +m[2] < 12) return `${n(m[1])}' ${n(m[2])}"`;
  if ((m = t.match(DIM_RES[2]))) return n(m[1]) + '"';
  return v;
};
const hasDims = p => !!(p && p.dims && DIM_KEYS.some(([k]) => p.dims[k]));
/* Short: "W 24' × D 18' · Clg 9'"; long: "Width 24' × Depth 18' · Ceiling 9'" */
function dimsText(p, long) {
  if (!hasDims(p)) return '';
  const d = p.dims, lab = k => DIM_KEYS.find(x => x[0] === k)[long ? 1 : 2];
  const wd = ['w', 'd'].filter(k => d[k]).map(k => `${lab(k)} ${dimVal(d[k])}`).join(' × ');
  return [wd, d.h ? `${lab('h')} ${dimVal(d.h)}` : ''].filter(Boolean).join(' · ');
}

export { DIM_KEYS, dimsText, dimVal, hasDims };
