// Serves a built folder on 127.0.0.1, for the visual tests (the Admin Console from dist-admin-e2e).
// Plain Node, so it runs inside the Playwright Docker image without the host's native build tools.
//   node scripts/serve-static.mjs <dir> <port>
import { createReadStream, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [dirArg = 'dist-admin-e2e', portArg = '5176'] = process.argv.slice(2);
const dir = path.resolve(dirArg);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let file = path.join(dir, decodeURIComponent(url.pathname));
    if (!file.startsWith(dir)) {
      res.writeHead(403).end();
      return;
    }
    try {
      if (statSync(file).isDirectory()) file = path.join(file, 'index.html');
      statSync(file);
    } catch {
      file = path.join(dir, 'index.html');
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  })
  .listen(Number(portArg), '127.0.0.1', () => console.log(`Serving ${dir} on http://127.0.0.1:${portArg}`));
