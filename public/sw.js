/* global self, caches, fetch, URL, Response */
const CACHE_VERSION = 'v2';
const APP_SHELL_CACHE = `bookish-shell-${CACHE_VERSION}`;
const STATIC_CACHE = `bookish-static-${CACHE_VERSION}`;
// Pin font and cover caches independently of build digest so deploys never wipe
// cached book covers or Google Fonts.
const FONT_CACHE = 'bookish-fonts-v2';
const COVER_CACHE = 'bookish-covers-v2';
const OPAQUE_COVER_CACHE = 'bookish-covers-opaque-v2';

const ACTIVE_CACHES = [
  APP_SHELL_CACHE,
  STATIC_CACHE,
  FONT_CACHE,
  COVER_CACHE,
  OPAQUE_COVER_CACHE,
];

const CORE_SHELL_URLS = [
  '/',
  '/index.html',
  '/boot-recovery.js',
  '/manifest.webmanifest',
  '/icon-192.png',
];
const WARM_OFFLINE_BATCH_SIZE = 4;
const MAX_COVER_CACHE_ENTRIES = 500;
const MAX_OPAQUE_COVER_CACHE_ENTRIES = 25;
const COVER_TRIM_INTERVAL = 10;
let coverWritesSinceTrim = 0;
const SHARE_TARGET_DB_NAME = 'bookish-share-target-v1';
const SHARE_TARGET_STORE_NAME = 'incoming';
const SHARE_TARGET_LATEST_KEY = 'latest';
const SHARE_TARGET_MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per file
const SHARE_TARGET_MAX_TOTAL_BYTES = 20 * 1024 * 1024; // 20 MB total
const SHARE_TARGET_MAX_TEXT_CHARS = 16_384;
const SHARE_TARGET_ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/gif',
  'text/plain',
]);

function isShareTargetOriginAllowed(request) {
  try {
    const originHeader = request.headers.get('origin');
    if (originHeader !== null && originHeader !== '') {
      if (originHeader === 'null') {
        return false;
      }
      if (new URL(originHeader).origin !== self.location.origin) {
        return false;
      }
    }
    const referrer = request.referrer || request.headers.get('referer') || '';
    if (
      referrer &&
      referrer !== 'about:client' &&
      referrer !== 'no-referrer' &&
      (referrer.startsWith('http://') || referrer.startsWith('https://'))
    ) {
      if (new URL(referrer).origin !== self.location.origin) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function openShareTargetDb() {
  return new Promise((resolve, reject) => {
    if (!self.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = self.indexedDB.open(SHARE_TARGET_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_TARGET_STORE_NAME)) {
        db.createObjectStore(SHARE_TARGET_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error || new Error('Failed to open Share Target DB'));
  });
}

async function saveIncomingSharePayload(payload) {
  const db = await openShareTargetDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SHARE_TARGET_STORE_NAME, 'readwrite');
    tx.objectStore(SHARE_TARGET_STORE_NAME).put(
      payload,
      SHARE_TARGET_LATEST_KEY,
    );
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to write Share Target payload'));
    };
  });
}

async function trimCache(cacheName, maxItems) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxItems) {
      const excess = keys.length - maxItems;
      for (let i = 0; i < excess; i++) {
        await cache.delete(keys[i]);
      }
    }
  } catch {
    // Ignore storage quota or eviction errors
  }
}

async function shouldUpdateAppShellCache(
  shellCache,
  networkResponse,
  htmlPreview,
) {
  const existingShell = await shellCache.match('/');
  if (!existingShell) {
    return true;
  }
  const incomingEtag = networkResponse.headers.get('etag');
  const cachedEtag = existingShell.headers
    ? existingShell.headers.get('etag')
    : null;
  if (incomingEtag && cachedEtag) {
    return incomingEtag !== cachedEtag;
  }
  const existingHtml = await existingShell.text().catch(() => '');
  return existingHtml !== htmlPreview;
}

async function evictStaleAppShell() {
  try {
    const shellCache = await caches.open(APP_SHELL_CACHE);
    await Promise.all([
      shellCache.delete('/'),
      shellCache.delete('/index.html'),
    ]);
  } catch {
    // Ignore cache deletion errors
  }
}

