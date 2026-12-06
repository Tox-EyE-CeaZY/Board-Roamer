/**
 * Turns a release body (the pull request description) into the three groups the "What's new" popup shows:
 * Major Work, Small New Things, Bug Fixes. Pure text in, plain data out (no DOM), so tools/notes-test.mjs can run it in Node.
 *
 * Write pull requests with the headings "## Major Work", "## Small New Things" and "## Bug Fixes" (bullets under each).
 * Older descriptions without them still work: the title becomes one item, filed as a fix when it reads like one, as Major
 * Work for an x.y.0 / x.0.0 release and as a small new thing otherwise.
 */
export const GROUPS = [
  { id: 'major', label: 'Major Work' },
  { id: 'small', label: 'Small New Things' },
  { id: 'fixes', label: 'Bug Fixes' },
];

const HEAD = [
  ['major', /\b(major|big|headline|highlights?|main)\b/i],
  ['small', /\b(small|minor|new things?|also new|smaller|extras?|tweaks?|improvements?)\b/i],
  ['fixes', /\b(bug ?fix(es)?|fix(es|ed)?|bugs?)\b/i],
  ['skip', /\b(not tested|tested?|testing|tests?|notes?|risks?|screenshots?|how to|checklist|android)\b/i],
];
const FIXISH = /\b(fix(es|ed)?|bug|crash(es)?|broken|no longer|wrong|stuck|missing|regression|failed)\b/i;

const clean = (s) => String(s || '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
const shorten = (s, n = 240) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);
const noVer = (s) => s.replace(/\s*\(v?\d+\.\d+\.\d+\)\s*$/, '').trim();

/** @returns {{major: string[], small: string[], fixes: string[]}} */
export function parseNotes(body, version = '') {
  const out = { major: [], small: [], fixes: [] };
  let t = String(body || '').replace(/\r/g, '').split('<!-- end-of-changes -->')[0].replace(/<!--[\s\S]*?-->/g, '');
  t = t.split(/\n{2,}/).filter((p) => !/^Android: Android or Play Protect/.test(p.trim())).join('\n\n');
  const lines = t.split('\n');
  let cat = null, title = '', seenHead = false, plain = [], para = [];
  const flush = () => {
    const text = clean(para.join(' '));
    para = [];
    if (!text) return;
    if (cat === 'skip' || /^(none|n\/a|nothing|no changes?)\.?$/i.test(text)) return;
    (cat ? out[cat] : plain).push(shorten(text));
  };
  for (const raw of lines) {
    const line = raw.trim();
    const hd = /^#{1,6}\s+(.*)$/.exec(line);
    if (hd) {
      flush();
      const name = hd[1];
      const hit = HEAD.find(([, re]) => re.test(name));
      if (hit) cat = hit[0];
      else if (!seenHead && !title) { title = clean(name); cat = null; } // the PR title line
      else cat = null;
      seenHead = true;
      continue;
    }
    if (!line) { flush(); continue; }
    if (/^[-*•]\s+/.test(line)) { flush(); para.push(line.replace(/^[-*•]\s+/, '')); flush(); continue; }
    if (/^---+$/.test(line)) { flush(); continue; }
    para.push(line);
  }
  flush();
  if (!out.major.length && !out.small.length && !out.fixes.length) {
    // an older, free-form description: file the title (and the first thing it says) under one group
    const head = noVer(title);
    const first = plain[0] && clean(plain[0]) !== head ? plain[0] : '';
    const text = [head, first].filter(Boolean).join(': ');
    if (text) {
      const [a, b] = (String(version).match(/\d+/g) || []).map(Number);
      const g = FIXISH.test(head) ? 'fixes' : (b === 0 || a === undefined ? 'major' : 'small');
      out[g].push(shorten(head && first ? `${head}. ${first}` : text));
    }
  } else if (plain.length) {
    out.small.push(...plain);
  }
  return out;
}

/** Merge several releases (newest first) into one {major, small, fixes}, each item remembering its version. */
export function mergeNotes(releases) {
  const out = { major: [], small: [], fixes: [] };
  for (const r of releases) {
    const n = parseNotes(r.body, r.version);
    for (const g of GROUPS) for (const text of n[g.id]) out[g.id].push({ text, version: r.version });
  }
  return out;
}
