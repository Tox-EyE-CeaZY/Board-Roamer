// /relay?u=<https url>   The API relay for the web app. Browsers cannot call every booru directly (no CORS headers, or a header the
// site wants and a page may not set), so those requests come through here. It adds the User-Agent and the sign-in header the page
// asks for, and nothing else: no logging, no storing, no reading of the answer.
import { targetOf, uaFrom, json } from '../lib/hosts.js';

export async function onRequest({ request }) {
  const url = new URL(request.url);
  const target = targetOf(url.searchParams.get('u') || '');
  if (!target) return json({ error: 'host not allowed' }, 403);
  const method = request.method.toUpperCase();
  if (!['GET', 'HEAD', 'POST', 'PUT', 'DELETE'].includes(method)) return json({ error: 'method not allowed' }, 405);
  const headers = new Headers({ 'User-Agent': uaFrom(request), Accept: request.headers.get('accept') || 'application/json' });
  const auth = request.headers.get('x-br-auth');
  if (auth) headers.set('Authorization', auth);
  const ct = request.headers.get('content-type');
  if (ct && method !== 'GET' && method !== 'HEAD') headers.set('Content-Type', ct);
  const init = { method, headers, redirect: 'follow' };
  if (method !== 'GET' && method !== 'HEAD') init.body = await request.arrayBuffer();
  if (method === 'GET' && !auth) init.cf = { cacheTtl: 60, cacheEverything: true };
  let r;
  try { r = await fetch(target.toString(), init); } catch { return json({ error: 'the site did not answer' }, 502); }
  const out = new Headers({ 'content-type': r.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' });
  const retry = r.headers.get('retry-after');
  if (retry) out.set('retry-after', retry);
  return new Response(r.body, { status: r.status, headers: out });
}
