// /auth/falvion/login?return_to=#/roam[&silent=1]  Starts Sign in with Falvion: makes state, nonce and a PKCE pair, keeps them in a
// short-lived encrypted cookie, and sends the browser to Falvion. silent=1 asks Falvion not to show anything (prompt=none): it comes
// straight back, signed in if the person is signed in to Falvion, otherwise with "no".
// The native apps' /auth/native/start uses startFlow too, with `native` set (see callback.js).
import { config, seal, randomText, sha256b64url, safeReturn, cookie, redirect, FLOW_COOKIE } from '../../../lib/falvion.js';

/** native: { c: the app's PKCE challenge, s: the app's state, t: where to return to } or null. */
export async function startFlow(cfg, { silent = false, ret = '', native = null } = {}) {
  const state = randomText(24), nonce = randomText(24), verifier = randomText(48);
  const flow = await seal(cfg.sessionSecret, 'flow', {
    s: state, n: nonce, v: verifier, r: ret, q: silent ? 1 : 0,
    ...(native ? { nc: native.c, ns: native.s, nt: native.t } : {}),
    exp: Math.floor(Date.now() / 1000) + 600,
  });
  const q = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: 'code', scope: 'identity',
    state, nonce, code_challenge: await sha256b64url(verifier), code_challenge_method: 'S256',
  });
  if (silent) q.set('prompt', 'none');
  return redirect(`${cfg.falvion}/api/oauth2/authorize?${q}`, [cookie(FLOW_COOKIE, flow, 600)]);
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const ret = safeReturn(url.searchParams.get('return_to'));
  const cfg = config(request, env);
  if (!cfg) return redirect('/?falvion=not_configured' + ret);
  return startFlow(cfg, { silent: url.searchParams.get('silent') === '1', ret });
}
