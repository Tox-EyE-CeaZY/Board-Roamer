# Board Roamer web app

The same `ui/` folder the desktop and Android apps use, served from the web. Nothing here forks the UI: `web/shell/web-shell.js` stands in for the Rust backend (`/proxy`, `/save`, `/open`, `/notify`, ...) and two Pages Functions relay the booru hosts that browsers cannot call directly.

- `build.mjs` builds `web/dist` (ui + shell + manifest + icons + Pages config).
- `dev-server.mjs` runs it locally: `cd web && node build.mjs && node dev-server.mjs` then open http://localhost:8788
- `functions/auth/` + `lib/falvion.js`: optional Sign in with Falvion (needs two Cloudflare secrets; see `claude/falvion-login.md`).
- `functions/relay.js` (`/relay?u=`) and `functions/img.js` (`/img?u=`) are allowlisted (`lib/hosts.js`), never log, never store.
- Cloudflare Pages: root directory `web`, build command `node build.mjs`, output directory `dist`.

See `claude/web.md` for how browser tabs, the installed app and the title bar differ.
