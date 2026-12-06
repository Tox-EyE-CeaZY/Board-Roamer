// /auth/me  Who is signed in (from the encrypted session cookie). Every 10 minutes it asks Falvion again with the refresh token, so a
// disconnect in Falvion's settings, a sign-out-everywhere, a ban, or a changed name or picture shows up here soon after.
import { config, open, seal, readCookie, cookie, json, falvionPost, falvionUser, sessionFrom, publicUser, SESSION_COOKIE, RECHECK_MS, SESSION_DAYS } from '../../lib/falvion.js';

export async function onRequestGet({ request, env }) {
  const cfg = config(request, env);
  if (!cfg) return json({ configured: false, signed_in: false });
  const s = await open(cfg.sessionSecret, 'session', readCookie(request, SESSION_COOKIE));
  if (!s) return json({ configured: true, signed_in: false });
  if (Date.now() - (s.chk || 0) < RECHECK_MS) return json({ configured: true, signed_in: true, user: publicUser(s) });
  let r;
  try { r = await falvionPost(cfg, '/api/oauth2/token', { grant_type: 'refresh_token', refresh_token: s.rt }); } catch { r = null; }
  if (!r || r.status >= 500 || r.status === 429) return json({ configured: true, signed_in: true, user: publicUser(s), stale: true }); // Falvion busy: keep going
  if (!r.ok) {
    if (r.data && r.data.reason === 'rotated_recently') return json({ configured: true, signed_in: true, user: publicUser(s) }); // another tab refreshed
    return json({ configured: true, signed_in: false, ended: true }, 200, { 'set-cookie': cookie(SESSION_COOKIE, '', 0) });
  }
  let user = null;
  try { user = await falvionUser(cfg, r.data.access_token); } catch { /* keep the old details */ }
  const next = sessionFrom(user || { sub: s.sub, username: s.u, display_name: s.d, avatar_url: s.a, profile_url: s.p, adult: s.adult, banner_url: s.b, pronouns: s.pr, theme_color: s.tc }, r.data.refresh_token, s);
  const left = Math.max(60, next.exp - Math.floor(Date.now() / 1000));
  const sealed = await seal(cfg.sessionSecret, 'session', next);
  return json({ configured: true, signed_in: true, user: publicUser(next) }, 200, { 'set-cookie': cookie(SESSION_COOKIE, sealed, Math.min(left, SESSION_DAYS * 86400)) });
}
