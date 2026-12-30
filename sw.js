// Minimal offline shell for Golden Hour. Bump CACHE when the game changes.
const CACHE = 'golden-hour-v1';
const SHELL = [
  './', './index.html', './game.html', './manifest.webmanifest',
  './js/main.js', './js/terrain.js', './js/plane.js', './js/fx.js', './js/gates.js',
  './assets/hero.jpg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
  ).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // never cache the CDN libraries; let them go straight to the network
  if (url.origin !== location.origin) return;
  // navigation: network first, fall back to the cached shell
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('./game.html')));
    return;
  }
  // assets: cache first, refresh in the background
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(res => {
      if (res && res.ok) caches.open(CACHE).then(c => c.put(req, res.clone()));
      return res;
    }).catch(() => hit);
    return hit || net;
  }));
});