function isCacheableStaticResponse(url, response) {
  if (!response || !response.ok) {
    return false;
  }
  const contentType = (
    response.headers.get('content-type') || ''
  ).toLowerCase();
  if (url.pathname.endsWith('.js') || url.pathname.endsWith('.mjs')) {
    return contentType.includes('javascript');
  }
  if (url.pathname.endsWith('.css')) {
    return contentType.includes('text/css');
  }
  return !contentType.includes('text/html');
}

self.addEventListener('install', event => {
  event.waitUntil(
    (async () => {
      try {
        const shellCache = await caches.open(APP_SHELL_CACHE);
        await Promise.allSettled(
          CORE_SHELL_URLS.map(url =>
            fetch(url, {cache: 'no-cache'}).then(res => {
              if (res && res.ok) {
                return shellCache.put(url, res);
              }
              return undefined;
            }),
          ),
        );
      } catch {
        // Ignore offline install errors
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        // Retain the most recent previous static cache for one deploy cycle so open tabs
        // navigating to an unvisited lazy chunk don't immediately hit 404 mid-session.
        const priorStaticCaches = keys.filter(
          key => key.startsWith('bookish-static-') && key !== STATIC_CACHE,
        );
        const preservedPriorStatic =
          priorStaticCaches.length > 0
            ? priorStaticCaches[priorStaticCaches.length - 1]
            : null;
        await Promise.all(
          keys.map(key => {
            if (!ACTIVE_CACHES.includes(key) && key !== preservedPriorStatic) {
              return caches.delete(key);
            }
            return Promise.resolve(false);
          }),
        );
      } catch {
        // Ignore cleanup errors
      }
      await self.clients.claim();
    })(),
  );
});

function isBypassedExternalService(url) {
  const host = url.hostname.toLowerCase();
  return (
    host.includes('identitytoolkit.googleapis.com') ||
    host.includes('securetoken.googleapis.com') ||
    host.includes('firestore.googleapis.com') ||
    host.includes('generativelanguage.googleapis.com') ||
    host.includes('aistudio.google.com') ||
    host.includes('maps.googleapis.com') ||
    host.includes('maps.gstatic.com') ||
    host.includes('khms0.googleapis.com') ||
    host.includes('khms1.googleapis.com')
  );
}

function isCoverOrExternalImage(url, request) {
  if (isBypassedExternalService(url)) {
    return false;
  }
  if (url.origin === self.location.origin) {
    return url.pathname.startsWith('/api/media/cover');
  }
  if (request.destination === 'image') {
    return true;
  }
  const host = url.hostname.toLowerCase();
  return (
    host.includes('books.google.com') ||
    host.includes('googleusercontent.com') ||
    host.includes('covers.openlibrary.org') ||
    host.includes('openlibrary.org') ||
    host.includes('firebasestorage.googleapis.com')
  );
}

