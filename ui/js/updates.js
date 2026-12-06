/**
 * Updates from GitHub releases. The page asks the GitHub API what the newest release is; the shell that hosts the page
 * does the install (desktop: replace the program and restart; Android: hand the APK to the system installer).
 */
import { S, emit } from './store.js';
import { isAndroid, native, isWeb } from './platform.js';
import { REPO, RELEASES_URL, isNewer } from './version.js';
import { GROUPS, mergeNotes, parseNotes } from './notes.js';
import { h } from './util.js';
import { dialog } from './ui.js';

const KEY = 'br1:update';
const EVERY = 6 * 3600 * 1000;

let app = null; // {version, os, arch}
let state = { checking: false, installing: false, progress: 0, latest: null, checked: 0, error: '' };
try { state = { ...state, ...JSON.parse(localStorage.getItem(KEY) || '{}'), checking: false, installing: false, progress: 0 }; } catch { /* first run */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ latest: state.latest, checked: state.checked })); } catch { /* full */ } };

const listeners = new Set();
const push = (patch) => { state = { ...state, ...patch }; listeners.forEach((fn) => fn(getUpdateState())); };
export const onUpdate = (fn) => (listeners.add(fn), fn(getUpdateState()), () => listeners.delete(fn));

export async function appInfo() {
  if (app) return app;
  if (isAndroid()) {
    const i = native.info();
    app = { version: i.version || '0.0.0', os: 'android', arch: '' };
  } else {
    try { app = await (await fetch('/update/info')).json(); } catch { app = { version: '0.0.0', os: 'unknown', arch: '' }; }
  }
  return app;
}

/** What is available, relative to what is running. */
export function getUpdateState() {
  const cur = app?.version;
  return { ...state, current: cur, os: app?.os, arch: app?.arch, available: !!(state.latest && cur && isNewer(state.latest.version, cur)) };
}

/** The changelog of a release as plain text: Major Work, Small New Things, Bug Fixes, each with its bullets (empty groups left out). */
export function releaseNotes(body, max = 1600, version = '') {
  const n = parseNotes(body, version);
  let t = GROUPS.filter((g) => n[g.id].length).map((g) => `${g.label}\n${n[g.id].map((x) => '• ' + x).join('\n')}`).join('\n\n');
  return t.length > max ? t.slice(0, max).replace(/\s+\S*$/, '') + '…' : t;
}

const toRelease = (j) => ({ version: String(j.tag_name || '').replace(/^v/i, ''), name: j.name || j.tag_name, notes: releaseNotes(j.body, 1600, String(j.tag_name || '').replace(/^v/i, '')), body: j.body || '', url: j.html_url || RELEASES_URL, published: j.published_at });

