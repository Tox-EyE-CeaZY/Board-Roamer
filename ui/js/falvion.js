// Sign in with Falvion, page side (web build only). Optional: Board Roamer works the same without it.
// The server half is web/functions/auth/ (see claude/falvion-login.md). This file keeps a copy of who is signed in for painting,
// turns the ?falvion=<result> the callback leaves into a message, and does the automatic sign-in: when someone is already signed in
// to Falvion in this browser, a quick silent trip to Falvion signs them in here with no click. That trip happens at most once per
// browser session, not again for 6 hours after Falvion said "not signed in", and never after the person signed out here.
import { isWeb } from './platform.js';
import { toast } from './ui.js';

const K_USER = 'br1:falvionUser';      // the last /auth/me user, for painting before it answers
const K_CONF = 'br1:falvionConf';      // '1' when the site has Falvion sign-in set up (lets web-shell.js try silently before the app paints)
const K_OFF = 'br1:falvionOff';        // '1' after Sign out, or when automatic sign-in is turned off
const K_NO = 'br1:falvionNoAt';        // when a silent try last came back "not signed in"
const K_TRIED = 'br1:falvionTried';    // sessionStorage: a silent try already happened in this browser session
const BACKOFF_MS = 6 * 3600 * 1000;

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

export const autoSignIn = () => ls.get(K_OFF) !== '1';
export function setAutoSignIn(on) { ls.set(K_OFF, on ? null : '1'); }

const here = () => (location.hash && location.hash.startsWith('#/') ? location.hash : '');
export function signIn() {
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
  setAutoSignIn(false); // otherwise the silent sign-in would sign them straight back in
  try { await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' }); } catch { /* offline: the cookie stays until next time */ }
  setState({ user: null });
  toast('Signed out of Board Roamer. You are still signed in to Falvion.', { ms: 4200 });
}

export async function refreshFalvion() {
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

/** Called once at start (web only). */
export async function startFalvion() {
  if (!isWeb()) return;
  const result = window.__BR_FALVION_RESULT__ || '';
  if (result === 'silent_no') ls.set(K_NO, String(Date.now()));
  if (result === 'not_configured') setState({ configured: false });
  await refreshFalvion();
  if (result === 'ok' && state.user) toast(`Signed in with Falvion as ${state.user.display_name}`, { ms: 3200 });
  else if (MESSAGES[result]) toast(MESSAGES[result][0], { kind: MESSAGES[result][1], ms: 5200 });
  if (!state.user && !result && maySilent()) silentSignIn();
}
