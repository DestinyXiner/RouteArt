/* RouteArt service worker
   Keeps a copy of the app and its libraries on the phone, so RouteArt opens even without
   signal. The app's own files are fetched fresh when online (so updates arrive) and the saved
   copy is used when the network is missing or too slow. Map data is handled in index.html. */
const APP_CACHE = 'routeart-app-v1';
const KEEP = ['routeart-app-v1', 'routeart-map-assets', 'routeart-offline-map'];
const LIBS = [
  'https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.1/dist/maplibre-gl.js',
  'https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.1/dist/maplibre-gl.css',
  'https://cdn.jsdelivr.net/npm/pmtiles@4.5.0/dist/pmtiles.js'
];
const OWN = ['./', 'index.html', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'icon-maskable-192.png', 'icon-maskable-512.png'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(APP_CACHE);
    await Promise.all([...OWN, ...LIBS].map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('routeart-') && !KEEP.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;                       // team sync with Firebase goes straight through
  const u = new URL(r.url);
  if (u.origin === location.origin) {
    if (u.pathname.endsWith('.pmtiles') || u.pathname.includes('/offline-saved/')) return;   // the offline map file
    e.respondWith(freshOrSaved(e, r.mode === 'navigate' ? 'index.html' : null));
    return;
  }
  if (u.hostname === 'cdn.jsdelivr.net' || u.hostname === 'cdn.sheetjs.com' ||
      u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com' ||
      (u.hostname === 'www.gstatic.com' && u.pathname.startsWith('/firebasejs/'))) {
    e.respondWith(savedOrFresh(r));                     // fixed library versions: the saved copy is always right
  }
  // everything else (map tiles, Firebase sync and sign-in, Google Maps, Waze) is not touched here
});

/* app pages: try the network for up to 4 seconds, else use the saved copy */
async function freshOrSaved(e, fallbackPath) {
  const c = await caches.open(APP_CACHE);
  const key = fallbackPath ? new URL(fallbackPath, self.registration.scope).href : e.request;
  const net = fetch(e.request).then(res => {
    if (res.ok && res.type === 'basic') e.waitUntil(c.put(key, res.clone()));
    return res;
  });
  const timer = new Promise(ok => setTimeout(ok, 4000, null));
  try {
    const res = await Promise.race([net, timer]);
    if (res) return res;
  } catch (err) { /* offline */ }
  const saved = await c.match(key) || (fallbackPath && await c.match(new URL('./', self.registration.scope).href));
  if (saved) { e.waitUntil(net.catch(() => {})); return saved; }
  return net;                                           // nothing saved yet: wait for the network
}

/* libraries and fonts: use the saved copy, fetch and keep it the first time */
async function savedOrFresh(r) {
  const c = await caches.open(APP_CACHE);
  const hit = await c.match(r, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(r);
  if (res.ok || res.type === 'opaque') c.put(r, res.clone()).catch(() => {});
  return res;
}
