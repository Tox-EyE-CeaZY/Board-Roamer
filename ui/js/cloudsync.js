// Keeps the synced settings (theme, accent, viewer/reader choices, blacklist, ...) in step across the devices signed in to the same
// Falvion account, whatever they are: the web app, Windows, Android. Everything stays stored on the device too; this only sends the
// same settings the phone/computer sync already treats as "follow you" (SYNC_KEYS in store.js), never logins or per-device layout.
//
// No side overwrites the other: each round sends this device's copy, the server merges it with the stored one setting by setting
// (the newest change to each wins, settingsmerge.js), and the merged copy comes back and is applied here. Changing the theme on one
// device while changing the blacklist on another keeps both. When to sync: right after signing in, at start, a few seconds after a
// setting changes, when the app comes back to the front, and every few minutes while it is open.
import { S, on, settingsDoc, applySettings, syncData, boards, postKey } from './store.js';
import { getProvider } from './providers.js';
import { merge } from './syncmerge.js';
import { pack, unpack, isStub } from './cloudlists.js';
import { falvionState, onFalvion, accountCall } from './falvion.js';
import { mergeSettings, canon } from './settingsmerge.js';

const EVERY = 5 * 60 * 1000;
let state = { phase: 'off', last: 0, msg: '' };
const listeners = new Set();
let lastLists = null; // the lists the account last sent (pins in it may still need fetching)
let running = null, applying = false, timer = 0, started = false, backoff = 0, lastSig = '';
const failedPins = new Set(); // pins whose post could not be fetched this session (deleted on the site, or the site is down)
const REASONS = {
  not_allowed: 'Falvion hasn’t switched on synced app data for Board Roamer yet (the owner has to turn on “May store app data” for the app). Nothing is lost; your lists stay on this device.',
  not_available: 'Falvion’s synced app data isn’t available yet. Your lists stay on this device until it is.',
  too_big: 'Your lists are too big for one synced document (256 KB). Tell Maven; nothing was lost.',
};
const signature = () => canon({ s: settingsDoc(), l: pack(syncData.snapshot()) });

export const cloudStatus = () => state;
export function onCloud(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function report(next) { state = { ...state, ...next }; listeners.forEach((fn) => { try { fn(state); } catch { /* a closed panel */ } }); }

const active = () => !!falvionState().user && S('cloudSync') !== false;

/** Merge the account's lists into this device's: per item, deletions stick, nothing here is lost. */
function takeLists(lists) {
  const local = syncData.snapshot();
  const had = new Set(local.library.map((f) => f.p + ':' + f.pid));
  const res = merge(local, unpack(lists));
  // a pool or comic that arrives from another device starts "all caught up": only pages added later count as new
  res.library = res.library.map((f) => (had.has(f.p + ':' + f.pid) ? f : { ...f, seenCount: f.count || 0 }));
  // pins that so far are only ids wait here until fetched; the rest go in now
  for (const b of res.boards) if (b.kind === 'pins') b.posts = b.posts.filter((p) => !isStub(p));
  if (canon(res) === canon(local)) return;
  syncData.apply(res);
}

/** Fetch the posts of pins that arrived as ids, a few per round, and put them on their boards. */
let hydrating = false;
async function hydratePins() {
  if (hydrating) return;
  hydrating = true;
  try {
    const want = [];
    const theirs = lastLists ? unpack(lastLists).boards : [];
    for (const b of theirs) if (b.kind === 'pins' && boards.get(b.id)) for (const p of b.posts) if (!boards.has(b.id, postKey(p)) && !failedPins.has(postKey(p)) && !(p.provider === 'fa' && window.__BR_WEB__)) want.push([b.id, p]);
    for (const [bid, p] of want.slice(0, 60)) {
      try {
        const post = await getProvider(p.provider).post(p.id);
        if (post) boards.addPinned(bid, post, p.pinnedAt);
        else failedPins.add(postKey(p));
      } catch { failedPins.add(postKey(p)); }
    }
    if (want.length > 60) soon(3000);
  } finally { hydrating = false; }
}

/** One round trip. Resolves true when it reached the server. */
export function syncCloud() {
  if (running) return running;
  if (!active()) return Promise.resolve(false);
  running = (async () => {
    report({ phase: 'syncing', msg: 'Syncing…' });
    try {
      const sig = signature();
      const { status, d } = await accountCall('/auth/sync', { doc: settingsDoc(), lists: pack(syncData.snapshot()) });
      if (status === 401 || !d.signed_in) { report({ phase: 'off', msg: '' }); return false; }
      if (d.stale) throw new Error('busy');
      if (d.reason || d.sync === false) { backoff = Date.now() + (d.reason === 'too_big' ? 10 : 30) * 60_000; report({ phase: 'unavailable', msg: REASONS[d.reason] || REASONS.not_available }); return false; }
      if (!d.doc) throw new Error('bad answer');
      // merge again here so a change made while the request was out is not lost, then take the result
      const merged = mergeSettings(settingsDoc(), d.doc);
      applying = true;
      try {
        applySettings(merged);
        if (d.lists) takeLists(d.lists);
      } finally { applying = false; }
      lastSig = signature();
      if (d.lists) { lastLists = d.lists; hydratePins().catch(() => {}); }
      report({ phase: 'idle', last: Date.now(), msg: '', errors: 0 });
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
  // any change to the lists: sync a few seconds later (only if something that travels actually changed)
  for (const ev of ['boards', 'subs', 'library', 'folders', 'reading']) on(ev, () => { if (!applying && active() && signature() !== lastSig) soon(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && active() && Date.now() - state.last > 30_000) soon(500); });
  let was = !!falvionState().user;
  onFalvion((st) => { const now = !!st.user; if (now && !was) soon(300); was = now; if (!now) report({ phase: 'off', msg: '' }); });
  setInterval(() => { if (active() && !document.hidden && Date.now() - state.last > EVERY) soon(100); }, 60_000);
  if (active()) soon(2500);
}
