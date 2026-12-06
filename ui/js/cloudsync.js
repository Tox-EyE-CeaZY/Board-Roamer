// Keeps the synced settings (theme, accent, viewer/reader choices, blacklist, ...) in step across the devices signed in to the same
// Falvion account, whatever they are: the web app, Windows, Android. Everything stays stored on the device too; this only sends the
// same settings the phone/computer sync already treats as "follow you" (SYNC_KEYS in store.js), never logins or per-device layout.
//
// No side overwrites the other: each round sends this device's copy, the server merges it with the stored one setting by setting
// (the newest change to each wins, settingsmerge.js), and the merged copy comes back and is applied here. Changing the theme on one
// device while changing the blacklist on another keeps both. When to sync: right after signing in, at start, a few seconds after a
// setting changes, when the app comes back to the front, and every few minutes while it is open.
import { S, on, settingsDoc, applySettings } from './store.js';
import { falvionState, onFalvion, accountCall } from './falvion.js';
import { mergeSettings } from './settingsmerge.js';

const EVERY = 5 * 60 * 1000;
let state = { phase: 'off', last: 0, msg: '' };
const listeners = new Set();
let running = null, applying = false, timer = 0, started = false, backoff = 0;

export const cloudStatus = () => state;
export function onCloud(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function report(next) { state = { ...state, ...next }; listeners.forEach((fn) => { try { fn(state); } catch { /* a closed panel */ } }); }

const active = () => !!falvionState().user && S('cloudSync') !== false;

/** One round trip. Resolves true when it reached the server. */
export function syncCloud() {
  if (running) return running;
  if (!active()) return Promise.resolve(false);
  running = (async () => {
    report({ phase: 'syncing', msg: 'Syncing…' });
    try {
      const local = settingsDoc();
      const { status, d } = await accountCall('/auth/sync', { doc: local });
      if (status === 401 || !d.signed_in) { report({ phase: 'off', msg: '' }); return false; }
      if (d.stale) throw new Error('busy');
      if (d.sync === false) { backoff = Date.now() + 30 * 60_000; report({ phase: 'unavailable', msg: 'Not syncing yet: this isn’t available on your account yet. Your settings stay on this device.' }); return false; }
      if (!d.doc) throw new Error('bad answer');
      // merge again here so a change made while the request was out is not lost, then take the result
      const merged = mergeSettings(settingsDoc(), d.doc);
      applying = true;
      try { applySettings(merged); } finally { applying = false; }
      report({ phase: 'idle', last: Date.now(), msg: '' });
      return true;
    } catch {
      backoff = Date.now() + 60_000;
      report({ phase: 'error', msg: 'Couldn’t reach your account. Will try again.' });
      return false;
    } finally { running = null; }
  })();
  return running;
}

function soon(ms = 6000) {
  clearTimeout(timer);
  if (!active() || applying) return;
  timer = setTimeout(() => { if (Date.now() >= backoff) syncCloud(); else soon(backoff - Date.now() + 100); }, ms);
}

/** Called once at start. */
export function startCloudSync() {
  if (started) return;
  started = true;
  on('settings', (e) => { if (!applying && (e.detail?.key !== 'cloudSync' || S('cloudSync') !== false)) soon(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && active() && Date.now() - state.last > 30_000) soon(500); });
  let was = !!falvionState().user;
  onFalvion((st) => { const now = !!st.user; if (now && !was) soon(300); was = now; if (!now) report({ phase: 'off', msg: '' }); });
  setInterval(() => { if (active() && !document.hidden && Date.now() - state.last > EVERY) soon(100); }, 60_000);
  if (active()) soon(2500);
}
