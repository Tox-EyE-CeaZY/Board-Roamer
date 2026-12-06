// /auth/me  Who is signed in (from the encrypted session cookie). Every 10 minutes it asks Falvion again with the refresh token, so a
// disconnect in Falvion's settings, a sign-out-everywhere, a ban, or a changed name or picture shows up here soon after.
import { config, open, seal, readCookie, cookie, json, checkSession, SESSION_COOKIE, SESSION_DAYS } from '../../lib/falvion.js';

export async function onRequestGet({ request, env }) {
  const cfg = config(request, env);
  if (!cfg) return json({ configured: false, signed_in: false });
  const s = await open(cfg.sessionSecret, 'session', readCookie(request, SESSION_COOKIE));
  if (!s) return json({ configured: true, signed_in: false });
  const r = await checkSession(cfg, s);
  if (r.kind === 'ended') return json({ configured: true, signed_in: false, ended: true }, 200, { 'set-cookie': cookie(SESSION_COOKIE, '', 0) });
  const body = { configured: true, signed_in: true, user: r.user, ...(r.kind === 'stale' ? { stale: true } : {}) };
  if (!r.session) return json(body);
  const left = Math.max(60, r.session.exp - Math.floor(Date.now() / 1000));
  return json(body, 200, { 'set-cookie': cookie(SESSION_COOKIE, await seal(cfg.sessionSecret, 'session', r.session), Math.min(left, SESSION_DAYS * 86400)) });
}
