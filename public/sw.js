const CACHE_PREFIX = 'sokerireport-shell-';
const CACHE = `${CACHE_PREFIX}v7`;
const SHARE_CACHE = 'sokerireport-share';
const BASE = new URL('./', self.location.href).pathname;
const PRECACHE = [
  BASE,
  `${BASE}manifest.webmanifest`,
  `${BASE}icons/icon-192.png`,
  `${BASE}icons/icon-512.png`,
  `${BASE}fonts/inter-latin.woff2`,
  `${BASE}fonts/inter-latin-ext.woff2`,
  `${BASE}fonts/manrope-latin.woff2`,
  `${BASE}fonts/manrope-latin-ext.woff2`,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = new Set();
      // One missing optional asset must not fail the whole install.
      const add = (url) => {
        const href = new URL(url, `${self.location.origin}${BASE}`).href;
        cached.add(href);
        return cache.add(href).catch(() => {});
      };
      await Promise.all(PRECACHE.map(add));

      // The build writes every hashed asset to sw-assets.json. The PDF path needs
      // it: pdf.js and its 1.3 MB worker are lazy imports, so they are absent from
      // index.html and a visitor who opens a PDF offline would otherwise fail.
      // (pdfjs-dist's WASM decoders only serve image data, never text extraction,
      // and the build emits none of them.)
      try {
        const response = await fetch(`${BASE}sw-assets.json`, { cache: 'no-store' });
        if (response.ok) {
          const assets = await response.json();
          if (Array.isArray(assets)) {
            await Promise.all(assets.filter((asset) => typeof asset === 'string').map(add));
          }
        }
      } catch {
        /* fall back to the document below */
      }

      // The first page load happens before this worker controls it, so collect the
      // hashed scripts and styles from the document here. Without this a cold
      // offline load has the HTML but no app to run in it. The manifest above
      // already covers these; the scan keeps an older build working.
      try {
        const response = await fetch(`${BASE}index.html`, { cache: 'no-store' });
        if (response.ok) {
          const html = await response.text();
          const assets = new Set();
          for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
            const value = match[1];
            if (!/\.(?:js|css|woff2?)(?:\?|$)/.test(value)) continue;
            try {
              const href = new URL(value, `${self.location.origin}${BASE}`).href;
              if (!cached.has(href)) assets.add(href);
            } catch {
              /* ignore malformed asset URLs */
            }
          }
          await Promise.all([...assets].map((url) => cache.add(url).catch(() => {})));
        }
      } catch {
        /* the shell is still cached; a later load fills the assets in */
      }

      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        // Only this app's own shell caches are versioned. Other projects hosted
        // on the same origin and the pending-share cache must survive an update.
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (
    request.method === 'POST' &&
    url.origin === self.location.origin &&
    url.pathname === `${BASE}share-target`
  ) {
    event.respondWith(
      (async () => {
        try {
          const form = await request.formData();
          const file = form.get('file');
          if (file && typeof file !== 'string') {
            const cache = await caches.open(SHARE_CACHE);
            const name = encodeURIComponent(file.name || 'shared.csv');
            await cache.put(
              new Request(`${self.location.origin}${BASE}__shared/${name}`),
              new Response(file, {
                headers: { 'content-type': file.type || 'text/csv' },
              }),
            );
          }
        } catch {
          // A malformed share still returns to the app.
        }
        return Response.redirect(`${self.location.origin}${BASE}?shared=1`, 303);
      })(),
    );
    return;
  }

  if (request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    // Network-first, but always refresh the cached shell so a later offline
    // visit does not point at assets from a previous build.
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(BASE, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => (await caches.match(BASE)) ?? (await caches.match(request)) ?? Response.error()),
    );
    return;
  }

  // Vite fingerprints everything under assets/, so those files are immutable
  // and safe cache-first. Icons, fonts and the manifest keep stable names:
  // serve the cached copy immediately, then refresh it in the background.
  if (url.pathname.startsWith(`${BASE}assets/`)) {
    event.respondWith(
      // ignoreVary: the install-time request and the page's own request can differ
      // in Accept-Encoding and mode, and a Vary mismatch would send an offline
      // visitor to the network for a file that is sitting right there in the cache.
      caches.match(request, { ignoreSearch: true, ignoreVary: true }).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        });
      }),
    );
    return;
  }

  event.respondWith(
    // Same Vary problem as the assets above: icons and fonts are precached, so an
    // offline visit must read them from the cache rather than fall back to the network.
    caches.match(request, { ignoreSearch: true, ignoreVary: true }).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => cached ?? Response.error());

      return cached ?? network;
    }),
  );
});
