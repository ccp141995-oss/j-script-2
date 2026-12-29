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
      if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request.url, copy))); }
      return res;
    } catch (err) {
      const cached = await caches.match(e.request, { ignoreSearch: true });
      if (cached) return cached;
      throw err;
    }
  })());
});

// The relay's nudge that a news brief is ready. It carries no text, so the words come from the time of day.
self.addEventListener('push', (e) => {
  const hour = new Date().getHours(), kind = hour >= 5 && hour < 11 ? 'morning' : hour >= 13 && hour < 18 ? 'closing' : 'news';
  const shown = self.registration.showNotification('JARVIS', { body: `Your ${kind} brief is ready, Sir.`, tag: 'jarvis-brief', renotify: true, icon: './icon-192.png' });
  // If JARVIS is open, tell him too, so the brief is offered on his own screen even if the phone hides the notification.
  const tell = (how) => self.clients.matchAll({ type: 'window' }).then((all) => all.forEach((c) => c.postMessage(how)));
  e.waitUntil(shown.then(() => tell('jarvis-brief-shown'), () => tell('jarvis-brief-hidden')));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((c) => c.url.startsWith(self.registration.scope) && !/wake\.html/.test(c.url));
    if (open) { try { await open.focus(); open.postMessage('jarvis-brief'); return; } catch (err) {} }
    await self.clients.openWindow('./?brief');
  })());
});
