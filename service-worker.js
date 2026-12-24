// Service worker voor Liturgie Assistent Pro.
// Doel: de app laadt en werkt ook op wankele kerk-wifi. HTML is network-first
// (zodat updates direct binnenkomen), statische bestanden zijn cache-first.
const CACHE = 'liturgie-v118';
const APP_SHELL = [
  './',
  './index.html',
  './dominee.html',
  './vertaling-dia.jpg',
  './js/device-engine.js',
  './js/kerkdb.js',
  './js/vers-kiezer.js',
  './js/liturgie-import.js',
  './js/liederen-engine.js',
  './js/bijbel-ref.js',
  './js/auth-admin.js',
  './js/leer-brein.js',
  './js/seizoen-thema.js',
  './js/admin-tools.js',
  './js/preflight-check.js',
  './js/obs-regie.js',
  './js/video-uitleg.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Hosts met live data nooit cachen (auth, database, AI, bijbel, e-mail, github).
const DYNAMISCH = [
  'firestore.googleapis.com', 'firebaseio.com', 'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com', 'gemini-proxy.kerkapp.workers.dev', 'kerkdata.kerkapp.workers.dev', 'bolls.life',
  'api.github.com', 'api.web3forms.com', 'get.geojs.io', 'ipwho.is', 'tile.openstreetmap.org'
];

function cachebaar(url) {
  return url.origin === location.origin ||
    url.hostname.includes('jsdelivr') ||
    url.hostname.includes('gstatic') ||
    url.hostname.includes('tailwindcss') ||
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com');
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (DYNAMISCH.some((h) => url.hostname.includes(h))) return; // laat de browser dit afhandelen

  // Audio en video streams (en requests met Range-headers) nooit via service-worker cache afhandelen.
  // Browsers (met name Chrome en Safari op desktop) sturen Range-headers die 206 Partial Content opleveren.
  // De Cache API ondersteunt geen status 206 en breekt anders de audio playback!
  if (req.headers.has('range') || req.destination === 'audio' || req.destination === 'video' || url.pathname.includes('.mp3')) {
    return;
  }

  e.respondWith((async () => {
    // Navigatie/HTML: eerst netwerk (verse versie), val terug op bijpassende cache bij offline.
    if (req.mode === 'navigate') {
      const isAppRoot = url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res && res.status === 200 && url.origin === location.origin) {
          const c = await caches.open(CACHE);
          c.put(req, res.clone());
          if (isAppRoot) {
            c.put('./index.html', res.clone());
          }
        }
        return res;
      } catch (err) {
        const exactMatch = await caches.match(req);
        if (exactMatch) return exactMatch;
        if (isAppRoot) {
          return (await caches.match('./index.html')) || Response.error();
        }
        return Response.error();
      }
    }
    // Eigen JS-modules (/js/*.js): network-first zodat fixes direct binnenkomen, met offline cache-fallback.
    if (url.origin === location.origin && url.pathname.includes('/js/') && url.pathname.endsWith('.js')) {
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res && res.status === 200) {
          const c = await caches.open(CACHE);
          c.put(req, res.clone());
        }
        return res;
      } catch (err) {
        const cachedJs = await caches.match(req, { ignoreSearch: true });
        return cachedJs || Response.error();
      }
    }
    // Statische bestanden: eerst cache, anders netwerk (en runtime cachen).
    const cached = await caches.match(req);
    if (cached) return cached;
    try {
      const res = await fetch(req);
      if (res && res.status === 200 && cachebaar(url)) {
        const c = await caches.open(CACHE);
        c.put(req, res.clone());
      }
      return res;
    } catch (err) {
      return Response.error();
    }
  })());
});
