// Serves ./dist under a sub-path, the way GitHub Pages serves a project site
// (https://<user>.github.io/<repo>/). Anything outside the prefix is a 404, as on Pages.
//
//   node scripts/serve-subpath.mjs [prefix] [port]      e.g.  node scripts/serve-subpath.mjs /qr-studio/ 4173
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png',
  '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

export function serveSubpath({ root = resolve(fileURLToPath(new URL('../dist', import.meta.url))), prefix = '/qr-studio/', port = 4173 } = {}) {
  if (!prefix.startsWith('/')) prefix = '/' + prefix;
  if (!prefix.endsWith('/')) prefix += '/';
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === prefix.slice(0, -1)) { res.writeHead(301, { Location: prefix }); return res.end(); }
      if (!url.pathname.startsWith(prefix)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('404 outside ' + prefix); }
      let rel = decodeURIComponent(url.pathname.slice(prefix.length)) || 'index.html';
      let file = normalize(join(root, rel));
      if (!file.startsWith(root + sep) && file !== root) { res.writeHead(403); return res.end(); }
      try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html'); } catch (e) { /* 404 below */ }
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(body);
    } catch (e) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('404');
    }
  });
  return new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => ok({ server, port: server.address().port, url: `http://127.0.0.1:${server.address().port}${prefix}`, close: () => new Promise((r) => server.close(r)) }));
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const prefix = process.argv[2] || '/qr-studio/';
  const port = Number(process.argv[3]) || 4173;
  serveSubpath({ prefix, port }).then((s) => console.log(`Serving dist at ${s.url}`));
}