let recent = null; // newest releases with their notes, for "What's new" and "All releases"
/** The newest releases (with changelogs), newest first. Cached for the session unless forced. */
export async function fetchReleases({ force = false } = {}) {
  if (recent && !force) return recent;
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=15`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(res.status === 403 ? 'GitHub is limiting requests right now. Try again in a while' : `GitHub answered ${res.status}`);
  recent = (await res.json()).filter((j) => !j.draft && !j.prerelease).map(toRelease);
  return recent;
}

/** Ask GitHub for the newest release. */
export async function checkForUpdate({ force = false } = {}) {
  await appInfo();
  if (state.checking) return getUpdateState();
  if (!force && Date.now() - state.checked < EVERY) return getUpdateState();
  push({ checking: true, error: '' });
  if (isWeb()) return checkWebUpdate();
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (res.status === 404) throw new Error('No release has been published yet');
    if (!res.ok) throw new Error(res.status === 403 ? 'GitHub is limiting requests right now. Try again in a while' : `GitHub answered ${res.status}`);
    const j = await res.json();
    const wanted = assetName();
    const asset = (j.assets || []).find((a) => a.name === wanted);
    state.latest = { version: String(j.tag_name || '').replace(/^v/i, ''), name: j.name || j.tag_name, notes: releaseNotes(j.body), url: j.html_url || RELEASES_URL, published: j.published_at, asset: asset ? asset.browser_download_url : null, size: asset ? asset.size : 0 };
    state.checked = Date.now();
    save();
    push({ checking: false });
  } catch (e) {
    push({ checking: false, error: /Failed to fetch|NetworkError/i.test(e.message) ? 'Could not reach GitHub. Check your connection' : e.message });
  }
  return getUpdateState();
}

/** The web app has no download: the newest deploy is on the site itself (/version.json, written by the build). */
async function checkWebUpdate() {
  try {
    const res = await fetch('/version.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('Could not check the site for a newer version');
    const { version } = await res.json();
    let rel = null;
    try { rel = (await fetchReleases()).find((r) => r.version === version) || null; } catch { /* the notes are a nicety */ }
    state.latest = { version, name: rel?.name || version, notes: rel?.notes || '', url: rel?.url || RELEASES_URL, published: rel?.published || null, asset: null };
    state.checked = Date.now();
    save();
    push({ checking: false });
  } catch (e) {
    push({ checking: false, error: /Failed to fetch|NetworkError/i.test(e.message) ? 'Could not reach the site. Check your connection' : e.message });
  }
  return getUpdateState();
}

/** Web: drop the service worker and its caches, then reload so the newest deploy loads (also inside the installed app). */
export async function reloadForUpdate() {
  push({ installing: true, error: '' });
  try { sessionStorage.setItem('br1:webReload', String(state.latest?.version || '')); } catch { /* ignore */ }
  try { for (const r of await navigator.serviceWorker?.getRegistrations?.() || []) await r.unregister(); } catch { /* ignore */ }
  try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* ignore */ }
  location.reload();
}

/** The file in the release that matches this device. */
export function assetName() {
  if (!app) return '';
  if (app.os === 'android') return 'BoardRoamer.apk';
  return `board-roamer-${app.os}-${app.arch}${app.os === 'windows' ? '.exe' : ''}`;
}

/** Download and install. Desktop restarts itself; Android opens the system installer. */
export async function installUpdate() {
  const u = getUpdateState();
  if (!u.available) return;
  if (isWeb()) return reloadForUpdate();
  if (!u.latest.asset) {
    push({ error: `This release has no ${assetName()} file yet. Open the release page to download it by hand.` });
    return;
  }
  push({ installing: true, progress: 0, error: '' });
  try {
    if (isAndroid()) {
      window.__updProgress = (p) => push({ progress: p });
      const r = await native.installUpdate(u.latest.asset);
      if (r.status === 'permission') push({ error: 'Allow “Install unknown apps” for Board Roamer on the screen that just opened, then come back and tap Update again.' });
      push({ installing: false, progress: 0 });
    } else {
      const res = await fetch('/update/apply', { method: 'POST', body: JSON.stringify({ url: u.latest.asset }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || j.error) throw new Error(j.error || 'The update failed');
      emit('toast', { msg: 'Updated. Restarting…', ms: 4000 });
      // the app closes and the new version opens on its own; if it does not, say so
      setTimeout(() => push({ installing: false, error: 'The app should have restarted. Close it and open it again to finish the update.' }), 20000);
    }
  } catch (e) {
    push({ installing: false, progress: 0, error: e.message });
  }
}

/** Quietly check at start (and now and then), and nudge once when something newer exists. */
export function startAutoUpdateCheck(openSettings) {
  if (isWeb()) return startWebUpdateWatch();
  const run = async () => {
    if (S('autoUpdate') === false) return;
    const was = getUpdateState().latest?.version;
    const u = await checkForUpdate();
    if (u.available && u.latest.version !== was && u.latest.version !== localStorage.getItem('br1:updNudged')) {
      try { localStorage.setItem('br1:updNudged', u.latest.version); } catch { /* ignore */ }
      emit('toast', { msg: `Board Roamer ${u.latest.version} is available`, ms: 9000, action: { label: 'See update', run: () => openSettings('updates') } });
    }
  };
  setTimeout(run, 9000);
  setInterval(() => !document.hidden && run(), EVERY);
}

/* ---------------------------------------------------------------- what's new */
const SEEN = 'br1:whatsNewSeen';
const MAX_RELEASES = 5, MAX_ITEMS = 8;

/**
 * After an update, show what changed once: Major Work, then Small New Things, then Bug Fixes, covering every release since
 * the version last seen (up to five). A fresh install shows nothing; it just remembers the version. If GitHub can't be
 * reached the popup waits for the next start.
 */
export function startWhatsNew(openSettings) {
  const run = async () => {
    if (S('whatsNew') === false) return;
    const cur = (await appInfo()).version;
    if (!cur || cur === '0.0.0') return;
    let seen = null;
    try { seen = localStorage.getItem(SEEN); } catch { return; }
    const remember = () => { try { localStorage.setItem(SEEN, cur); } catch { /* ignore */ } };
    if (seen === cur) return;
    if (seen == null && !S('homeAsked')) return remember(); // brand new install: nothing is "new" yet
    let list;
    try { list = await fetchReleases(); } catch { return; } // try again next start
    const news = list.filter((r) => !isNewer(r.version, cur) && (seen == null ? r.version === cur : isNewer(r.version, seen))).slice(0, MAX_RELEASES);
    remember();
    const merged = mergeNotes(news);
    if (!GROUPS.some((g) => merged[g.id].length)) return;
    const many = news.length > 1;
    const body = h('div', { class: 'wn' }, GROUPS.filter((g) => merged[g.id].length).map((g) => {
      const items = merged[g.id];
      return h('section', { class: 'wn-g ' + g.id },
        h('h4', {}, g.label),
        h('ul', {}, items.slice(0, MAX_ITEMS).map((it) => h('li', {}, many ? h('small', {}, it.version) : null, it.text)),
          items.length > MAX_ITEMS ? h('li', { class: 'more' }, `…and ${items.length - MAX_ITEMS} more in All releases`) : null));
    }));
    const r = await dialog({ title: `What’s new in ${cur}`, body, wide: true, actions: [{ label: 'All releases', value: 'all' }, { label: 'Got it', value: 'ok', cls: 'primary' }] });
    if (r === 'all') openSettings('updates');
  };
  setTimeout(() => run().catch(() => {}), 2500);
}

/** Web: look for a newer deploy at start (and reload at once, before anything is open), then on return to the app and every 30 minutes (ask first). */
function startWebUpdateWatch() {
  let first = true, asked = '';
  const run = async () => {
    await appInfo();
    const u = await checkForUpdate({ force: true });
    if (!u.available) return;
    const v = u.latest.version;
    let tried = null;
    try { tried = sessionStorage.getItem('br1:webReload'); } catch { /* ignore */ }
    if (tried === v) return; // already reloaded for this one and still behind: don't loop
    if (first) return reloadForUpdate();
    if (asked !== v) {
      asked = v;
      emit('toast', { msg: `Board Roamer ${v} is available`, ms: 20000, action: { label: 'Reload', run: () => reloadForUpdate() } });
    }
  };
  run().catch(() => {}).finally(() => { first = false; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) run().catch(() => {}); });
  setInterval(() => !document.hidden && run().catch(() => {}), 30 * 60 * 1000);
}
