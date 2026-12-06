import { copyText, pretty } from './util.js';
import { S, setS, boards, postKey, tagc, emit } from './store.js';
import { getProvider } from './providers.js';
import { toast, promptText } from './ui.js';
import { downloadMany, openExternal, savePost } from './actions.js';
import { isAndroid, native, isBrowserTab, downloadsName } from './platform.js';
import { faUrl, faLink } from './fa.js';

/**
 * Context-menu builders shared by the gallery, viewer, filmstrip, boards, pools and follows views.
 * The app wires its navigation functions into `M` once at start-up.
 */
export const M = {
  tagAction: () => {}, // (tag, 'only'|'add'|'exclude', provId)
  openTab: () => {}, // (hash)
  tabsOn: () => false,
  roamHash: () => '', // (terms, filters, provId) -> route for a search
  toggleStar: () => {},
  toggleFollow: () => {},
  isStarred: () => false,
  isFollowing: () => false,
  enterPool: () => {},
  openPoolPage: () => {},
  readPool: () => {},
  poolInfo: async () => null, // (provId, id) -> pool
  poolInLibrary: () => false, // (provId, id)
  toggleLibPool: () => {}, // (provId, pool, post)
  pin: () => {}, // (posts, x, y)
  share: () => {},
  go: () => {}, // (hash) open a route inside the app
};

export function boardSub(posts) {
  const list = boards.pins();
  return [
    ...list.map((b) => {
      const have = posts.filter((p) => boards.has(b.id, postKey(p))).length;
      return {
        label: `${b.name}  ·  ${b.posts.length}`, checked: have === posts.length,
        run: () => {
          if (have === posts.length) (boards.removePosts(b.id, posts.map(postKey)), toast(`Removed from ${b.name}`));
          else toast(`Pinned ${boards.add(b.id, posts)} to ${b.name}`);
          emit('pins-changed');
        },
      };
    }),
    list.length && { sep: true },
    {
      label: 'New board…', icon: 'plus',
      run: async () => {
        const n = await promptText('Name your board', '', 'e.g. Wallpapers, To read, Reference…');
        if (!n) return;
        const b = boards.create(n, 'pins');
        toast(`Pinned ${boards.add(b.id, posts)} to “${b.name}”`);
        emit('pins-changed');
      },
    },
  ];
}

export function blacklistAdd(rule) {
  const list = S('blacklist') || [];
  if (list.includes(rule)) return toast('Already on your blacklist', { ms: 1400 });
  setS('blacklist', [...list, rule]);
  toast(`Blacklisted “${pretty(rule)}”`, { ms: 1800 });
}

