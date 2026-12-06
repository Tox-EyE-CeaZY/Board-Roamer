// Sign in with Falvion, page side. Optional: Board Roamer works the same without it.
// Web: the server half is web/functions/auth/ (see claude/falvion-login.md) and the session is a cookie.
// Desktop and Android: they go through the same server (/auth/native/*, see "Native apps" in the notes) and keep a token of their own.
// This file keeps a copy of who is signed in for painting,
// turns the ?falvion=<result> the callback leaves into a message, and does the automatic sign-in: when someone is already signed in
// to Falvion in this browser, a quick silent trip to Falvion signs them in here with no click. That trip happens at most once per
// browser session, not again for 6 hours after Falvion said "not signed in", and never after the person signed out here.
import { isWeb, isAndroid, native } from './platform.js';
import { toast, dialog } from './ui.js';
import { h } from './util.js';
import { openExternal } from './actions.js';

const K_USER = 'br1:falvionUser';      // the last /auth/me user, for painting before it answers
const K_CONF = 'br1:falvionConf';      // '1' when the site has Falvion sign-in set up (lets web-shell.js try silently before the app paints)
const K_OFF = 'br1:falvionOff';        // '1' after Sign out, or when automatic sign-in is turned off
const K_NO = 'br1:falvionNoAt';        // when a silent try last came back "not signed in"
const K_TRIED = 'br1:falvionTried';    // sessionStorage: a silent try already happened in this browser session
const K_TOK = 'br1:falvionTok';        // native apps: the long-lived sign-in token from /auth/native/exchange
const K_PEND = 'br1:falvionPend';      // native apps: a sign-in in the browser that hasn't come back yet {v: verifier, s: state, at}
const BACKOFF_MS = 6 * 3600 * 1000;
const BROKER = (() => { try { return localStorage.getItem('br1:falvionBroker') || 'https://board.roamerapp.falvion.net'; } catch { return 'https://board.roamerapp.falvion.net'; } })();

const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const listeners = new Set();
let state = { configured: ls.get(K_CONF) === '1', user: (() => { try { return JSON.parse(ls.get(K_USER) || 'null'); } catch { return null; } })() };

