// Checks ui/js/notes.js (the "What's new" popup parser). Run: node tools/notes-test.mjs
import assert from 'node:assert/strict';
import { parseNotes, mergeNotes } from '../ui/js/notes.js';

const tagged = `## 30 colour themes (3.4.0)

## Major Work
- 30 colour themes in Settings
- **Light** and high contrast variants

## Small New Things
- Theme names in the picker

## Bug Fixes
- Fixed the toast covering the **Undo** button

## Not tested in the running app
Reasoned from code.

<!-- pr:77 -->
<!-- end-of-changes -->

Android: Android or Play Protect may warn.`;
let n = parseNotes(tagged, '3.4.0');
assert.deepEqual(n.major, ['30 colour themes in Settings', 'Light and high contrast variants']);
assert.deepEqual(n.small, ['Theme names in the picker']);
assert.deepEqual(n.fixes, ['Fixed the toast covering the Undo button']);

const legacyFix = `## Fur Affinity Following: Back from an artist keeps your scroll position (3.4.1)\n\n## What\nOpening an artist and pressing Back returned to the top. Added fa to KEEP_SCROLL.\n\n## Not tested in the running app\nReasoned.\n\n<!-- pr:78 -->\n<!-- end-of-changes -->`;
n = parseNotes(legacyFix, '3.4.1');
assert.equal(n.fixes.length, 0); // "keeps your scroll position" is not fix-worded: small
assert.equal(n.small.length, 1);
assert.match(n.small[0], /^Fur Affinity Following: Back from an artist keeps your scroll position\./);

n = parseNotes('## Fix crash when opening a pool (3.2.5)\n\nIt crashed.', '3.2.5');
assert.equal(n.fixes.length, 1);
n = parseNotes('## Sync over the network (3.0.0)\n\n## What\nPhone and PC sync.', '3.0.0');
assert.equal(n.major.length, 1);
assert.deepEqual(parseNotes('', '1.0.0'), { major: [], small: [], fixes: [] });

const m = mergeNotes([{ version: '3.4.1', body: legacyFix }, { version: '3.4.0', body: tagged }]);
assert.equal(m.major[0].version, '3.4.0');
assert.equal(m.small[0].version, '3.4.1');
console.log('notes-test: ok');