/** Right-click on a post (tile, filmstrip thumb, viewer picture). */
export function postMenu(post, { gallery, open, viewer } = {}) {
  if (!post) return [];
  const prov = getProvider(post.provider);
  const sel = gallery?.selectMode && gallery.sel.size > 1 && gallery.sel.has(postKey(post)) ? gallery.selected() : null;
  const items = [];
  if (sel) {
    items.push(
      { header: `${sel.length} selected` },
      { label: `Pin ${sel.length} to board`, icon: 'pin', sub: boardSub(sel) },
      { label: `Download ${sel.length}`, icon: 'download', run: () => downloadMany(sel) },
      { label: 'Clear selection', icon: 'close', run: () => gallery.clearSel() },
      { sep: true },
    );
  }
  if (open) items.push({ label: 'Open', icon: 'eye', kbd: 'Enter', run: open });
  items.push(
    isBrowserTab() && post.provider !== 'fa' && { label: 'Open in new browser tab', icon: 'plus', run: () => M.openTab(`#/roam?p=${post.provider}&post=${post.id}`) },
    { label: 'Open on site', icon: 'external', kbd: 'O', run: () => openExternal(post.url) },
    { label: 'Copy post link', icon: 'link', kbd: 'C', run: () => (copyText(post.url), toast('Post link copied', { ms: 1200 })) },
    { label: 'Share link…', icon: 'share', run: () => M.share(post) },
    isAndroid() && { label: 'Share image…', icon: 'share', run: () => native.shareFile(post.sample || post.full, `${post.provider}_${post.id}.${post.ext}`) },
    { label: 'Copy image address', icon: 'copy', run: () => (copyText(post.full), toast('Image address copied', { ms: 1200 })) },
    { label: 'Copy tags', icon: 'tag', run: () => (copyText(Object.values(post.tags).flat().join(' ')), toast('Tags copied', { ms: 1200 })) },
    { sep: true },
    { label: 'Save to Downloads', icon: 'download', kbd: 'S', run: () => (viewer?.download ? viewer.download() : savePost(post).then(() => toast('Saved to ' + downloadsName(), { ms: 2200 })).catch((e) => toast(e.message, { kind: 'err' }))) },
    { label: 'Pin to board', icon: 'pin', kbd: 'B', sub: boardSub([post]) },
  );
  if (prov.fav && viewer) items.push({ label: post.faved ? 'Remove favorite' : 'Favorite', icon: 'heart', kbd: 'V', run: () => viewer.toggleFav() });
  items.push({ sep: true });
  for (const a of post.artists.slice(0, 3)) {
    const fol = M.isFollowing(a, post.provider);
    items.push(
      { label: `More from ${pretty(a)}`, icon: 'user', run: () => (post.provider === 'fa' ? M.go(`#/fa/user/${encodeURIComponent(a)}`) : M.tagAction(a, 'only', post.provider)) },
      { label: fol ? `Unfollow ${pretty(a)}` : `Follow ${pretty(a)}`, icon: fol ? 'bellOn' : 'bell', run: () => M.toggleFollow(a, post.provider) },
    );
  }
  const rel = [];
  if (post.parent) rel.push({ label: `Parent  #${post.parent}`, icon: 'up', run: () => M.tagAction('parent:' + post.parent, 'only', post.provider) });
  if (post.children?.length || post.hasChildren) rel.push({ label: 'Children', icon: 'down', run: () => M.tagAction('parent:' + post.id, 'only', post.provider) });
  for (const id of post.pools || []) {
    const pi = M.poolInfo(post.provider, id).catch(() => null);
    rel.push({
      label: `Pool #${id}`, icon: post.isComic ? 'book' : 'pool',
      labelP: pi.then((pl) => pl && `${pl.name} (${pl.count})`),
      get sub() {
        const inLib = M.poolInLibrary(post.provider, id);
        return [
          { label: inLib ? 'Remove from library' : 'Add to library', icon: 'folder', run: () => pi.then((pl) => pl && M.toggleLibPool(post.provider, pl, post)) },
          { sep: true },
          { label: 'Browse pool', icon: 'pool', run: () => M.openPoolPage(id, post.provider) },
          { label: 'Step through in viewer', icon: 'eye', run: () => M.enterPool(id, post.id, post.provider) },
          post.isComic && { label: 'Read as comic', icon: 'book', run: () => M.readPool(id, post.id, post.provider) },
        ];
      },
    });
  }
  if (rel.length) items.push({ sep: true }, ...rel);
  if (post.artists[0]) {
    items.push({ sep: true }, { label: `Blacklist ${pretty(post.artists[0])}`, icon: 'cloak', danger: true, run: () => blacklistAdd(post.artists[0]) });
  }
  return items;
}

