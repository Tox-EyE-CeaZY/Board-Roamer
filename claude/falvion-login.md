# Sign in with Falvion (web app only)

Optional sign-in for the web build: Falvion is the login, Board Roamer only learns who you are. Everything still works without it.

## Pieces
- Server (Pages Functions): `web/lib/falvion.js` (helpers, settings list at the top), `web/functions/auth/falvion/login.js`,
  `web/functions/auth/falvion/callback.js`, `web/functions/auth/me.js`, `web/functions/auth/logout.js`. `_routes.json` includes `/auth/*`;
  the service worker never touches `/auth/`.
- Page: `ui/js/falvion.js` (state, messages, automatic sign-in), Settings > Falvion account (`settings.js`, web only),
  `startFalvion()` in app.js boot, and the early silent check plus `?falvion=` capture at the top of `web/shell/web-shell.js`.

## Flow
OAuth 2.0 authorization code + PKCE (S256) + state + nonce against Falvion (`/api/oauth2/authorize`, `/token`, `/userinfo`, `/revoke`).
- login: random state/nonce/verifier sealed (AES-GCM, key from `BR_SESSION_SECRET`) into `__Host-br_oauth` (10 min), then to Falvion.
- callback: state must match (constant time), `iss` must be Falvion, code swapped on the server with the client secret, nonce checked,
  userinfo read. Session cookie `__Host-br_session` (httpOnly, Secure, Lax, 30 days, encrypted): Falvion id, username, display name,
  avatar, banner, pronouns, accent colour, profile link, adult flag, refresh token. Back to `/?falvion=<result>#<route>`; results: ok, ok_silent, silent_no, denied,
  adults_only, error, expired, not_configured.
- `/auth/me`: every 10 minutes refreshes with Falvion (rotating refresh token). Revoked/disconnected -> cookie cleared, `ended: true`.
  `reason: rotated_recently` (two tabs raced) keeps the session. Falvion down -> keeps the cached profile.
- `/auth/logout` (POST, own origin only): revokes at Falvion, clears the cookie, sets `br1:falvionOff` so it doesn't sign straight back in.

## Automatic sign-in
A silent trip (`prompt=none`) to Falvion: signed in there -> back signed in, no click (Falvion marks Board Roamer first-party);
not signed in -> back with silent_no. At most once per browser session (`sessionStorage br1:falvionTried`), not again for 6 hours after
a "no" (`br1:falvionNoAt`), never while `br1:falvionOff` is set (Sign out, or the toggle in Settings). web-shell.js does it before the app
paints once this browser has seen `br1:falvionConf=1`; the very first time, falvion.js does it after `/auth/me`.

