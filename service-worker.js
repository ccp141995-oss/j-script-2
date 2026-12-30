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

// Notifications. The relay sends only which kind it is, scrambled for this browser; the words are here, and say nothing about what it concerns.
const SAYS = {
  research: 'Your research is ready, Sir.',
  answer: 'Your answer is ready, Sir.',
  need: 'I need you for a moment, Sir.',
  test: 'Notifications are working, Sir.'
};
self.addEventListener('push', (e) => {
  let kind = ''; try { kind = e.data.json().k; } catch (err) {}
  if (!Object.prototype.hasOwnProperty.call(SAYS, kind)) kind = '';
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window' })).filter((c) => c.focused && c.visibilityState === 'visible');
    open.forEach((c) => c.postMessage({ jarvis: 'push', kind }));
    if (open.length && kind !== 'test') return;   // you are already looking at him
    await self.registration.showNotification('JARVIS', { body: SAYS[kind] || 'I have something for you, Sir.', tag: `jarvis-${kind || 'news'}`, icon: './icon-192.png', badge: './icon-192.png', data: { kind } });
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const kind = (e.notification.data || {}).kind || '', all = await self.clients.matchAll({ type: 'window' });
    const main = all.find((c) => !/page\.html/.test(c.url));
    if (main) { main.postMessage({ jarvis: 'tapped', kind }); try { await main.focus(); return; } catch (err) {} }
    await self.clients.openWindow('./index.html');
  })());
});
