// Service worker: κρατά τα αρχεία της εφαρμογής για χρήση χωρίς internet.
// Δεν αγγίζει ποτέ δεδομένα μαθητών (αυτά είναι στο IndexedDB, κρυπτογραφημένα).
const VERSION = 'v0.10.0';
const FILES = ['./', 'index.html', 'app.js', 'store.js', 'util.js', 'xls.js', 'merge.html', 'merge.js', 'quiz.js', 'quizui.js', 'leaves.js', 'leavesui.js', 'portal.js', 'cloud.js', 'data/leaves_catalog.json', 'data/leaves_decisions.json', 'data/emblem.png', 'vendor/qrcode.mjs', 'vendor/jsQR.js', 'vendor/xlsx.full.min.js', 'style.css', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// πρώτα το δίκτυο (για να έρχονται οι ενημερώσεις), αλλιώς από την προσωρινή μνήμη
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(r => {
      const copy = r.clone();
      caches.open(VERSION).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
