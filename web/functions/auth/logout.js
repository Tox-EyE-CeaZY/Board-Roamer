// /auth/logout (POST)  Signs out of Board Roamer: tells Falvion to revoke this sign-in's tokens and removes the session cookie.
// The Falvion account itself stays signed in, and the connection stays (signing in again is one click, or none).
import { config, open, readCookie, cookie, json, falvionPost, SESSION_COOKIE } from '../../lib/falvion.js';

export async function onRequestPost({ request, env, waitUntil }) {
  const cfg = config(request, env);
  const clear = { 'set-cookie': cookie(SESSION_COOKIE, '', 0) };
  // Only our own pages may sign someone out (sibling falvion.net sites count as "same site" to the browser).
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin && (!cfg || origin !== cfg.origin)) return json({ error: 'wrong origin' }, 403);
  if (!cfg) return json({ ok: true }, 200, clear);
  const s = await open(cfg.sessionSecret, 'session', readCookie(request, SESSION_COOKIE));
  if (s && s.rt) {
    const p = falvionPost(cfg, '/api/oauth2/revoke', { token: s.rt, token_type_hint: 'refresh_token' }).catch(() => {});
    if (waitUntil) waitUntil(p); else await p;
  }
  return json({ ok: true }, 200, clear);
}
