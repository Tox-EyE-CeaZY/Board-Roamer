/* Board Roamer for the web: service worker. It makes the app installable and lets the app shell open offline.
   Pages, scripts and styles come from the network first (so an update shows at once) and fall back to what was last seen. */
const CACHE = 'br-web-@@VERSION@@';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE && k.startsWith('br-web-')) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname === '/relay' || url.pathname === '/img' || url.pathname === '/sw.js' || url.pathname === '/version.json' || url.pathname.startsWith('/auth/')) return; // never cache sign-in
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req);
      if (res.ok && !req.headers.has('range')) cache.put(req, res.clone());
      return res;
    } catch {
      const hit = (await cache.match(req)) || (req.mode === 'navigate' ? await cache.match('/') : null);
      if (hit) return hit;
      throw new Error('offline');
    }
  })());
});
