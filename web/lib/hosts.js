// Hosts the web relay may talk to. Keep in step with ALLOWED in src/proxy.rs (minus Fur Affinity, which the web app never touches).
export const ALLOWED = ['e621.net', 'e926.net', 'donmai.us', 'gelbooru.com', 'safebooru.org', 'derpibooru.org', 'derpicdn.net'];

/** The https URL a request asks for, or null when it is not a plain https address on an allowed host. */
export function targetOf(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  const host = u.hostname.toLowerCase();
  return ALLOWED.some((a) => host === a || host.endsWith('.' + a)) ? u : null;
}

/** What the picture hosts want to see as the Referer (same table as image() in src/proxy.rs). */
export function refererFor(host) {
  if (host.endsWith('e621.net') || host.endsWith('e926.net')) return 'https://e621.net/';
  if (host.endsWith('donmai.us')) return 'https://danbooru.donmai.us/';
  if (host.endsWith('gelbooru.com')) return 'https://gelbooru.com/';
  if (host.endsWith('derpibooru.org') || host.endsWith('derpicdn.net')) return 'https://derpibooru.org/';
  return '';
}

export const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** A User-Agent the sites accept: the one the person set in Settings > Source, else a plain one. */
export function uaFrom(request) {
  const v = (request.headers.get('x-br-ua') || '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 200);
  return v || 'BoardRoamerWeb/1.0 (browser build; https://github.com/Tox-EyE-CeaZY/Board-Roamer)';
}
