// /auth/falvion/callback  Where Falvion sends the browser back. Checks state against the flow cookie, swaps the code for tokens on this
// server (client secret + PKCE verifier), checks the nonce, reads who it is, and sets the encrypted session cookie. The page then gets
// /?falvion=<result>#<where they were>, which the app turns into a message.
import { config, open, seal, readCookie, cookie, redirect, sameText, falvionPost, falvionUser, sessionFrom, nativeBack, SESSION_COOKIE, FLOW_COOKIE, SESSION_DAYS, TICKET_SECONDS } from '../../../lib/falvion.js';

export async function onRequestGet({ request, env }) {
  const cfg = config(request, env);
  if (!cfg) return redirect('/?falvion=not_configured');
  const url = new URL(request.url);
  const flow = await open(cfg.sessionSecret, 'flow', readCookie(request, FLOW_COOKIE));
  const clear = cookie(FLOW_COOKIE, '', 0);
  if (!flow) return redirect('/?falvion=expired', [clear]);
  // A native app started this (/auth/native/start): the answer goes back to the app, not to a page here, and no cookie is set.
  const back = (result, extra = []) => {
    if (flow.nt) {
      const r = nativeBack(flow.nt, flow.ns, result === 'ok' ? { ticket: extra } : { error: result });
      r.headers.append('set-cookie', clear);
      return r;
    }
    return redirect(`/?falvion=${result}${flow.r || ''}`, [clear, ...extra]);
  };
  if (!sameText(url.searchParams.get('state') || '', flow.s)) return back('error');
  const iss = url.searchParams.get('iss');
  if (iss && iss.replace(/\/+$/, '') !== cfg.falvion) return back('error');
  const err = url.searchParams.get('error');
  if (err) {
    const why = url.searchParams.get('error_description') || '';
    if (err === 'access_denied' && /18/.test(why)) return back('adults_only');
    if (flow.q) return back('silent_no');
    return back(err === 'access_denied' ? 'denied' : 'error');
  }
  const code = url.searchParams.get('code') || '';
  if (!code) return back('error');
  let tok;
  try { tok = await falvionPost(cfg, '/api/oauth2/token', { grant_type: 'authorization_code', code, code_verifier: flow.v, redirect_uri: cfg.redirectUri }); } catch { return back('error'); }
  if (!tok.ok || !tok.data.access_token || !sameText(tok.data.nonce || '', flow.n)) return back('error');
  let user;
  try { user = await falvionUser(cfg, tok.data.access_token); } catch { user = null; }
  if (!user || (tok.data.user_id && String(tok.data.user_id) !== String(user.sub))) return back('error');
  const sess = sessionFrom(user, tok.data.refresh_token, null, tok.data);
  if (flow.nt) return back('ok', await seal(cfg.sessionSecret, 'ticket', { sess, c: flow.nc, exp: Math.floor(Date.now() / 1000) + TICKET_SECONDS }));
  const session = await seal(cfg.sessionSecret, 'session', sess);
  return back(flow.q ? 'ok_silent' : 'ok', [cookie(SESSION_COOKIE, session, SESSION_DAYS * 86400)]);
}
