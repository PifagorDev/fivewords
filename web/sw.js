// SPDX-License-Identifier: AGPL-3.0-only

// Меняй версию при любом изменении файлов SHELL: иначе PWA останется на старом кэше.
const CACHE = 'fivewords-shell-v36';
const SHELL = [
  '/',
  '/index.html',
  '/about.html',
  '/offline.html',
  '/manifest.webmanifest',
  '/css/tokens.css',
  '/css/fonts.css',
  '/css/app.css',
  '/css/extra.css',
  '/js/app.js',
  '/js/about-sheet.js',
  '/js/api.js',
  '/js/clipboard.js',
  '/js/donate-data.js',
  '/js/donate-sheet.js',
  '/js/sheet.js',
  '/js/storage.js',
  '/js/toast.js',
  '/js/device-check.js',
  '/js/worker-client.js',
  '/js/crypto-worker.js',
  '/js/room-crypto.js',
  '/js/room.js',
  '/js/slots.js',
  '/js/protocol.js',
  '/js/i18n.js',
  '/js/page-i18n.js',
  '/js/word-script.js',
  '/locales/ru.json',
  '/locales/en.json',
  '/assets/tiny.wasm',
  '/assets/icon.svg',
  '/assets/donate/usdt.svg',
  '/assets/donate/btc.svg',
  '/assets/donate/gram.svg',
  '/assets/donate/sol.svg',
  '/assets/donate/xmr.svg',
  '/assets/donate/ltc.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // cache: 'reload' обходит HTTP-кэш: новая версия SW не должна
      // складывать в кэш старые JS/CSS/локали с max-age.
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Ответы API не кэшируются и не перехватываются никогда.
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        // Офлайн: сначала кэш этого же адреса (например, /about.html), затем
        // главная — только для корня, для остальных путей — «Нужен интернет».
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (url.pathname === '/' || url.pathname === '/index.html') {
          const index = await caches.match('/index.html');
          if (index) return index;
        }
        const offline = await caches.match('/offline.html');
        return offline ?? caches.match('/index.html');
      }),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (!response.ok) return response;
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
        return response;
      });
    }),
  );
});