## Settings (Cloudflare Pages project board-roamer-app > Settings > Variables and Secrets, Production)
`FALVION_CLIENT_SECRET` (secret, from Falvion's admin "Sign in with Falvion: apps"), `BR_SESSION_SECRET` (secret, 32+ random characters).
Optional: `FALVION_URL` (default https://rp.falvion.net), `FALVION_CLIENT_ID` (default board-roamer), `BR_PUBLIC_URL` (default the request's
origin; the registered return address is `<that>/auth/falvion/callback`). Missing secrets = feature off, button hidden.
Preview deployments (*.pages.dev) are not registered at Falvion, so sign-in only works on the real address.

## Native apps (desktop Windows/macOS/Linux and Android, 3.8.0)
They can't keep a client secret, so they sign in **through the web app's server**; nothing new to register at Falvion (same client id, same
callback `https://board.roamerapp.falvion.net/auth/falvion/callback`, and the same two Cloudflare secrets).
- Server: `web/functions/auth/native/[action].js` (start, exchange, me, logout, status), `startFlow` shared with the web login, `checkSession`
  shared with `/auth/me`, helpers at the bottom of `web/lib/falvion.js`. No cookies; CORS is open (`*`) because auth is a bearer token.
- Flow: tapping Sign in (Settings > Falvion account) makes a PKCE verifier + state in the page, opens the system browser at
  `/auth/native/start?c=<challenge>&s=<state>&to=<return>` and shows an in-app dialog (Cancel / Open the browser again). The server runs the
  normal Falvion flow; the callback (flow cookie carries `nc/ns/nt`) redirects to the app with `?ticket=&state=` (or `?error=&state=`). The ticket
  is sealed, valid 120 s, bound to the challenge; the page POSTs `/auth/native/exchange {ticket, verifier}` and gets a sealed token (purpose
  `native`, 90 days sliding, holds the rotating Falvion refresh token). The page keeps it in localStorage `br1:falvionTok` and calls
  `/auth/native/me` at start and when Settings opens (server re-checks with Falvion every 10 min and hands back a replacement `token`).
- Return targets (allowlist in `nativeTarget`): desktop `http://127.0.0.1:<port>/falvion/return` (`src/falvion.rs` keeps it for 5 min, the page
  polls `/falvion/pending`, only same-origin pages); Android `boardroamer://auth` (manifest intent filter on MainActivity, `falvionReturn` in
  MainActivity, `Bridge.falvionPending()`; the server answers that target with a page + button because some phone browsers refuse redirects into apps).
- No silent/automatic sign-in on native (a browser trip must be tapped). Sign out revokes at Falvion and drops the token.
- Test: against a mock Falvion with dev-server.mjs (start, wrong verifier, exchange, logout/revoke all pass). Not tried on a real Windows/Android build yet.

## Profile card (3.7.1)
`falvionCard()` / `falvionAvatar()` in falvion.js: banner (or a gradient in their accent colour), picture ringed in the accent colour,
name, @username and pronouns, in Settings > Falvion account. A small picture sits in the rail above Settings when signed in (opens that page).
Only https image addresses are used. Sessions from before 3.7.1 pick the new fields up at their next 10-minute re-check.

## Not done
- The adult flag is stored but nothing is gated on it yet (Falvion already refuses under-18 accounts for this app).
- No sync of library or taste data through the account yet; this is identity only (the intended next step: sync user data across devices while everything stays stored locally).
- Local test: `FALVION_CLIENT_SECRET=... BR_SESSION_SECRET=... FALVION_URL=http://localhost:9000 node dev-server.mjs` against a local Falvion.

## Settings sync through the account (3.8.0)
Theme and the rest of the synced settings follow the Falvion account on every device (web, desktop, Android); everything also stays stored locally.
- One rule everywhere: `ui/js/settingsmerge.js` (pure, no imports): newest change per setting wins, so two devices changing different settings both keep
  their change; used by the phone/computer sync (`syncmerge.js`), `cloudsync.js` and the server. Which settings travel = `SYNC_KEYS` in store.js (the same
  list as the LAN sync; logins, layout size, notifications and other per-device things never leave the device). `settingsDoc()` / `applySettings()` in
  store.js are the snapshot / apply for just this part.
- Client `ui/js/cloudsync.js`: POST `/auth/sync {doc:{settings,settingsT}}` through `accountCall()` (falvion.js: cookie on web, Bearer on native); the answer is
  the merged doc, merged again locally and applied. Runs after sign-in, at start, ~6 s after a setting changes, on return to the app, every 5 min.
  Setting `cloudSync` (per device, default on) + status line in Settings > Falvion account.
- Server `web/functions/auth/sync.js`: reads the stored copy from **Falvion's database** (`GET/PUT /api/oauth2/app-data`, spec in `falvion-app-data.md`; this
  server stores nothing), merges, writes back with the version it read (retry on 409), keeps only plain keys/size limits, clamps timestamps to now+5 min,
  and keeps the Falvion session fresh (the access token is cached in the session as `at`/`ate`). 403/404/405/501 from Falvion = not shipped yet: the answer is
  `sync:false` and Settings says "Not syncing yet". No Cloudflare storage is used.
- Clock skew between devices can make an older change win by the skew; acceptable, same as the LAN sync.
- Test: mock Falvion with an app-data table + dev-server (two clients merge per setting) and Playwright with two signed-in browsers (theme + blacklist from A, hue from D, nothing lost).
