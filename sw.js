// Service worker: κρατά τα αρχεία της εφαρμογής για χρήση χωρίς internet.
// Δεν αγγίζει ποτέ δεδομένα μαθητών (αυτά είναι στο IndexedDB, κρυπτογραφημένα).
const VERSION = 'v0.12.0';
const FILES = ['./', 'index.html', 'app.js', 'store.js', 'util.js', 'xls.js', 'merge.html', 'merge.js', 'quiz.js', 'quizui.js', 'leaves.js', 'leavesui.js', 'portal.js', 'cloud.js', 'coffee.js', 'xmas.js', 'data/leaves_catalog.json', 'data/leaves_decisions.json', 'data/emblem.png', 'vendor/qrcode.mjs', 'vendor/jsQR.js', 'vendor/xlsx.full.min.js', 'style.css', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];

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

/* ---------- ειδοποιήσεις push ----------
 * Το κείμενο έρχεται κρυπτογραφημένο για αυτή τη συσκευή (το αποκρυπτογραφεί ο browser).
 * Δεν περιέχει ποτέ στοιχεία μαθητών· τα στοιχεία τα βλέπει κανείς ανοίγοντας την εφαρμογή. */
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { /* χωρίς περιεχόμενο */ }
  e.waitUntil(self.registration.showNotification(m.title || 'Πύλη Εκπαιδευτικών', {
    body: m.body || 'Υπάρχει ενημέρωση για εσάς — ανοίξτε την εφαρμογή.',
    tag: m.tag || 'pyli', renotify: true, icon: 'icon-192.png', badge: 'icon-192.png', lang: 'el',
    data: { url: m.url || './' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) {   // η εφαρμογή είναι ήδη ανοιχτή: μπροστά, και να φέρει τα νέα στοιχεία
      c.postMessage('pyli-refresh');
      if ('focus' in c) return c.focus();
    }
    return clients.openWindow(new URL((e.notification.data?.url || './') + '#refresh', self.registration.scope).href);
  }));
});
