/**
 * The lists that follow a person to their other devices through their Falvion account: follows (and the Fur Affinity watch list, which
 * is follows on "fa"), boards and saved searches, pins, saved pools and comics (the library), folders, tag links, reading place.
 * Only the stored list itself travels: names, tags, ids and the time each was added. No pictures, no cached post details, no counts of
 * what's new (each device finds those itself). That keeps the whole thing tiny. A pin travels as just {site, id, pinned-at}; the device
 * that receives it fetches the post once and keeps it locally (hydratePins).
 * Pure functions here (no browser APIs) so the account server can use them too: pack() makes the compact form, unpack() turns it back
 * into the shape syncmerge.js merges. Merging itself is syncmerge.merge: per item, with tombstones, newest wins.
 */
const BOARD_DROP = new Set(['posts', 'cover', 'seenId', 'latestId', 'newCount', 'checked', 'err', 'latestAt', 'thumbs']);
const SUB_KEEP = ['id', 'p', 't', 'cat', 'added'];
const LIB_KEEP = ['id', 'p', 'pid', 'name', 'kind', 'added', 'count', 'folder', 'folderT', 'updated'];
const READ_KEEP = ['i', 'at', 'total', 'name', 'pool', 'prov', 'kind', 'ts'];
const pick = (o, keys) => { const r = {}; for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') r[k] = o[k]; return r; };

/** snapshot (syncData.snapshot() or a merged document) -> compact lists. */
export function pack(s) {
  const pins = {};
  const boards = [];
  for (const b of s.boards || []) {
    const o = {};
    for (const k of Object.keys(b)) if (!BOARD_DROP.has(k) && b[k] !== undefined) o[k] = b[k];
    boards.push(o);
    if (b.kind === 'pins' && (b.posts || []).length) pins[b.id] = b.posts.map((p) => [p.provider, p.id, p.pinnedAt || 0]);
  }
  const reading = {};
  for (const k of Object.keys(s.reading || {})) reading[k] = pick(s.reading[k], READ_KEEP);
  return {
    v: 1, boards, pins,
    subs: (s.subs || []).map((f) => pick(f, SUB_KEEP)),
    library: (s.library || []).map((f) => pick(f, LIB_KEEP)),
    folders: s.folders || [], tagLinks: s.tagLinks || [], reading, tomb: s.tomb || {},
  };
}

/** compact lists -> the shape syncmerge.merge reads. Pins come back as stubs ({provider, id, pinnedAt, _stub}). */
export function unpack(l) {
  l = l && typeof l === 'object' ? l : {};
  const pins = l.pins || {};
  return {
    v: 1,
    boards: (l.boards || []).map((b) => (b.kind === 'pins' ? { ...b, posts: (pins[b.id] || []).map(([provider, id, pinnedAt]) => ({ provider, id, pinnedAt, _stub: 1 })) } : b)),
    subs: (l.subs || []).map((f) => ({ seenId: 0, latestId: 0, latestAt: null, thumbs: [], newCount: 0, checked: 0, err: '', ...f })),
    library: (l.library || []).map((f) => ({ cover: '', seenCount: 0, checked: 0, err: '', ...f, count: f.count || 0 })),
    folders: l.folders || [], tagLinks: l.tagLinks || [], reading: l.reading || {}, tomb: l.tomb || {},
  };
}

/** Is this a pin that so far only has its id? */
export const isStub = (p) => !!p && p._stub === 1;
