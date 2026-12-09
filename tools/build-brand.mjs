#!/usr/bin/env node
/* Builds a branded copy of the app: node tools/build-brand.mjs <brand> <outDir>
   (npm run build:likenew -- ../likenew). The app in this repo is the Observer brand and needs no build.

   brands/<brand>/brand.js   replaces js/brand.js (name, report branding, storage names, Drive helper)
   brands/<brand>/brand.json the values files read before any code runs: the cache name (sw.js), the theme key
                             (index.html) and the manifest's name and description
   brands/<brand>/README.md  becomes the site's README.md

   Every text change must match exactly once, so a change to index.html or sw.js stops the build instead of
   shipping a half-branded app. The output must not mention Observer anywhere. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fail = (msg) => { console.error('build-brand: ' + msg); process.exit(1); };

const [brand, outArg] = process.argv.slice(2);
if (!brand || !outArg) fail('usage: node tools/build-brand.mjs <brand> <outDir>');
const BDIR = path.join(ROOT, 'brands', brand);
if (!fs.existsSync(path.join(BDIR, 'brand.js'))) fail(`no brands/${brand}/brand.js`);
const OUT = path.resolve(outArg);

/* ---- the brand's settings ---- */
const conf = JSON.parse(fs.readFileSync(path.join(BDIR, 'brand.json'), 'utf8'));
const mine = await import(pathToFileURL(path.join(BDIR, 'brand.js')).href);
const base = await import(pathToFileURL(path.join(ROOT, 'js/brand.js')).href);
const keys = (o) => Object.keys(o).sort().join(',');
if (keys(mine) !== keys(base)) fail(`brands/${brand}/brand.js exports ${keys(mine)}; js/brand.js exports ${keys(base)}`);
if (keys(mine.BRAND) !== keys(base.BRAND)) fail(`brands/${brand}/brand.js BRAND has ${keys(mine.BRAND)}; js/brand.js has ${keys(base.BRAND)}`);
const B = mine.BRAND;
if (!/^[a-z][a-z0-9]*$/.test(conf.cachePrefix || '')) fail('brand.json cachePrefix must be lowercase letters and digits');
if (!B.db || B.db === base.BRAND.db) fail('BRAND.db must be set, and differ from Observer\'s, so the two apps never share surveys');
if (!B.lsPrefix || conf.themeKey !== B.lsPrefix + 'theme') fail(`brand.json themeKey must be BRAND.lsPrefix + "theme" ("${B.lsPrefix}theme")`);
/* Drive's sign-in page (drive-done.html) and its lock name don't use the prefix, so Drive is only for Observer for now */
if (mine.DRIVE_WORKER || mine.DRIVE_CLIENT_ID) fail('Google Drive backup is not supported in a brand yet (drive-done.html writes unprefixed keys)');
for (const k of ['name', 'short_name', 'description']) if (!conf.manifest?.[k]) fail(`brand.json manifest.${k} is missing`);

/* ---- what goes in the site ---- */
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const swSrc = read('sw.js');
const list = swSrc.match(/const ASSETS = \[([\s\S]*?)\];/);
if (!list) fail('could not find ASSETS in sw.js');
const assets = [...list[1].matchAll(/'\.\/([^']*)'/g)].map(m => m[1]).filter(Boolean);
const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const files = new Set([
  ...assets, 'sw.js',
  ...walk('icons'), ...walk('brand'), ...walk('fonts'),          // icons, logos, fonts and their licences
  'vendor/pdfjs/LICENSE', 'vendor/pdfjs/README.md', ...walk('vendor/pdfjs/wasm').filter(f => /LICENSE/.test(f)),
]);
for (const f of files) if (!fs.existsSync(path.join(ROOT, f))) fail(`${f} is listed in sw.js ASSETS but does not exist`);
if (!assets.includes('js/brand.js')) fail('js/brand.js must be in sw.js ASSETS');

