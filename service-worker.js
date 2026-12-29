// Network-first: a new upload shows up the next time the app opens online.
// The cached copy is only used when the phone is offline.
const CACHE = 'jarvis-shell-v3';
const ASSETS = ['./', './index.html', './app.js', './three.min.js', './manifest.json', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('jarvis-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  // Only handle this app's own files. API calls go straight through.
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(e.request.url, { cache: 'no-cache' });
      if (res.ok && !new URL(e.request.url).search) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request.url, copy))); }
      return res;
    } catch (err) {
      const cached = await caches.match(e.request, { ignoreSearch: true });
      if (cached) return cached;
      throw err;
    }
  })());
});
