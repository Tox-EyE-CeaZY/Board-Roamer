// Local stand-in for Cloudflare Pages: serves web/dist, runs the functions, falls back to index.html for app routes.
//   node build.mjs && node dev-server.mjs [port]
// Sign in with Falvion locally: set FALVION_CLIENT_SECRET, BR_SESSION_SECRET (and FALVION_URL for a test Falvion) in the environment.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as relay from './functions/relay.js';
import * as img from './functions/img.js';
import * as falvionLogin from './functions/auth/falvion/login.js';
import * as falvionCallback from './functions/auth/falvion/callback.js';
import * as authMe from './functions/auth/me.js';
import * as authLogout from './functions/auth/logout.js';
import * as authSync from './functions/auth/sync.js';
import * as authNative from './functions/auth/native/[action].js';

const dist = join(dirname(fileURLToPath(import.meta.url)), 'dist');
const port = Number(process.argv[2]) || 8788;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const fns = { '/relay': relay, '/img': img, '/auth/falvion/login': falvionLogin, '/auth/falvion/callback': falvionCallback, '/auth/me': authMe, '/auth/logout': authLogout, '/auth/sync': authSync };
const kv = new Map(); // stands in for the BR_SYNC KV namespace
const env = { BR_SYNC: { get: async (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null), put: async (k, v) => void kv.set(k, v) }, FALVION_CLIENT_SECRET: process.env.FALVION_CLIENT_SECRET, BR_SESSION_SECRET: process.env.BR_SESSION_SECRET, FALVION_URL: process.env.FALVION_URL, FALVION_CLIENT_ID: process.env.FALVION_CLIENT_ID, BR_PUBLIC_URL: process.env.BR_PUBLIC_URL };
const handlerFor = (mod, method) => mod.onRequest || mod['onRequest' + method.charAt(0) + method.slice(1).toLowerCase()];

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    const nat = /^\/auth\/native\/([a-z]+)$/.exec(url.pathname);
    const mod = fns[url.pathname] || (nat && authNative);
    if (mod) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const fn = handlerFor(mod, req.method);
      if (!fn) { res.writeHead(405); return res.end(); }
      const r = await fn({ env, params: { action: nat && nat[1] }, request: new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }) });
      const hs = {};
      for (const [k, v] of r.headers) if (k !== 'set-cookie') hs[k] = v;
      const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
      if (sc.length) hs['set-cookie'] = sc;
      res.writeHead(r.status, hs);
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    const rel = normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
    let file = join(dist, rel);
    let body;
    try { body = await readFile(file); } catch { file = join(dist, 'index.html'); body = await readFile(file); }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch (e) { res.writeHead(500); res.end(String(e)); }
}).listen(port, () => console.log(`http://localhost:${port}`));
