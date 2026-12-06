// node tools/cloudlists-test.mjs : two devices sync lists through the account's merge (what web/functions/auth/sync.js does)
import assert from 'node:assert/strict';
import { pack, unpack } from '../ui/js/cloudlists.js';
import { merge } from '../ui/js/syncmerge.js';
const T = 1_700_000_000_000;
const sub = (p, t, added) => ({ id: p + t, p, t, cat: 'artist', added, seenId: 5, latestId: 9, thumbs: ['x'], newCount: 4, checked: T, err: '' });
const board = (id, posts = []) => ({ id, name: id, kind: 'pins', hue: 1, created: T, updated: T, posts: posts.map(([i, t]) => ({ provider: 'e6', id: i, pinnedAt: t, tags: ['big'], desc: 'long' })) });
const dev = (o) => ({ v: 1, boards: [], subs: [], library: [], folders: [], tagLinks: [], reading: {}, tomb: { b: {}, bp: {}, s: {}, t: {}, l: {}, f: {}, tc: 0 }, ...o });
let cloud = null; // what the server stores (compact)
const server = (mine) => { cloud = pack(merge(unpack(cloud), unpack(mine))); return cloud; };

const A = dev({ subs: [sub('e6', 'bob', T), sub('fa', 'carol', T + 1)], boards: [board('pins', [[1, T], [2, T + 5]])], library: [{ id: 'l1', p: 'e6', pid: 3, name: 'Comic', kind: 'comic', added: T, count: 20, seenCount: 20, cover: 'c', checked: T }] });
server(pack(A));
const B = dev({ subs: [sub('e6', 'dave', T + 2)], boards: [board('pins', [[9, T + 9]]), board('mine', [[4, T]])] });
const out = server(pack(B));
assert.equal(out.subs.length, 3);
assert.deepEqual(Object.keys(out.subs[0]).sort(), ['added', 'cat', 'id', 'p', 't']);
assert.deepEqual(out.pins.pins.map((x) => x[1]).sort(), [1, 2, 9]);
assert.equal(out.library[0].name, 'Comic');
assert.ok(JSON.stringify(out).length < 1500, 'tiny');
// a removal on B sticks when A syncs again
const B2 = dev({ ...B, subs: [], tomb: { ...B.tomb, s: { 'e6:bob': T + 100 } } });
const after = server(pack(B2));
assert.ok(!after.subs.some((f) => f.t === 'bob'));
const afterA = server(pack(A)); // A still has bob, but the deletion is newer than its add
assert.ok(!afterA.subs.some((f) => f.t === 'bob') && afterA.subs.some((f) => f.t === 'carol'));
// removing a pin
const A3 = dev({ ...A, boards: [board('pins', [[1, T]])], tomb: { ...A.tomb, bp: { 'pins|e6:2': T + 200 } } });
assert.deepEqual(server(pack(A3)).pins.pins.map((x) => x[1]).sort(), [1, 9]);
console.log('cloudlists ok', JSON.stringify(cloud).length, 'bytes');
