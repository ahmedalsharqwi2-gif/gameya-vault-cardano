import { createServer } from 'node:http';
import { loadEnvFile } from 'node:process';
import { existsSync, readFileSync } from 'node:fs';
import { loadView } from './chain.mjs';

// The frontend deliberately ignores a local devnet environment in the repo root.
const env = new URL('.env.local', import.meta.url);
if (existsSync(env)) loadEnvFile(env);
const apiKey = process.env.KOIOS_API_KEY?.trim();
const port = Number(process.env.FRONTEND_PORT ?? 4173);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('FRONTEND_PORT must be between 1024 and 65535');
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
].map(([path, [name, type]]) => [path, { type, bytes: readFileSync(new URL(name, import.meta.url)) }]));

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
  if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }).end(); return; }
  if (req.url === '/api/proof') {
    let view;
    try { view = await loadView(apiKey); }
    catch { res.writeHead(502, { 'Content-Type': 'application/json' }).end(JSON.stringify({ message: 'Could not verify the Preprod data. Check your connection or Koios token, then retry.' })); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(view));
    return;
  }
  const file = files.get(req.url);
  if (!file) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': file.type }).end(file.bytes);
}).listen(port, '127.0.0.1', () => console.log(`Gameya Vault Preprod: http://127.0.0.1:${port}`));
