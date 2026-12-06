// /auth/sync  (POST)  Keeps a signed-in person's synced settings (theme, accent, viewer and reader choices, blacklist, ...) in step across
// their devices. The page sends its copy {doc: {settings, settingsT}}; this merges it with the stored copy setting by setting (the newest
// change to each wins, so two devices changing different things both keep their change) and answers with the merged copy.
// Both the web app (cookie) and the desktop/Android apps (Bearer token from /auth/native) call it. Stored in the KV namespace bound as
// BR_SYNC, under the Falvion id: only settings Board Roamer already syncs between your own devices, never logins or anything else.
import { config, open, seal, readCookie, cookie, json, cors, bearer, checkSession, SESSION_COOKIE, SESSION_DAYS, NATIVE_DAYS } from '../../lib/falvion.js';
import { mergeSettings, cleanSettings } from '../../../ui/js/settingsmerge.js';

const MAX_BODY = 400000;

export async function onRequestOptions() { return new Response(null, { status: 204, headers: cors }); }

export async function onRequestPost({ request, env }) {
  const cfg = config(request, env);
  const token = bearer(request);
  const extra = token ? cors : {};
  if (!cfg) return json({ configured: false, signed_in: false }, 200, extra);
  if (!token) { // a browser session: only our own pages may write (sibling falvion.net sites count as same-site)
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin && origin !== cfg.origin) return json({ error: 'wrong origin' }, 403);
  }
  const s = token ? await open(cfg.sessionSecret, 'native', token) : await open(cfg.sessionSecret, 'session', readCookie(request, SESSION_COOKIE));
  if (!s) return json({ configured: true, signed_in: false }, 401, extra);
  if (!env.BR_SYNC) return json({ configured: true, signed_in: true, sync: false }, 200, extra); // storage not set up on this site yet

  let body = null;
  const raw = await request.text();
  if (raw.length <= MAX_BODY) { try { body = JSON.parse(raw); } catch { body = null; } }
  if (!body || typeof body.doc !== 'object' || !body.doc) return json({ error: 'bad request' }, 400, extra);

  // Keep the Falvion sign-in itself current too (refresh token rotation), and notice a revoked one.
  const r = await checkSession(cfg, s);
  if (r.kind === 'ended') return json({ configured: true, signed_in: false, ended: true }, 200, { ...extra, ...(token ? {} : { 'set-cookie': cookie(SESSION_COOKIE, '', 0) }) });

  const now = Date.now();
  const key = 'settings:' + s.sub;
  let stored = null;
  try { stored = await env.BR_SYNC.get(key, 'json'); } catch { return json({ error: 'storage unavailable' }, 503, extra); }
  const mine = cleanSettings(body.doc, now);
  const theirs = cleanSettings(stored || {}, now);
  const merged = cleanSettings(mergeSettings(theirs, mine), now);
  const changed = JSON.stringify(merged) !== JSON.stringify(theirs);
  if (changed || !stored) {
    try { await env.BR_SYNC.put(key, JSON.stringify({ v: 1, ...merged, updated: now })); } catch { return json({ error: 'storage unavailable' }, 503, extra); }
  }

  const headers = { ...extra };
  const out = { configured: true, signed_in: true, sync: true, doc: merged, updated: stored ? stored.updated || 0 : 0 };
  if (r.session) {
    if (token) out.token = await seal(cfg.sessionSecret, 'native', { ...r.session, exp: Math.floor(now / 1000) + NATIVE_DAYS * 86400 });
    else {
      const left = Math.max(60, r.session.exp - Math.floor(now / 1000));
      headers['set-cookie'] = cookie(SESSION_COOKIE, await seal(cfg.sessionSecret, 'session', r.session), Math.min(left, SESSION_DAYS * 86400));
    }
  }
  return json(out, 200, headers);
}