export const falvionState = () => state;
export function onFalvion(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = () => listeners.forEach((fn) => { try { fn(state); } catch { /* a closed panel */ } });
function setState(next) {
  state = { ...state, ...next };
  ls.set(K_USER, state.user ? JSON.stringify(state.user) : null);
  ls.set(K_CONF, state.configured ? '1' : null);
  emit();
}

/** Desktop and Android sign in through the web app's server instead of its cookie. */
export const falvionNative = () => !isWeb();

export const autoSignIn = () => ls.get(K_OFF) !== '1';
export function setAutoSignIn(on) { ls.set(K_OFF, on ? null : '1'); }

const here = () => (location.hash && location.hash.startsWith('#/') ? location.hash : '');
export function signIn() {
  if (falvionNative()) return nativeSignIn();
  setAutoSignIn(true);
  location.assign('/auth/falvion/login?return_to=' + encodeURIComponent(here()));
}
function silentSignIn() {
  try { sessionStorage.setItem(K_TRIED, '1'); } catch { /* private mode */ }
  location.replace('/auth/falvion/login?silent=1&return_to=' + encodeURIComponent(here()));
}
function maySilent() {
  if (!state.configured || !autoSignIn()) return false;
  try { if (sessionStorage.getItem(K_TRIED)) return false; } catch { return false; }
  return Date.now() - Number(ls.get(K_NO) || 0) > BACKOFF_MS;
}

export async function signOut() {
  if (falvionNative()) return nativeSignOut();
  setAutoSignIn(false); // otherwise the silent sign-in would sign them straight back in
  try { await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' }); } catch { /* offline: the cookie stays until next time */ }
  setState({ user: null });
  toast('Signed out of Board Roamer. You are still signed in to Falvion.', { ms: 4200 });
}

export async function refreshFalvion() {
  if (falvionNative()) return nativeRefresh();
  let d;
  try {
    const r = await fetch('/auth/me', { credentials: 'same-origin', cache: 'no-store' });
    d = await r.json();
  } catch { return state; }
  setState({ configured: !!d.configured, user: d.signed_in ? d.user : null });
  if (d.ended) toast('Your Falvion sign-in ended. Sign in again in Settings if you like.', { ms: 4200 });
  return state;
}

const MESSAGES = {
  adults_only: ['Board Roamer sign-in is only for Falvion accounts that are 18 or older.', 'err'],
  error: ['Signing in with Falvion didn’t work. Try again from Settings.', 'err'],
  expired: ['That sign-in took too long. Try again from Settings.', 'err'],
  not_configured: ['Signing in with Falvion isn’t set up on this site yet.', 'err'],
};

/* ------------------------------------------------------------------ desktop and Android */
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomText = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (t) => b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function broker(path, { token, body } = {}) {
  const r = await fetch(BROKER + path, {
    method: path === '/auth/native/status' ? 'GET' : 'POST',
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined, cache: 'no-store',
  });
  let d = {};
  try { d = await r.json(); } catch { /* empty */ }
  return { status: r.status, ok: r.ok, d };
}

async function nativeRefresh() {
  const token = ls.get(K_TOK);
  try {
    if (!token) {
      const { d } = await broker('/auth/native/status');
      setState({ configured: !!d.configured, user: null });
      return state;
    }
    const { status, d } = await broker('/auth/native/me', { token });
    if (d.signed_in) { if (d.token) ls.set(K_TOK, d.token); setState({ configured: true, user: d.user }); }
    else if (d.ended || status === 401) {
      ls.set(K_TOK, null); setState({ configured: !!d.configured || state.configured, user: null });
      toast('Your Falvion sign-in ended. Sign in again in Settings if you like.', { ms: 4200 });
    }
  } catch { /* offline: keep what is saved */ }
  return state;
}

async function nativeSignOut() {
  const token = ls.get(K_TOK);
  ls.set(K_TOK, null); ls.set(K_PEND, null);
  setState({ user: null });
  if (token) { try { await broker('/auth/native/logout', { token }); } catch { /* offline: the token is already gone from this device */ } }
  toast('Signed out of Board Roamer. You are still signed in to Falvion.', { ms: 4200 });
}

/** POST to the account's server as the signed-in person (web: the cookie; desktop/Android: the Bearer token, replaced when the server
 *  hands back a fresh one). Resolves {status, d}; a 401 means this sign-in is gone, so the saved state is refreshed. Used by cloudsync.js. */
export async function accountCall(path, body) {
  let res;
  if (falvionNative()) {
    const token = ls.get(K_TOK);
    if (!token) return { status: 401, d: { signed_in: false } };
    res = await broker(path, { token, body });
    if (res.d && res.d.token) ls.set(K_TOK, res.d.token);
  } else {
    const r = await fetch(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    let d = {};
    try { d = await r.json(); } catch { /* empty */ }
    res = { status: r.status, ok: r.ok, d };
  }
  if (res.status === 401 || (res.d && res.d.ended)) refreshFalvion().catch(() => {});
  return res;
}

/** What the browser brought back ({state, ticket, error}), or {}. Desktop: the app's local server; Android: the shell. */
async function returned() {
  try {
    if (isAndroid()) return native.falvionPending();
    const r = await fetch('/falvion/pending', { cache: 'no-store' });
    return await r.json();
  } catch { return {}; }
}

const NATIVE_MESSAGES = {
  adults_only: 'Board Roamer sign-in is only for Falvion accounts that are 18 or older.',
  denied: 'Sign-in was cancelled.',
  not_configured: 'Signing in with Falvion isn’t set up yet.',
  expired: 'That sign-in took too long. Try again.',
};

/** Redeem a ticket the browser brought back. true when signed in. */
async function finishNative(r) {
  const pend = (() => { try { return JSON.parse(ls.get(K_PEND) || 'null'); } catch { return null; } })();
  if (!pend || !r.state || r.state !== pend.s) return false; // not ours (or stale): ignore
  ls.set(K_PEND, null);
  if (r.error || !r.ticket) { toast(NATIVE_MESSAGES[r.error] || 'Signing in with Falvion didn’t work. Try again from Settings.', { kind: 'err', ms: 5200 }); return true; }
  try {
    const { ok, d } = await broker('/auth/native/exchange', { body: { ticket: r.ticket, verifier: pend.v } });
    if (!ok || !d.token) throw new Error('exchange');
    ls.set(K_TOK, d.token);
    setState({ configured: true, user: d.user });
    toast(`Signed in with Falvion as ${d.user.display_name}`, { ms: 3200 });
  } catch { toast('Signing in with Falvion didn’t work. Check your connection and try again.', { kind: 'err', ms: 5200 }); }
  return true;
}

let waiting = false;
/** The person tapped Sign in: send the system browser to Falvion (through our server) and wait in a dialog until it comes back. */
async function nativeSignIn() {
  if (waiting) return;
  const verifier = randomText(48), st = randomText(18);
  const to = isAndroid() ? 'boardroamer://auth' : location.origin + '/falvion/return';
  const url = `${BROKER}/auth/native/start?${new URLSearchParams({ c: await sha256(verifier), s: st, to })}`;
  ls.set(K_PEND, JSON.stringify({ v: verifier, s: st, at: Date.now() }));
  await returned(); // drop anything left over from before
  waiting = true;
  let open = true;
  const again = h('button', { class: 'btn', onclick: () => openExternal(url, true) }, 'Open the browser again');
  const dlg = dialog({
    title: 'Sign in with Falvion',
    body: h('div', {}, h('p', { class: 'dlg-text' }, 'Finish signing in in your browser, then come back here. This closes by itself when you are signed in.'), h('div', { class: 'row-btns' }, again)),
    actions: [{ label: 'Cancel', value: null }],
  }).then(() => { open = false; });
  openExternal(url, true);
  const deadline = Date.now() + 5 * 60 * 1000;
  while (open && Date.now() < deadline) {
    await sleep(1000);
    const r = await returned();
    if (r && r.state && await finishNative(r)) break;
  }
  waiting = false;
  if (open) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); // close the dialog
  else ls.set(K_PEND, null); // cancelled
  await dlg;
}

/** Called once at start. */
export async function startFalvion() {
  if (falvionNative()) {
    // Android can be reopened by the link from the browser after the system closed it: finish that sign-in
    const r = await returned();
    if (r && r.state) await finishNative(r);
    await nativeRefresh();
    return;
  }
  const result = window.__BR_FALVION_RESULT__ || '';
  if (result === 'silent_no') ls.set(K_NO, String(Date.now()));
  if (result === 'not_configured') setState({ configured: false });
  await refreshFalvion();
  if (result === 'ok' && state.user) toast(`Signed in with Falvion as ${state.user.display_name}`, { ms: 3200 });
  else if (MESSAGES[result]) toast(MESSAGES[result][0], { kind: MESSAGES[result][1], ms: 5200 });
  if (!state.user && !result && maySilent()) silentSignIn();
}

const safeUrl = (u) => (typeof u === 'string' && /^https:\/\/[^\s"'()]+$/.test(u) ? u : null);
const accent = (u) => (/^#[0-9a-fA-F]{6}$/.test(u?.theme_color || '') ? u.theme_color : null);

/** The person's picture: their avatar, or their first letter. */
export function falvionAvatar(user, size = 44) {
  const ring = accent(user) || 'var(--accent)';
  const style = `width:${size}px;height:${size}px;border-radius:50%;flex:none;box-shadow:0 0 0 ${Math.max(2, size / 24)}px ${ring};object-fit:cover;background:var(--bg)`;
  const src = safeUrl(user?.avatar_url);
  if (src) return h('img', { src, alt: '', referrerpolicy: 'no-referrer', style, onerror: (e) => e.target.replaceWith(falvionAvatar({ ...user, avatar_url: null }, size)) });
  return h('span', { style: style + `;display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:${Math.round(size * 0.42)}px;color:${ring}` }, (user?.display_name || '?').slice(0, 1).toUpperCase());
}

/** The Falvion profile card: banner, picture, name, @username and pronouns, in their accent colour. */
export function falvionCard(user) {
  // A copy saved before the profile details were known (no banner field at all) is still loading: a plain neutral card, not a
  // finished-looking one in the wrong colours.
  const loading = !('banner_url' in user);
  const tc = loading ? '' : accent(user);
  const banner = safeUrl(user.banner_url);
  const bg = loading ? 'var(--line)' : banner ? `url("${banner}") center/cover no-repeat` : `linear-gradient(135deg, ${tc || 'var(--accent)'} 0%, transparent 120%)`;
  return h('div', { class: 'falv-card', style: `border:1px solid ${tc || 'var(--line)'};border-radius:12px;overflow:hidden;margin:10px 0 14px;background:var(--bg2, rgba(255,255,255,.03))` },
    h('div', { style: `height:120px;background:${bg};opacity:${loading ? 0.25 : banner ? 1 : 0.55}` }),
    h('div', { style: 'display:flex;align-items:flex-start;gap:14px;padding:0 16px 14px;margin-top:-38px' },
      falvionAvatar(user, 76),
      h('div', { style: 'display:flex;flex-direction:column;min-width:0;padding-top:44px' },
        h('b', { style: `font-size:19px;line-height:1.2;${tc ? 'color:' + tc : ''};overflow:hidden;text-overflow:ellipsis` }, user.display_name || user.username),
        h('small', { style: 'opacity:.75' }, '@' + user.username + (user.pronouns ? ' · ' + user.pronouns : '')))));
}
