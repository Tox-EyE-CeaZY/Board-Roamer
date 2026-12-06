# Web app notes

- `window.__BR_WEB__` (set by web/shell/web-shell.js) marks the web build. `platform.js`: `isWeb()`, `isPWA()` (installed), `isBrowserTab()` (web and not installed).
- Browser tab: no in-app tab strip (the browser has tabs). Right-click anything that opens a view and the menu gets "Open in new browser tab" (ctxmenu.js `withBrowserTab`, menus.js post menu). `tabs.js open()` opens a browser tab in this mode.
- Installed (PWA): in-app tabs work as on desktop. The manifest asks for `window-controls-overlay`, so the title bar can be collapsed from the window's own button; titlebar.js `initWebTitlebar()` puts the app name and the tab strip into the freed bar, CSS `html.wco`.
- Hidden on web: Fur Affinity, Local library, Sync, auto update, Tabs settings. Saves go to the browser's Downloads (share sheet on iOS).
- iPad safe areas: installed on a tablet the status bar is `black-translucent`, so `html.pwa:not(.phone)` sets `--tb` to `env(safe-area-inset-top)` (everything fixed already uses `--tb`) and `#app` pads left/right/bottom. In a window (smaller than the screen, no top safe area) platform.js sets `html.winctl`, which pushes only the rail down 40px for the window buttons. Browser tabs, desktop and phones get no extra gap. Test: Playwright with `navigator.standalone`, iPad UA and CDP `Emulation.setSafeAreaInsetsOverride`.
- Falvion account (web only): optional Sign in with Falvion in Settings, automatic when signed in to Falvion. See falvion-login.md.