/* ---- the output folder: only ever an earlier build of this brand, or empty ---- */
if (OUT === ROOT || ROOT.startsWith(OUT + path.sep)) fail('the output folder cannot be this repo or a folder above it');
if (fs.existsSync(OUT)) {
  const left = fs.readdirSync(OUT).filter(f => f !== '.git');
  if (left.length) {
    let name = '';
    try { name = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.webmanifest'), 'utf8')).name; } catch (_) {}
    if (name !== conf.manifest.name) fail(`${OUT} is not empty and is not a ${conf.manifest.name} site (no manifest.webmanifest named "${conf.manifest.name}"); refusing to clear it`);
    for (const f of left) fs.rmSync(path.join(OUT, f), { recursive: true, force: true });
  }
}

/* ---- text changes ---- */
const once = (file, text, from, to) => {
  const n = text.split(from).length - 1;
  if (n !== 1) fail(`${file}: expected exactly one ${JSON.stringify(from)}, found ${n}`);
  return text.replace(from, () => to);
};
const name = B.name;
const htmlName = name.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const change = {
  'js/brand.js': () => fs.readFileSync(path.join(BDIR, 'brand.js'), 'utf8'),
  'index.html': (t) => {
    t = once('index.html', t, '<title>Observer</title>', `<title>${htmlName}</title>`);
    t = once('index.html', t, '<meta name="apple-mobile-web-app-title" content="Observer">', `<meta name="apple-mobile-web-app-title" content="${htmlName}">`);
    t = once('index.html', t, '</svg>Observer</span>', `</svg>${htmlName}</span>`);
    t = once('index.html', t, "var KEY = 'observer.theme'", `var KEY = ${JSON.stringify(conf.themeKey).replace(/"/g, "'")}`);
    return t;
  },
  'manifest.webmanifest': (t) => JSON.stringify({ ...JSON.parse(t), ...conf.manifest }, null, 2) + '\n',
  'sw.js': (t) => once('sw.js', t, "const VERSION = 'observer-", `const VERSION = '${conf.cachePrefix}-`),
};

const TEXT = /\.(js|mjs|html|webmanifest|json|md|txt|svg|css)$/;
for (const f of [...files].sort()) {
  const dst = path.join(OUT, f);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (change[f]) fs.writeFileSync(dst, change[f](read(f)));
  else fs.copyFileSync(path.join(ROOT, f), dst);
}
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
let rev = 'unknown';
try { rev = execFileSync('git', ['-C', ROOT, 'describe', '--always', '--dirty', '--abbrev=12'], { encoding: 'utf8' }).trim(); } catch (_) {}
const readme = fs.readFileSync(path.join(BDIR, 'README.md'), 'utf8');
fs.writeFileSync(path.join(OUT, 'README.md'), readme.trimEnd() + `\n\n---\n_Built from the shared app code (commit \`${rev}\`) with \`tools/build-brand.mjs ${brand}\`. Change the code there, not here: this folder is replaced on every build._\n`);

/* ---- checks on the result ---- */
const outFiles = walk2(OUT);
function walk2(d, rel = '') {
  return fs.readdirSync(d, { withFileTypes: true }).filter(e => e.name !== '.git')
    .flatMap(e => e.isDirectory() ? walk2(path.join(d, e.name), path.join(rel, e.name)) : [path.join(rel, e.name)]);
}
const API = /(Resize|Intersection|Mutation|Performance|Reporting)Observer/g;
for (const f of outFiles.filter(f => TEXT.test(f))) {
  const t = fs.readFileSync(path.join(OUT, f), 'utf8').replace(API, '');
  const i = t.search(/observer/i);
  if (i >= 0) fail(`${f} still mentions Observer: …${t.slice(Math.max(0, i - 40), i + 40).replace(/\s+/g, ' ')}…`);
}
const outSw = fs.readFileSync(path.join(OUT, 'sw.js'), 'utf8');
const ver = outSw.match(/const VERSION = '([a-z0-9]+)-(\d+\.\d+\.\d+)';/);
const appVer = read('js/config.js').match(/const APP_VERSION = '([^']+)'/)?.[1];
if (!ver || ver[1] !== conf.cachePrefix) fail('sw.js VERSION in the output does not start with ' + conf.cachePrefix + '-');
if (ver[2] !== appVer) fail(`sw.js VERSION (${ver[2]}) and APP_VERSION in js/config.js (${appVer}) differ`);
const outHtml = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');
if (!outHtml.includes(`var KEY = '${conf.themeKey}'`)) fail('theme key not set in index.html');
console.log(`build-brand: ${name} ${appVer} → ${OUT} (${outFiles.length} files, cache ${ver[0].match(/'(.*)'/)[1]})`);
