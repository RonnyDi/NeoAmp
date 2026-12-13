/* NeoAmp offline cache: the app's own files, so it opens without internet (web version only). */
const CACHE = 'neoamp-v4';
const FILES = ['./', 'index.html', 'css/neoamp.css', 'js/app.js', 'js/skin.js', 'js/eq.js', 'js/tags.js', 'js/store.js', 'js/radio.js', 'js/version.js', 'js/vendor/capacitor-core.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
  'skins/Classic.wsz', 'skins/Classic Amber.wsz', 'skins/Classic Cherry.wsz', 'skins/Classic Emerald.wsz'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// network first (updates arrive), the cache when offline
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(k => k.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
