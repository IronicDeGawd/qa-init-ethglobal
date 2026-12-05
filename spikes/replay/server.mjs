// Tiny static server for the demo page.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'demo');

export function serve(port = 4173) {
  const server = http.createServer(async (req, res) => {
    try {
      const file = req.url === '/' ? 'index.html' : req.url.slice(1);
      const body = await readFile(path.join(dir, path.basename(file)));
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(body);
    } catch {
      res.writeHead(404); res.end('not found');
    }
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}
