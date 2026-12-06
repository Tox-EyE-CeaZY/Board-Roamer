// Sign in with Falvion, server side (Cloudflare Pages Functions). Falvion is the login; Board Roamer only learns who you are.
// See claude/falvion-login.md. Flow: /auth/falvion/login -> Falvion -> /auth/falvion/callback -> session cookie.
// /auth/me reads (and every 10 minutes re-checks) the session, /auth/logout ends it.
//
// Settings (Cloudflare Pages > board-roamer-app > Settings > Variables and Secrets):
//   FALVION_CLIENT_SECRET  secret, from Falvion's admin panel (Sign in with Falvion: apps)
//   BR_SESSION_SECRET      secret, any long random text (encrypts the session cookie)
//   FALVION_URL            optional, default https://rp.falvion.net
//   FALVION_CLIENT_ID      optional, default board-roamer
//   BR_PUBLIC_URL          optional, default the address the request came in on
// Without the two secrets the feature is simply off: /auth/me says configured:false and the app hides the button.

export const SESSION_COOKIE = '__Host-br_session';
export const FLOW_COOKIE = '__Host-br_oauth';
export const SESSION_DAYS = 30;
export const RECHECK_MS = 10 * 60 * 1000;

export function config(request, env) {
  if (!env || !env.FALVION_CLIENT_SECRET || !env.BR_SESSION_SECRET || String(env.BR_SESSION_SECRET).length < 32) return null;
  const origin = new URL(request.url).origin;
  const pub = String(env.BR_PUBLIC_URL || origin).replace(/\/+$/, '');
  return {
    falvion: String(env.FALVION_URL || 'https://rp.falvion.net').replace(/\/+$/, ''),
    clientId: String(env.FALVION_CLIENT_ID || 'board-roamer'),
    clientSecret: String(env.FALVION_CLIENT_SECRET),
    sessionSecret: String(env.BR_SESSION_SECRET),
    redirectUri: pub + '/auth/falvion/callback',
    origin: pub,
  };
}

const te = new TextEncoder();
const td = new TextDecoder();

export function b64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(str) {
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
export const randomText = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
export async function sha256b64url(text) { return b64url(await crypto.subtle.digest('SHA-256', te.encode(text))); }

async function key(secret, purpose) {
  const raw = await crypto.subtle.digest('SHA-256', te.encode(purpose + '|' + secret));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** Encrypt + authenticate a small JSON object for a cookie (AES-GCM; the purpose is bound into the key and the data). */
export async function seal(secret, purpose, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(purpose) }, await key(secret, purpose), te.encode(JSON.stringify(obj)));
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv); out.set(new Uint8Array(ct), 12);
  return b64url(out);
}

/** The object back, or null when missing, tampered with, from another purpose, or past its exp (seconds). */
export async function open(secret, purpose, value) {
  if (!value || value.length > 4000) return null;
  try {
    const raw = unb64url(value);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: te.encode(purpose) }, await key(secret, purpose), raw.slice(12));
    const obj = JSON.parse(td.decode(pt));
    if (!obj || typeof obj !== 'object' || !(obj.exp > Date.now() / 1000)) return null;
    return obj;
  } catch { return null; }
}

export function readCookie(request, name) {
  const h = request.headers.get('cookie') || '';
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function cookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

/** Same length, constant time. */
export function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Only an in-app route ("#/roam?..."), never another address. */
export function safeReturn(raw) {
  const s = String(raw || '');
  return /^#\/[^\s\\]{0,900}$/.test(s) ? s : '';
}

export const noStore = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };

export function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...noStore, ...extra } });
}

export function redirect(location, cookies = []) {
  const h = new Headers({ location, ...noStore });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(null, { status: 302, headers: h });
}

/** POST a form to Falvion's token or revoke endpoint with this site's client secret. */
export async function falvionPost(cfg, path, fields) {
  const body = new URLSearchParams({ ...fields, client_id: cfg.clientId, client_secret: cfg.clientSecret });
  const r = await fetch(cfg.falvion + path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', 'user-agent': 'BoardRoamerWeb/1.0' }, body });
  let data = {};
  try { data = await r.json(); } catch { /* empty */ }
  return { ok: r.ok, status: r.status, data };
}

export async function falvionUser(cfg, accessToken) {
  const r = await fetch(cfg.falvion + '/api/oauth2/userinfo', { headers: { authorization: 'Bearer ' + accessToken, accept: 'application/json', 'user-agent': 'BoardRoamerWeb/1.0' } });
  if (!r.ok) return null;
  const u = await r.json().catch(() => null);
  return u && u.sub ? u : null;
}

/** What goes in the session cookie (no email, nothing Board Roamer doesn't show). */
export function sessionFrom(user, refreshToken, old = null) {
  const now = Math.floor(Date.now() / 1000);
  return {
    sub: String(user.sub), u: String(user.username || ''), d: String(user.display_name || user.username || ''),
    a: user.avatar_url || null, p: user.profile_url || null, adult: user.adult === true,
    b: user.banner_url || null, pr: user.pronouns ? String(user.pronouns).slice(0, 60) : null,
    tc: /^#[0-9a-fA-F]{6}$/.test(user.theme_color || '') ? user.theme_color : null,
    rt: refreshToken, chk: Date.now(), iat: old ? old.iat : now, exp: old ? old.exp : now + SESSION_DAYS * 86400,
  };
}

export const publicUser = (s) => ({ id: s.sub, username: s.u, display_name: s.d, avatar_url: s.a, profile_url: s.p, adult: !!s.adult,
  banner_url: s.b || null, pronouns: s.pr || null, theme_color: s.tc || null });
