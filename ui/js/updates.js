/**
 * Updates from GitHub releases. The page asks the GitHub API what the newest release is; the shell that hosts the page
 * does the install (desktop: replace the program and restart; Android: hand the APK to the system installer).
 */
import { S, emit } from './store.js';
import { isAndroid, native, isWeb } from './platform.js';
import { REPO, RELEASES_URL, isNewer } from './version.js';
import { GROUPS, mergeNotes } from './notes.js';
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

/** The changelog part of a release body: what the pull request said, without the boilerplate or markdown noise. */
export function releaseNotes(body, max = 1600) {
  let t = String(body || '').replace(/\r/g, '').split('<!-- end-of-changes -->')[0];
  t = t.replace(/<!--[\s\S]*?-->/g, '').split(/\n{2,}/).filter((p) => !/^Android: Android or Play Protect/.test(p.trim())).join('\n\n');
  t = t.replace(/^#+\s*/gm, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/^\s*[-*]\s+/gm, '• ').replace(/\n{3,}/g, '\n\n').trim();
  return t.length > max ? t.slice(0, max).replace(/\s+\S*$/, '') + '…' : t;
}

const toRelease = (j) => ({ version: String(j.tag_name || '').replace(/^v/i, ''), name: j.name || j.tag_name, notes: releaseNotes(j.body), body: j.body || '', url: j.html_url || RELEASES_URL, published: j.published_at });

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
  if (isWeb()) return; // the web app is always the newest version: reload to update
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
