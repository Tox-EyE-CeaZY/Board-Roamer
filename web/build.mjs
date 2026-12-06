// Builds the web app into web/dist: the shared ui/ folder plus the web shell, manifest, icons and Pages config.
// Run from the web folder:  node build.mjs   (Cloudflare Pages: root "web", build command "node build.mjs", output "dist")
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const dist = join(here, 'dist');
const version = (readFileSync(join(root, 'Cargo.toml'), 'utf8').match(/^version\s*=\s*"([^"]+)"/m) || [])[1] || '0.0.0';

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(root, 'ui'), dist, { recursive: true });
cpSync(join(here, 'shell', 'icons'), join(dist, 'icons'), { recursive: true });
cpSync(join(here, 'shell', 'web.css'), join(dist, 'css', 'web.css'));

for (const f of ['web-shell.js', 'sw.js']) {
  writeFileSync(join(dist, f), readFileSync(join(here, 'shell', f), 'utf8').replaceAll('@@VERSION@@', version));
}

let html = readFileSync(join(dist, 'index.html'), 'utf8');
html = html
  .replace('<link rel="stylesheet" href="css/fonts.css">', '<link rel="manifest" href="manifest.webmanifest">\n  <link rel="apple-touch-icon" href="icons/apple-touch-icon.png">\n  <meta name="apple-mobile-web-app-capable" content="yes">\n  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n  <meta name="apple-mobile-web-app-title" content="Board Roamer">\n  <link rel="stylesheet" href="css/fonts.css">')
  .replace('<script type="module" src="js/app.js"></script>', '<script src="web-shell.js"></script>\n  <script type="module" src="js/app.js"></script>');
if (!html.includes('web-shell.js') || !html.includes('manifest.webmanifest')) throw new Error('index.html did not take the web additions');
html = html.replace(/<base [^>]*>/, '');
html = html.replace('<link rel="stylesheet" href="css/mobile.css">', '<link rel="stylesheet" href="css/mobile.css">\n  <link rel="stylesheet" href="css/web.css">');
if (!html.includes('css/web.css')) throw new Error('web.css was not linked');
// Absolute asset paths so deep links like /roam?tags=... still load css and scripts.
html = html.replace(/(href|src)="(css|js|icons|vendor|fonts)\//g, '$1="/$2/');
writeFileSync(join(dist, 'index.html'), html);

const manifest = {
  name: 'Board Roamer', short_name: 'Board Roamer', description: 'Roam image boards without an account. Everything runs on your device.',
  id: '/', start_url: '/', scope: '/', display: 'standalone', display_override: ['window-controls-overlay', 'standalone'],
  background_color: '#0a1113', theme_color: '#0a1113', categories: ['entertainment', 'photo'],
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
  shortcuts: [{ name: 'Roam', url: '/#/roam', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] }],
};
writeFileSync(join(dist, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2));

writeFileSync(join(dist, 'version.json'), JSON.stringify({ version }));
writeFileSync(join(dist, '_redirects'), '/* /index.html 200\n');
writeFileSync(join(dist, '_routes.json'), JSON.stringify({ version: 1, include: ['/img', '/relay', '/auth/*'], exclude: [] }));
writeFileSync(join(dist, '_headers'), [
  '/*', '  X-Content-Type-Options: nosniff', '  Referrer-Policy: strict-origin-when-cross-origin', '',
  '/sw.js', '  Cache-Control: no-cache', '',
  '/version.json', '  Cache-Control: no-store', '',
  '/manifest.webmanifest', '  Content-Type: application/manifest+json', '',
].join('\n'));
console.log(`web/dist built, version ${version}${existsSync(join(dist, 'index.html')) ? '' : ' (missing index)'}`);
