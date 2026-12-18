// App shell cache. Bump VERSION at each release (and BUILD in app.js, ENGINE_BUILD in engine.js).
// 'reload' skips the browser's own HTTP cache, which could still hold files of the previous release.
const VERSION = 'thermaison-12';
const FILES = ['./', 'index.html', 'css/style.css', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png', 'vendor/three.js',
  ...['app', 'view3d', 'chart', 'colormap', 'library', 'presets', 'mesher', 'multigrid', 'solver', 'equilibrium', 'results', 'ar', 'engine', 'worker', 'host', 'spawn', 'plan', 'plan2d', 'compile', 'units', 'zones', 'levels'].map(f => `js/${f}.js`)];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n !== VERSION && n.startsWith('thermaison-')).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => { if (e.request.method === 'GET') e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request))); });
