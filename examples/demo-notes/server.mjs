// Static server for the Notely demo app. "/" redirects to the login page.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const dir = path.dirname(fileURLToPath(import.meta.url));
const types = { '.html': 'text/html', '.css': 'text/css' };
export function serve(port = 4174) {
  const server = http.createServer(async (req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/') { res.writeHead(302, { location: '/login.html' }); return res.end(); }
    try {
      const file = path.basename(p);
      res.writeHead(200, { 'content-type': types[path.extname(file)] || 'text/plain' });
      res.end(await readFile(path.join(dir, file)));
    } catch { res.writeHead(404); res.end('not found'); }
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}