/** Right-click on a Fur Affinity artist: hero, follow cards, people lists, shouts, user icons in descriptions. */
export function faUserMenu(name, { page = true } = {}) {
  if (!name) return [];
  const fol = M.isFollowing(name, 'fa');
  const to = (t) => () => M.go(`#/fa/user/${encodeURIComponent(name)}` + (t ? `?t=${t}` : ''));
  return [
    { header: pretty(name) },
    page && { label: 'Open page', icon: 'user', run: to('') },
    M.tabsOn() && { label: 'Open in new tab', icon: 'plus', run: () => M.openTab(`#/fa/user/${encodeURIComponent(name)}`, pretty(name)) },
    page && { label: 'Gallery', icon: 'grid', run: to('gallery') },
    page && { label: 'Scraps', icon: 'grid', run: to('scraps') },
    page && { label: 'Favorites', icon: 'heart', run: to('favs') },
    { sep: true },
    { label: fol ? 'Unfollow' : 'Follow', icon: fol ? 'bellOn' : 'bell', run: () => M.toggleFollow(name, 'fa') },
    { sep: true },
    { label: 'Open on Fur Affinity', icon: 'external', run: () => openExternal(faUrl.user(name)) },
    { label: 'Copy profile link', icon: 'link', run: () => (copyText(faUrl.user(name)), toast('Profile link copied', { ms: 1200 })) },
    { label: 'Copy name', icon: 'copy', run: () => (copyText(name), toast('Copied', { ms: 900 })) },
    { sep: true },
    { label: `Blacklist ${pretty(name)}`, icon: 'cloak', danger: true, run: () => blacklistAdd(name) },
  ];
}

/** Right-click on a link in a description, bio or comment. `nav(hash)` opens in-app targets. */
export function linkMenu(url, nav) {
  if (!url) return [];
  const l = faLink(url);
  return [
    l && { label: 'Open here', icon: 'eye', run: () => (nav || M.go)(l.hash) },
    { label: 'Open in browser', icon: 'external', run: () => openExternal(url) },
    { label: 'Copy link', icon: 'link', run: () => (copyText(url), toast('Link copied', { ms: 1200 })) },
  ];
}

/** Right-click on a tag (viewer list, search chip, dossier). */
export function tagMenu(tag, cat, provId) {
  if (!tag) return [];
  const prov = getProvider(provId);
  const artist = cat === 'artist' || tagc.get(prov.id, tag)?.cat === 'artist';
  const meta = tag.includes(':');
  if (prov.id === 'fa') {
    if (artist) return faUserMenu(tag);
    return [
      { header: pretty(tag) },
      { label: 'Find in Fur Affinity here', icon: 'search', run: () => M.tagAction(tag, 'only', 'fa') },
      { label: 'Search on Fur Affinity', icon: 'external', run: () => openExternal(faUrl.search(tag.replace(/_/g, ' '))) },
      { label: 'Copy tag', icon: 'copy', run: () => (copyText(tag), toast('Copied', { ms: 900 })) },
      { sep: true },
      { label: 'Add to blacklist', icon: 'cloak', danger: true, run: () => blacklistAdd(tag) },
    ];
  }
  const on = artist ? M.isFollowing(tag, provId) : M.isStarred(tag, provId);
  return [
    { header: pretty(tag) },
    { label: 'Search only this', icon: 'search', run: () => M.tagAction(tag, 'only', provId) },
    M.tabsOn() && { label: 'Search in new tab', icon: 'plus', run: () => M.openTab(M.roamHash([{ t: tag, op: '+' }], {}, provId), pretty(tag)) },
    { label: 'Add to search', icon: 'plus', run: () => M.tagAction(tag, 'add', provId) },
    { label: 'Exclude from search', icon: 'minus', run: () => M.tagAction(tag, 'exclude', provId) },
    !meta && { sep: true },
    !meta && (artist
      ? { label: on ? 'Unfollow artist' : 'Follow artist', icon: on ? 'bellOn' : 'bell', run: () => M.toggleFollow(tag, provId) }
      : { label: on ? 'Unstar' : 'Star this tag', icon: 'star', run: () => M.toggleStar(tag, provId) }),
    { sep: true },
    { label: 'Copy tag', icon: 'copy', run: () => (copyText(tag), toast('Copied', { ms: 900 })) },
    !meta && { label: `Open “${pretty(tag)}” on site`, icon: 'external', run: () => openExternal(`${prov.web}/wiki_pages/show_or_new?title=${encodeURIComponent(tag)}`) },
    !meta && { sep: true },
    !meta && { label: 'Add to blacklist', icon: 'cloak', danger: true, run: () => blacklistAdd(tag) },
  ];
}