self.addEventListener('fetch', event => {
  const {request} = event;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (
    request.method === 'POST' &&
    url.origin === self.location.origin &&
    url.pathname === '/share-target'
  ) {
    event.respondWith(
      (async () => {
        if (!isShareTargetOriginAllowed(request)) {
          return new Response('Forbidden: Cross-origin share target request', {
            status: 403,
            headers: {'Content-Type': 'text/plain; charset=utf-8'},
          });
        }
        try {
          const contentLengthHeader = request.headers.get('content-length');
          if (contentLengthHeader) {
            const declaredBytes = Number(contentLengthHeader);
            if (
              Number.isFinite(declaredBytes) &&
              declaredBytes > SHARE_TARGET_MAX_TOTAL_BYTES
            ) {
              return new Response('Payload Too Large', {
                status: 413,
                headers: {'Content-Type': 'text/plain; charset=utf-8'},
              });
            }
          }

          const formData = await request.formData();
          const title = String(formData.get('title') || '')
            .trim()
            .slice(0, SHARE_TARGET_MAX_TEXT_CHARS);
          const text = String(formData.get('text') || '')
            .trim()
            .slice(0, SHARE_TARGET_MAX_TEXT_CHARS);
          const sharedUrl = String(formData.get('url') || '')
            .trim()
            .slice(0, 2048);
          const files = formData.getAll('photos');
          let totalFileBytes = 0;
          let primaryFile = null;

          for (const item of files) {
            if (!item || typeof item !== 'object' || !('size' in item)) {
              continue;
            }
            const fileSize = Number(item.size || 0);
            if (!Number.isFinite(fileSize) || fileSize <= 0) {
              continue;
            }
            if (fileSize > SHARE_TARGET_MAX_FILE_BYTES) {
              return new Response('Shared file exceeds 10MB limit', {
                status: 413,
                headers: {'Content-Type': 'text/plain; charset=utf-8'},
              });
            }
            totalFileBytes += fileSize;
            if (totalFileBytes > SHARE_TARGET_MAX_TOTAL_BYTES) {
              return new Response('Total shared payload exceeds 20MB limit', {
                status: 413,
                headers: {'Content-Type': 'text/plain; charset=utf-8'},
              });
            }
            const rawMime =
              typeof item.type === 'string'
                ? item.type.split(';')[0].trim().toLowerCase()
                : '';
            if (!rawMime || !SHARE_TARGET_ALLOWED_MIME_TYPES.has(rawMime)) {
              return new Response(
                `Unsupported shared media type: ${rawMime || 'unknown'}`,
                {
                  status: 415,
                  headers: {'Content-Type': 'text/plain; charset=utf-8'},
                },
              );
            }
            if (!primaryFile) {
              primaryFile = item;
            }
          }

          await saveIncomingSharePayload({
            title,
            text,
            url: sharedUrl,
            fileBlob: primaryFile || null,
            fileName:
              primaryFile && typeof primaryFile.name === 'string'
                ? primaryFile.name
                : '',
            fileType:
              primaryFile && typeof primaryFile.type === 'string'
                ? primaryFile.type
                : '',
            receivedAtMs: Date.now(),
          });
          return Response.redirect(
            new URL(
              '/share-target?received=1',
              self.location.origin,
            ).toString(),
            303,
          );
        } catch {
          return Response.redirect(
            new URL('/share-target?error=1', self.location.origin).toString(),
            303,
          );
        }
      })(),
    );
    return;
  }

  if (request.method !== 'GET') {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return;
  }

  if (isBypassedExternalService(url)) {
    return;
  }

  // Never intercept API, tRPC, plain-Markdown agent docs, SW scripts, AI Studio auth-bridge paths, Vite dev/?import endpoints, or cache-busted reloads
  const requestedFormat = (url.searchParams.get('format') || '').toLowerCase();
  if (
    url.pathname === '/sw.js' ||
    url.pathname === '/llms.txt' ||
    url.pathname === '/firebase-applet-config.json' ||
    url.pathname.startsWith('/.well-known/') ||
    url.pathname.startsWith('/trpc') ||
    (url.pathname.startsWith('/api/') &&
      !url.pathname.startsWith('/api/media/cover')) ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/') ||
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/__vite') ||
    url.pathname.startsWith('/__aistudio') ||
    url.pathname.startsWith('/__cookie_check') ||
    url.pathname.startsWith('/_aistudio-iframe') ||
    requestedFormat === 'md' ||
    requestedFormat === 'markdown' ||
    url.searchParams.has('import') ||
    url.searchParams.has('__aistudio_auth_token') ||
    url.searchParams.has('_cb')
  ) {
    return;
  }

  // 1. HTML Navigation Requests: Network-First with Offline App-Shell Fallback
  if (
    request.mode === 'navigate' ||
    request.destination === 'document' ||
    (request.headers.get('accept') || '').includes('text/html')
  ) {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetch(request);
          // Preserve auth redirects (e.g. Cloud Run / AI Studio cookie handshake) untouched
          if (
            networkResponse.type === 'opaqueredirect' ||
            (networkResponse.status >= 300 && networkResponse.status < 400)
          ) {
            return networkResponse;
          }
          const contentType = (
            networkResponse.headers.get('content-type') || ''
          ).toLowerCase();
          if (networkResponse.ok && contentType.includes('text/html')) {
            const htmlPreview = await networkResponse
              .clone()
              .text()
              .catch(() => '');
            if (htmlPreview.includes('id="root"')) {
              const shellCache = await caches.open(APP_SHELL_CACHE);
              const needsWrite = await shouldUpdateAppShellCache(
                shellCache,
                networkResponse,
                htmlPreview,
              );
              if (needsWrite) {
                await shellCache.put('/', networkResponse.clone());
                await shellCache.put('/index.html', networkResponse.clone());
              }
              return networkResponse;
            }
          }
          if (networkResponse.status >= 500) {
            const shellCache = await caches.open(APP_SHELL_CACHE);
            const cachedRoot =
              (await shellCache.match('/')) ||
              (await shellCache.match('/index.html'));
            if (cachedRoot) {
              return cachedRoot;
            }
          }
          return networkResponse;
        } catch {
          const shellCache = await caches.open(APP_SHELL_CACHE);
          const cachedRoot =
            (await shellCache.match('/')) ||
            (await shellCache.match('/index.html')) ||
            (await caches.match('/')) ||
            (await caches.match('/index.html'));
          if (cachedRoot) {
            return cachedRoot;
          }
          return new Response(
            '<!doctype html><html><body><h1>Offline</h1><p>Please connect to the internet once to initialize the book(ish) offline archive.</p></body></html>',
            {
              status: 503,
              headers: {'Content-Type': 'text/html; charset=utf-8'},
            },
          );
        }
      })(),
    );
    return;
  }

  // 2. Google Fonts: Cache-First
  if (
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com' ||
    request.destination === 'font'
  ) {
    event.respondWith(
      (async () => {
        const fontCache = await caches.open(FONT_CACHE);
        const cached = await fontCache.match(request);
        if (cached) {
          return cached;
        }
        try {
          const response = await fetch(request);
          if (response && (response.ok || response.type === 'opaque')) {
            await fontCache.put(request, response.clone());
          }
          return response;
        } catch {
          return new Response('', {status: 504, statusText: 'Offline'});
        }
      })(),
    );
    return;
  }

  // 3. Book Covers & External Images: Cache-First (immutable cover URLs)
  // Keep CORS-readable covers in COVER_CACHE (up to 500) and isolate opaque responses
  // into OPAQUE_COVER_CACHE (strictly capped at 25 to avoid Chromium ~7MB/entry quota padding).
  if (isCoverOrExternalImage(url, request)) {
    event.respondWith(
      (async () => {
        const [coverCache, opaqueCoverCache] = await Promise.all([
          caches.open(COVER_CACHE),
          caches.open(OPAQUE_COVER_CACHE),
        ]);
        const cached =
          (await coverCache.match(request)) ||
          (await opaqueCoverCache.match(request));
        if (cached) {
          return cached;
        }

        try {
          const response = await fetch(request);
          if (response) {
            if (response.type === 'opaque') {
              const writeTask = (async () => {
                await opaqueCoverCache.put(request, response.clone());
                await coverCache.delete(request).catch(() => false);
                await trimCache(
                  OPAQUE_COVER_CACHE,
                  MAX_OPAQUE_COVER_CACHE_ENTRIES,
                );
              })();
              if (typeof event.waitUntil === 'function') {
                event.waitUntil(writeTask);
              } else {
                await writeTask;
              }
            } else if (response.ok) {
              coverWritesSinceTrim += 1;
              const shouldTrim = coverWritesSinceTrim >= COVER_TRIM_INTERVAL;
              if (shouldTrim) {
                coverWritesSinceTrim = 0;
              }
              const writeTask = (async () => {
                await coverCache.put(request, response.clone());
                await opaqueCoverCache.delete(request).catch(() => false);
                if (shouldTrim) {
                  await trimCache(COVER_CACHE, MAX_COVER_CACHE_ENTRIES);
                }
              })();
              if (typeof event.waitUntil === 'function') {
                event.waitUntil(writeTask);
              } else {
                await writeTask;
              }
            }
            return response;
          }
        } catch {
          // Fall through to offline 504 below
        }
        return new Response('', {status: 504, statusText: 'Offline'});
      })(),
    );
    return;
  }

  // 4. Same-origin Static Bundles & Assets (/assets/*, manifest, icons)
  if (url.origin === self.location.origin) {
    const isHashedProdAsset = url.pathname.startsWith('/assets/');
    event.respondWith(
      (async () => {
        const staticCache = await caches.open(STATIC_CACHE);
        if (isHashedProdAsset) {
          const cached = await staticCache.match(request);
          if (cached) {
            return cached;
          }
        }
        try {
          const response = await fetch(request);
          if (isCacheableStaticResponse(url, response)) {
            await staticCache.put(request, response.clone());
          } else if (
            isHashedProdAsset &&
            (response.status === 404 ||
              response.headers.get('x-bookish-stale-asset') === '1')
          ) {
            // Stale HTML shell referenced an obsolete build hash: evict cached shell immediately
            await evictStaleAppShell();
          }
          return response;
        } catch {
          const cached =
            (await staticCache.match(request)) ||
            (await staticCache.match(url.pathname));
          if (cached) {
            return cached;
          }
          return new Response('', {status: 504, statusText: 'Offline'});
        }
      })(),
    );
  }
});

