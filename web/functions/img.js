// /img?u=<https url>   Pictures and videos through the web app's own address: for the sites whose picture host wants its own Referer,
// and so a page can read the pixels (canvas) without the browser's cross-origin rules getting in the way.
import { targetOf, refererFor, uaFrom, json } from '../lib/hosts.js';

export async function onRequest({ request }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method not allowed' }, 405);
  const url = new URL(request.url);
  const target = targetOf(url.searchParams.get('u') || '');
  if (!target) return json({ error: 'host not allowed' }, 403);
  const headers = new Headers({ 'User-Agent': uaFrom(request), Accept: request.headers.get('accept') || '*/*' });
  const ref = refererFor(target.hostname.toLowerCase());
  if (ref) headers.set('Referer', ref);
  const range = request.headers.get('range');
  if (range) headers.set('Range', range);
  let r;
  try { r = await fetch(target.toString(), { method: request.method, headers, redirect: 'follow', cf: { cacheTtl: 86400, cacheEverything: !range } }); } catch { return json({ error: 'the site did not answer' }, 502); }
  const out = new Headers();
  for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) { const v = r.headers.get(k); if (v) out.set(k, v); }
  out.set('cache-control', r.ok ? 'public, max-age=86400' : 'no-store');
  return new Response(r.body, { status: r.status, headers: out });
}
