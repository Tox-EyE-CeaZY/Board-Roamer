/**
 * Merging two copies of the synced settings (theme, accent, reading and viewer choices, blacklist, ...). Pure functions with no imports
 * and no browser APIs: the phone and computer sync (syncmerge.js), the page's account sync (cloudsync.js) and the account's server
 * (web/functions/auth/sync.js) all use this one rule: the newest change to each setting wins, setting by setting, so a change on one
 * device never wipes out a different change made on another. Merging twice, or in either order, lands on the same result.
 */
const num = (n) => (typeof n === 'number' && isFinite(n) ? n : 0);

/** Stable text form, so two documents can be compared. */
export function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
export function mergeSettings(a, b) {
  const settings = {}, settingsT = {};
  const keys = new Set([...Object.keys(a.settings || {}), ...Object.keys(b.settings || {})]);
  for (const k of keys) {
    const ta = num((a.settingsT || {})[k]), tb = num((b.settingsT || {})[k]);
    const ha = k in (a.settings || {}), hb = k in (b.settings || {});
    let pick;
    if (ha && !hb) pick = a;
    else if (hb && !ha) pick = b;
    else if (ta !== tb) pick = ta > tb ? a : b;
    else pick = canon(a.settings[k]) >= canon(b.settings[k]) ? a : b; // a tie: any fixed choice
    settings[k] = pick.settings[k];
    settingsT[k] = Math.max(ta, tb);
  }
  return { settings, settingsT };
}


/** What the account's server keeps: only plain settings (letters/digits names), a sane size, and no change dated in the future
 *  (a device with a wrong clock must not be able to win every merge forever). Returns {settings, settingsT}. */
export function cleanSettings(doc, now = Date.now(), { maxKeys = 120, maxBytes = 300000 } = {}) {
  const settings = {}, settingsT = {};
  const src = doc && typeof doc.settings === 'object' && doc.settings ? doc.settings : {};
  const times = doc && typeof doc.settingsT === 'object' && doc.settingsT ? doc.settingsT : {};
  let bytes = 0, n = 0;
  for (const k of Object.keys(src)) {
    if (!/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(k) || src[k] === undefined || n >= maxKeys) continue;
    const len = JSON.stringify(src[k]).length;
    if (bytes + len > maxBytes) continue;
    bytes += len; n++;
    settings[k] = src[k];
    settingsT[k] = Math.min(num(times[k]), now + 5 * 60 * 1000);
  }
  return { settings, settingsT };
}