async function warmOfflineChunks(explicitUrls) {
  try {
    let urls = [];
    if (Array.isArray(explicitUrls)) {
      urls = explicitUrls;
    } else {
      const manifestRes = await fetch('/offline-chunks.json', {
        cache: 'no-cache',
      });
      if (!manifestRes || !manifestRes.ok) {
        return;
      }
      const parsed = await manifestRes.json().catch(() => null);
      if (parsed && Array.isArray(parsed.chunks)) {
        urls = parsed.chunks;
      }
    }

    const sanitizedUrls = [];
    for (const rawUrl of urls) {
      if (typeof rawUrl !== 'string' || !rawUrl.startsWith('/')) {
        continue;
      }
      try {
        const resolved = new URL(rawUrl, self.location.origin);
        if (resolved.origin !== self.location.origin) {
          continue;
        }
        sanitizedUrls.push(resolved.pathname);
      } catch {
        // Ignore malformed URL entries
      }
    }

    if (sanitizedUrls.length === 0) {
      return;
    }

    const staticCache = await caches.open(STATIC_CACHE);
    for (let i = 0; i < sanitizedUrls.length; i += WARM_OFFLINE_BATCH_SIZE) {
      const batch = sanitizedUrls.slice(i, i + WARM_OFFLINE_BATCH_SIZE);
      await Promise.allSettled(
        batch.map(async pathname => {
          const resolvedUrl = new URL(pathname, self.location.origin);
          const absoluteUrl = resolvedUrl.toString();
          const existing =
            (await staticCache.match(absoluteUrl)) ||
            (await staticCache.match(pathname));
          if (existing) {
            return;
          }
          const res = await fetch(absoluteUrl);
          if (isCacheableStaticResponse(resolvedUrl, res)) {
            await staticCache.put(absoluteUrl, res.clone());
          }
        }),
      );
    }
  } catch {
    // Ignore offline or transient warming errors
  }
}

self.addEventListener('message', event => {
  const data = event && event.data;
  if (!data || typeof data !== 'object') {
    return;
  }
  if (data.type === 'WARM_OFFLINE_CHUNKS') {
    const task = warmOfflineChunks(data.urls);
    if (typeof event.waitUntil === 'function') {
      event.waitUntil(task);
    }
  }
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && typeof event.notification.data.url === 'string'
      ? event.notification.data.url
      : '/') || '/';

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of windowClients) {
        if (client.url && 'focus' in client) {
          try {
            const clientOrigin = new URL(client.url).origin;
            if (clientOrigin === self.location.origin) {
              if (
                'navigate' in client &&
                typeof client.navigate === 'function'
              ) {
                await client.navigate(targetUrl).catch(() => undefined);
              }
              return client.focus();
            }
          } catch {
            // Ignore malformed client URLs
          }
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })(),
  );
});
