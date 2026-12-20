// App-shell service worker. Never caches /data/*.json (the live schedule) or anything from YouTube.
const CACHE = 'amma-radio-shell-v4';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon.svg',
  './sounds/static.mp3',
  './fonts/Dune_Rise.woff2',
  './fonts/License.txt',
];
/** Wanted offline too, but a failed font download must not cost her the offline page. */
const EXTRAS = [
  './fonts/Roboto-Regular.ttf',
  './fonts/Roboto-Medium.ttf',
  './fonts/Roboto-Bold.ttf',
  './fonts/Roboto-LICENSE.txt',
];

/** The built page's own script and styles, so the recovery screen opens offline after one visit. */
async function cacheShell() {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  const html = await (await cache.match('./index.html')).text();
  await cache.addAll([...html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)].map((m) => m[1]));
  await Promise.allSettled(EXTRAS.map((f) => cache.add(f)));
}

self.addEventListener('install', (e) => {
  e.waitUntil(cacheShell().then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.includes('/data/')) return; // always network
  const sameOrigin = url.origin === self.location.origin;
  const isFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (!sameOrigin && !isFont) return; // YouTube etc. untouched
  // The page and its manifest (name, icons) come from the network first, so a rename shows at once.
  if (req.mode === 'navigate' || url.pathname.endsWith('.webmanifest')) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches
            .open(CACHE)
            .then((c) => c.put(req.mode === 'navigate' ? './index.html' : req, copy));
          return res;
        })
        .catch(() => caches.match(req.mode === 'navigate' ? './index.html' : req)),
    );
    return;
  }
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok || res.type === 'opaque') {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
