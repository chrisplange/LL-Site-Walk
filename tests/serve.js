// A tiny static file server for trying the app locally and for the tests: `node tests/serve.js [port]`.
// Serves the repository folder the way a static host would (correct content types, no caching), with the
// LikeNew build (npm run build:likenew -- .build/likenew-site) at /likenew/, as on GitHub Pages.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const LIKENEW_SITE = join(ROOT, '.build', 'likenew-site');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8',
};

/** The sites the test server holds: web path → folders to look in, in order. The longest matching path wins. */
export const defaultMounts = () => ({ '/': [ROOT], '/likenew/': [LIKENEW_SITE] });

/** Starts the server; port 0 picks a free one. Resolves to the http.Server (its address() has the port).
    `mounts` (see defaultMounts) can be changed while the server runs, to put a new version of a site in place. */
export function startServer(port, mounts = defaultMounts()) {
  const server = createServer(async (req, res) => {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.endsWith('/')) path += 'index.html';
    const at = Object.keys(mounts).filter(m => path.startsWith(m)).sort((a, b) => b.length - a.length)[0];
    for (const dir of at ? mounts[at] : []) {
      const base = normalize(dir + sep), file = normalize(join(base, path.slice(at.length)));
      if (!file.startsWith(base)) { res.writeHead(403).end(); return; }
      try {
        const body = await readFile(file);
        res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
        return;
      } catch { /* not in this folder: try the next */ }
    }
    res.writeHead(404).end('Not found');
  });
  return new Promise(res => server.listen(port, () => res(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {   // run directly: node tests/serve.js [port]
  const server = await startServer(+(process.argv[2] || 8080));
  const at = `http://localhost:${server.address().port}`;
  console.log(`Observer at ${at}/ and LikeNew (if built) at ${at}/likenew/`);
}
