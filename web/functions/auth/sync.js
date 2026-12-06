// /auth/sync  (POST)  Keeps a signed-in person's synced settings (theme, accent, viewer and reader choices, blacklist, ...) in step across
// their devices. The page sends its copy {doc: {settings, settingsT}}; this merges it with the copy kept on Falvion setting by setting (the
// newest change to each wins, so two devices changing different things both keep their change) and answers with the merged copy.
// The copy lives in Falvion's own database (GET/PUT /api/oauth2/app-data, claude/falvion-app-data.md), not here: this server stores nothing.
// Both the web app (cookie) and the desktop/Android apps (Bearer token from /auth/native) call it. Until Falvion ships that endpoint
// the answer is sync:false and the apps say so quietly.
import { config, open, seal, readCookie, cookie, json, cors, bearer, checkSession, appData, SESSION_COOKIE, SESSION_DAYS, NATIVE_DAYS } from '../../lib/falvion.js';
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

  let body = null;
  const raw = await request.text();
  if (raw.length <= MAX_BODY) { try { body = JSON.parse(raw); } catch { body = null; } }
  if (!body || typeof body.doc !== 'object' || !body.doc) return json({ error: 'bad request' }, 400, extra);

  // Keep the Falvion sign-in itself current (refresh token rotation, a fresh access token), and notice a revoked one.
  const r = await checkSession(cfg, s, { access: true });
  if (r.kind === 'ended') return json({ configured: true, signed_in: false, ended: true }, 200, { ...extra, ...(token ? {} : { 'set-cookie': cookie(SESSION_COOKIE, '', 0) }) });

  const now = Date.now();
  const headers = { ...extra };
  const out = { configured: true, signed_in: true, sync: false };
  const persist = async () => {
    if (!r.session) return;
    if (token) out.token = await seal(cfg.sessionSecret, 'native', { ...r.session, exp: Math.floor(now / 1000) + NATIVE_DAYS * 86400 });
    else {
      const left = Math.max(60, r.session.exp - Math.floor(now / 1000));
      headers['set-cookie'] = cookie(SESSION_COOKIE, await seal(cfg.sessionSecret, 'session', r.session), Math.min(left, SESSION_DAYS * 86400));
    }
  };
  if (!r.access) { await persist(); return json({ ...out, stale: true }, 200, headers); } // Falvion busy: try again later

  try {
    const mine = cleanSettings(body.doc, now);
    for (let attempt = 0; attempt < 3; attempt++) {
      const g = await appData(cfg, r.access, 'GET');
      if (g.status === 404 || g.status === 405 || g.status === 501 || g.status === 403) { await persist(); return json(out, 200, headers); } // Falvion hasn't shipped it (yet)
      if (g.status !== 200 || !g.data) { await persist(); return json({ ...out, stale: true }, 200, headers); }
      const stored = g.data.data && typeof g.data.data === 'object' ? g.data.data : null;
      const theirs = cleanSettings(stored || {}, now);
      const merged = cleanSettings(mergeSettings(theirs, mine), now);
      if (JSON.stringify(merged) !== JSON.stringify(theirs) || !stored) {
        const p = await appData(cfg, r.access, 'PUT', { data: { v: 1, ...merged } }, g.data.version ?? 0);
        if (p.status === 409 || p.status === 412) continue; // another device saved in between: read again and merge again
        if (p.status < 200 || p.status >= 300) { await persist(); return json({ ...out, stale: true }, 200, headers); }
      }
      await persist();
      return json({ ...out, sync: true, doc: merged }, 200, headers);
    }
  } catch { /* Falvion unreachable */ }
  await persist();
  return json({ ...out, stale: true }, 200, headers);
}
