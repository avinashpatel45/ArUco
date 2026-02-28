/**
 * GlassAnalyzer Service Worker
 * Provides full offline capability after first load.
 */

const CACHE_NAME = 'glass-analyzer-v1';
const RUNTIME_CACHE = 'glass-runtime-v1';

// Core assets to cache on install
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];

// Large assets cached on first use (not blocking install)
const LAZY_ASSETS = [
  '/opencv/opencv.js',
  'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.15.0/dist/tf.min.js'
];

// ── Install ──
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        console.log('[SW] Pre-caching core assets');
        return cache.addAll(PRECACHE_ASSETS);
      })
      .then(() => self.skipWaiting())
  );
});

// ── Activate ──
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames
          .filter(name => name !== CACHE_NAME && name !== RUNTIME_CACHE)
          .map(name => {
            console.log('[SW] Deleting old cache:', name);
            return caches.delete(name);
          })
      );
    }).then(() => self.clients.claim())
  );
});

// ── Fetch Strategy ──
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET
  if (request.method !== 'GET') return;

  // Skip chrome-extension and other non-http
  if (!url.protocol.startsWith('http')) return;

  event.respondWith(handleFetch(request));
});

async function handleFetch(request) {
  const url = new URL(request.url);

  // Cache-first for core app assets (same origin)
  if (url.origin === self.location.origin) {
    const cached = await caches.match(request);
    if (cached) return cached;

    // Try network then cache
    try {
      const response = await fetch(request);
      if (response.ok) {
        const cache = await caches.open(CACHE_NAME);
        cache.put(request, response.clone());
      }
      return response;
    } catch {
      return new Response('Offline — resource not cached', { status: 503 });
    }
  }

  // Stale-while-revalidate for CDN assets (TF.js, etc.)
  const cached = await caches.match(request);

  const networkFetch = fetch(request).then(response => {
    if (response.ok) {
      caches.open(RUNTIME_CACHE).then(cache => {
        cache.put(request, response.clone());
      });
    }
    return response;
  }).catch(() => null);

  if (cached) {
    // Return cache immediately, update in background
    networkFetch; // trigger background update
    return cached;
  }

  // No cache — must fetch
  const response = await networkFetch;
  if (response) return response;

  return new Response('Offline — CDN resource not cached yet', {
    status: 503,
    headers: { 'Content-Type': 'text/plain' }
  });
}

// ── Background Sync (future reports queue) ──
self.addEventListener('sync', event => {
  if (event.tag === 'sync-reports') {
    event.waitUntil(syncReports());
  }
});

async function syncReports() {
  // Placeholder: in a connected deployment, sync reports to server
  console.log('[SW] Background sync triggered (offline-only mode)');
}
