// /auth/native/*  Sign in with Falvion for the desktop and Android apps (they can't keep the client secret, so they come through here).
//   GET  start?c=<PKCE challenge>&s=<state>&to=<return address>   opened in the system browser when the person taps Sign in. Same flow
//                                                               as the web app; the callback sends the browser back to the app with a ticket.
//   POST exchange {ticket, verifier}  ticket + the app's PKCE verifier -> {token, user}. The token is the app's long-lived sign-in.
//   POST me       Bearer token -> {signed_in, user, token?}  re-checks with Falvion every 10 minutes; `token` is a replacement to store.
//   POST logout   Bearer token -> revokes this sign-in at Falvion.
//   GET  status   {configured}
// No cookies here, so any origin may call them (see `cors`). The token is sealed with its own purpose, so a web cookie is no use as one.
import { config, open, seal, redirect, sameText, sha256b64url, falvionPost, checkSession, json, cors, bearer, nativeTarget, isChallenge, isNativeState, nativeBack, NATIVE_DAYS } from '../../../lib/falvion.js';
import { startFlow } from '../falvion/login.js';

const reply = (obj, status = 200) => json(obj, status, cors);
const slide = (s) => ({ ...s, exp: Math.floor(Date.now() / 1000) + NATIVE_DAYS * 86400 });

export async function onRequest({ request, env, params, waitUntil }) {
  const action = params.action;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const cfg = config(request, env);
  const url = new URL(request.url);

  if (action === 'status' && request.method === 'GET') return reply({ configured: !!cfg });

  if (action === 'start' && request.method === 'GET') {
    const c = url.searchParams.get('c'), s = url.searchParams.get('s'), t = nativeTarget(url.searchParams.get('to'));
    if (!isChallenge(c) || !isNativeState(s) || !t) return new Response('Bad sign-in link. Go back to Board Roamer and try again.', { status: 400, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
    if (!cfg) return nativeBack(t, s, { error: 'not_configured' });
    return startFlow(cfg, { native: { c, s, t } });
  }

  if (request.method !== 'POST') return reply({ error: 'not found' }, 404);
  if (!cfg) return reply({ configured: false, signed_in: false });

  if (action === 'exchange') {
    let b; try { b = await request.json(); } catch { b = null; }
    const t = b && typeof b.ticket === 'string' ? await open(cfg.sessionSecret, 'ticket', b.ticket) : null;
    if (!t || typeof b.verifier !== 'string' || b.verifier.length < 43 || b.verifier.length > 128 || !sameText(await sha256b64url(b.verifier), t.c)) return reply({ error: 'expired' }, 400);
    const sess = slide(t.sess);
    return reply({ token: await seal(cfg.sessionSecret, 'native', sess), user: { id: sess.sub, username: sess.u, display_name: sess.d, avatar_url: sess.a, profile_url: sess.p, adult: !!sess.adult } });
  }

  if (action === 'me' || action === 'logout') {
    const token = bearer(request);
    const s = token ? await open(cfg.sessionSecret, 'native', token) : null;
    if (!s) return reply({ configured: true, signed_in: false }, 401);
    if (action === 'logout') {
      if (s.rt) { const p = falvionPost(cfg, '/api/oauth2/revoke', { token: s.rt, token_type_hint: 'refresh_token' }).catch(() => {}); if (waitUntil) waitUntil(p); else await p; }
      return reply({ ok: true });
    }
    const r = await checkSession(cfg, s);
    if (r.kind === 'ended') return reply({ configured: true, signed_in: false, ended: true });
    const body = { configured: true, signed_in: true, user: r.user, ...(r.kind === 'stale' ? { stale: true } : {}) };
    if (r.session) body.token = await seal(cfg.sessionSecret, 'native', slide(r.session));
    return reply(body);
  }

  return reply({ error: 'not found' }, 404);
}
