/* Pearl Desk service worker: offline shell + instant push alerts */
const VER = 'pearldesk-v1', SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VER).then(c => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VER).map(k => caches.delete(k)))).then(() => self.clients.claim())));
/* network-first for the page, cache when offline. The data API and other sites are never touched. */
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(r).then(res => { if (res.ok) { const cp = res.clone(); caches.open(VER).then(c => c.put(r, cp)); } return res; })
    .catch(() => caches.match(r).then(m => m || (r.mode === 'navigate' ? caches.match('./index.html') : Response.error()))));
});

const db = () => new Promise((ok, no) => { const q = indexedDB.open('pearldesk', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
const kvGet = async k => { const d = await db(); return new Promise(ok => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => ok(q.result); q.onerror = () => ok(undefined); }); };

/* The push only wakes the worker. The text is fetched for THIS device with its own device token (works after the 12-hour login ends). */
async function onPush(e) {
  const cl = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (cl.some(c => c.visibilityState === 'visible')) { cl.forEach(c => c.postMessage({ poll: 1 })); return; }   /* app on screen: it refreshes itself */
  let shown = 0;
  try {
    const s = await kvGet('session'), sub = await self.registration.pushManager.getSubscription();
    if (s && s.api && s.ptoken && sub && s.notify !== false) {
      const r = await fetch(s.api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'pushInbox', endpoint: sub.endpoint, ptoken: s.ptoken }) }).then(x => x.json());
      for (const n of (r.ok && r.result ? r.result.items : [])) { await self.registration.showNotification(n.title, { body: n.body, tag: n.tag || n.go, renotify: true, icon: 'icon-192.png', badge: 'icon-192.png', data: { go: n.go } }); shown++; }
    }
  } catch (x) { }
  if (!shown) await self.registration.showNotification('Pearl Desk', { body: 'You have new activity. Tap to open.', tag: 'generic', icon: 'icon-192.png', badge: 'icon-192.png', data: { go: '' } });   /* a visible alert is always required */
}
self.addEventListener('push', e => e.waitUntil(onPush(e)));
self.addEventListener('pushsubscriptionchange', e => e.waitUntil((async () => {
  const s = await kvGet('session'); if (!s || !s.vapid) return;
  await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: s.vapid });   /* page re-registers it on next open */
})()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const go = (e.notification.data && e.notification.data.go) || '';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cl => {
    if (cl[0]) { cl[0].postMessage({ go }); return cl[0].focus(); }
    return self.clients.openWindow('./' + (go ? '?go=' + go : ''));
  }));
});
