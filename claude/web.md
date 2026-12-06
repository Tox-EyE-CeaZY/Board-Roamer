# Web app notes

- `window.__BR_WEB__` (set by web/shell/web-shell.js) marks the web build. `platform.js`: `isWeb()`, `isPWA()` (installed), `isBrowserTab()` (web and not installed).
- Browser tab: no in-app tab strip (the browser has tabs). Right-click anything that opens a view and the menu gets "Open in new browser tab" (ctxmenu.js `withBrowserTab`, menus.js post menu). `tabs.js open()` opens a browser tab in this mode.
- Installed (PWA): in-app tabs work as on desktop. The manifest asks for `window-controls-overlay`, so the title bar can be collapsed from the window's own button; titlebar.js `initWebTitlebar()` puts the app name and the tab strip into the freed bar, CSS `html.wco`.
- Hidden on web: Fur Affinity, Local library, Sync, auto update, Tabs settings. Saves go to the browser's Downloads (share sheet on iOS).
- Falvion account (web only): optional Sign in with Falvion in Settings, automatic when signed in to Falvion. See falvion-login.md.
