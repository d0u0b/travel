/* Offline support: try the network first so updates show up right away; fall back to the cache when offline */
/* Prod and staging share one origin, so each copy keeps its own cache name */
const P = 'travel:' + new URL(self.registration.scope).pathname + ':';
const V = P + 'v26';
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'fx.js', 'journal.js', 'vendor/preact-htm.js', 'vendor/supabase.js', 'config.js', 'cloud.js', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && (k.startsWith(P) || k.startsWith('travel-v'))).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  const font = /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname);
  if (u.origin !== location.origin && !font) return;
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(r, { ignoreSearch: true });
    if (font && hit) return hit;
    const net = fetch(font ? r : new Request(r, { cache: 'no-cache' })).then(res => { if (res && (res.ok || res.type === 'opaque')) c.put(r, res.clone()); return res; });
    if (!hit) return net;
    const slow = new Promise(res => setTimeout(() => res(hit), 3500));
    return Promise.race([net.catch(() => hit), slow]);
  }));
});
