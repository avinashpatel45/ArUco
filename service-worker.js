/**
 * service-worker.js
 * Glass Fragment Analyzer — Service Worker
 * Cache-first strategy for full offline operation
 */

const CACHE_NAME = 'glass-analyzer-v1.2';

// All assets to pre-cache on install
const PRE_CACHE_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/worker.js',
  '/db.js',
  '/validation.js',
  '/ui.js',
  '/manifest.json',
  '/opencv/opencv.js',
  '/tf-model/model.json',
  '/tf-model/weights.bin',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

// ── Install: pre-cache all assets ──────────────────────────────────────────
self.addEventListener('install', (event) => {
  console.log('[SW] Installing v' + CACHE_NAME);
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Cache assets individually so one failure doesn't block all
      const results = await Promise.allSettled(
        PRE_CACHE_ASSETS.map((url) =>
          cache.add(url).catch((err) => {
            console.warn(`[SW] Failed to cache ${url}:`, err.message);
          })
        )
      );
      const failed = results.filter((r) => r.status === 'rejected').length;
      console.log(`[SW] Pre-cached ${PRE_CACHE_ASSETS.length - failed} assets`);
    }).then(() => self.skipWaiting())
  );
});

// ── Activate: clean up old caches ──────────────────────────────────────────
self.addEventListener('activate', (event) => {
  console.log('[SW] Activating');
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => {
            console.log('[SW] Deleting old cache:', key);
            return caches.delete(key);
          })
      )
    ).then(() => self.clients.claim())
  );
});

// ── Fetch: cache-first with network fallback ───────────────────────────────
self.addEventListener('fetch', (event) => {
  // Skip non-GET and cross-origin requests
  if (event.request.method !== 'GET') return;
  if (!event.request.url.startsWith(self.location.origin)) return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) {
        // Serve from cache immediately
        return cached;
      }

      // Not cached — try network, then cache the response
      return fetch(event.request)
        .then((response) => {
          if (!response || response.status !== 200 || response.type === 'opaque') {
            return response;
          }
          // Clone because response is a stream — can only be consumed once
          const toCache = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, toCache));
          return response;
        })
        .catch(() => {
          // Network failed and not cached — return offline fallback for HTML
          if (event.request.headers.get('accept')?.includes('text/html')) {
            return caches.match('/index.html');
          }
          return new Response('Offline', { status: 503 });
        });
    })
  );
});

// ── Message handler for manual cache update ────────────────────────────────
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
