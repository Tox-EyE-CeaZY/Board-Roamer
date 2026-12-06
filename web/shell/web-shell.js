/*
 * Board Roamer for the web. The UI in ui/ is the same code the desktop and Android apps run; those talk to a local server (src/main.rs)
 * or the Android shell. This script stands in for them in a browser, and runs before the app starts:
 *
 *   - marks the page as the web build (platform.js reads window.__BR_WEB__)
 *   - turns addresses like /roam?tags=fox%20-sketch (the landing page's search) into the app's own #/roam?p=e621&q=fox -sketch
 *   - answers the app's local-server calls: API requests go straight to the sites when they allow it (the person's own connection),
 *     otherwise through /relay; saving a picture becomes a browser download (or the share sheet on iPhone and iPad); things that only
 *     exist on a computer (Fur Affinity, Local folders, QR sync, background tray) answer "not available"
 *   - registers the service worker (installable app, works offline for the app shell)
 */
(() => {
  'use strict';
  window.__BR_WEB__ = true;
  window.__BR_VERSION__ = '@@VERSION@@';
  const realFetch = window.fetch.bind(window);
  const enc = encodeURIComponent;

  /* ---------------------------------------------------------------- Sign in with Falvion (ui/js/falvion.js) */
  // The callback comes back as /?falvion=<result>#<route>; keep the result for the app before the address is tidied below.
  try {
    const u = new URL(location.href);
    const res = u.searchParams.get('falvion');
    if (res && /^[a-z_]{1,20}$/.test(res)) window.__BR_FALVION_RESULT__ = res;
    // Automatic sign-in before the app paints, when this browser has seen sign-in set up and nobody is signed in here yet.
    // Same rules as falvion.js maySilent(): once a browser session, 6 hours after a "no", never after Sign out.
    const ls = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
    if (!res && ls('br1:falvionConf') === '1' && !ls('br1:falvionUser') && ls('br1:falvionOff') !== '1'
      && Date.now() - Number(ls('br1:falvionNoAt') || 0) > 6 * 3600 * 1000 && !sessionStorage.getItem('br1:falvionTried')) {
      sessionStorage.setItem('br1:falvionTried', '1');
      const ret = location.hash.startsWith('#/') ? location.hash : '';
      location.replace('/auth/falvion/login?silent=1&return_to=' + encodeURIComponent(ret));
    }
  } catch { /* storage blocked: no automatic sign-in */ }

  /* ---------------------------------------------------------------- deep links */
  try {
    const u = new URL(location.href);
    const view = u.pathname.replace(/^\/+|\/+$/g, '').replace(/^index\.html$/, '').split('/')[0];
    const tags = (u.searchParams.get('tags') || '').trim().replace(/\s+/g, ' ');
    if ((view || tags) && !location.hash.slice(1).replace(/^\//, '')) {
      const known = ['feed', 'roam', 'boards', 'follows', 'pools', 'trail'];
      const v = known.includes(view) ? view : tags ? 'roam' : '';
      const p = new URLSearchParams();
      if (v === 'roam') { p.set('p', u.searchParams.get('p') || 'e621'); if (tags) p.set('q', tags); }
      history.replaceState(null, '', '/#/' + v + (p.toString() ? '?' + p : ''));
    } else if (view || u.search) {
      history.replaceState(null, '', '/' + location.hash);
    }
  } catch { /* leave the address alone */ }

  /* ---------------------------------------------------------------- the app's local-server calls */
  const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
  const unavailable = () => reply({ error: 'This is only in the Board Roamer apps for computers and Android' }, 404);
  // sites whose API lets any web page call it: no relay needed, and the request comes from the person's own connection
  const DIRECT = ['e621.net', 'e926.net', 'donmai.us', 'derpibooru.org'];
  const direct = (host) => DIRECT.some((d) => host === d || host.endsWith('.' + d));

  async function proxy(url, init) {
    const target = url.searchParams.get('u') || '';
    let host = '';
    try { host = new URL(target).hostname.toLowerCase(); } catch { return reply({ error: 'bad url' }, 400); }
    const h = new Headers(init.headers || {});
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body;
    if (direct(host)) {
      const dh = {};
      if (h.get('x-br-auth')) dh.Authorization = h.get('x-br-auth');
      if (h.get('content-type')) dh['Content-Type'] = h.get('content-type');
      try {
        return await realFetch(target, { method, headers: dh, body, credentials: 'omit', referrerPolicy: 'no-referrer' });
      } catch { /* the site refused the browser (CORS) or could not be reached: try the relay */ }
    }
    const rh = {};
    for (const k of ['x-br-ua', 'x-br-auth', 'content-type']) if (h.get(k)) rh[k] = h.get(k);
    return realFetch('/relay?u=' + enc(target), { method, headers: rh, body });
  }

  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  async function save(url) {
    const src = url.searchParams.get('u') || '';
    const name = (url.searchParams.get('name') || 'board-roamer').replace(/[\\/:*?"<>|]+/g, '_');
    let r;
    try { r = await realFetch('/img?u=' + enc(src)); } catch { return reply({ error: 'The download could not start' }, 502); }
    if (!r.ok) return reply({ error: 'The site did not give the file (' + r.status + ')' }, 502);
    const blob = await r.blob();
    // iPhone and iPad can only put a picture in Photos through the share sheet
    if (isIOS && navigator.canShare) {
      try {
        const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
        if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return reply({ path: name, meta: null }); }
      } catch (e) { if (e && e.name === 'AbortError') return reply({ path: name, meta: null }); /* else fall back to a plain download */ }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return reply({ path: name, meta: null });
  }

  const routes = {
    '/proxy': proxy,
    '/save': (url) => save(url),
    '/open': (url) => {
      const to = url.searchParams.get('u');
      if (to && /^https?:\/\//i.test(to)) window.open(to, '_blank', 'noopener');
      return reply({ ok: true });
    },
    '/notify': async (url, init) => {
      try {
        const j = JSON.parse(init.body || '{}');
        if ('Notification' in window && Notification.permission === 'granted') new Notification(j.title || 'Board Roamer', { body: j.body || '', icon: '/icons/icon-192.png' });
      } catch { /* ignore */ }
      return reply({ ok: true });
    },
    '/ping': () => reply({ ok: true, web: true }),
    '/update/info': () => reply({ version: window.__BR_VERSION__, os: 'web', arch: '' }),
    '/sync/config': () => reply({ enabled: false }),
  };
  const none = ['/update/', '/sync/', '/local/', '/remote/', '/fa/', '/app/'];

  window.fetch = function (input, init) {
    if (typeof input === 'string' && input.charAt(0) === '/' && input.charAt(1) !== '/') {
      const url = new URL(input, location.origin);
      const fn = routes[url.pathname];
      if (fn) return Promise.resolve(fn(url, init || {}));
      if (none.some((p) => url.pathname.startsWith(p))) return Promise.resolve(unavailable());
    }
    return realFetch(input, init);
  };

  /* ---------------------------------------------------------------- installable app */
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }
})();
