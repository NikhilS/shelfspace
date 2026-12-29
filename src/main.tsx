import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {App} from './App';
import './index.css';
import {readAuthShellSnapshot} from './lib/authTokenCache';
import {
  preloadCoreRouteChunks,
  preloadRouteByPathname,
  shouldSkipBackgroundPreload,
} from './lib/routePreload';

const bootStart =
  typeof window !== 'undefined' &&
  typeof window.__BOOKISH_BOOT_START__ === 'number'
    ? window.__BOOKISH_BOOT_START__
    : Date.now();

console.info(
  `[boot] main.tsx initialized (+${Date.now() - bootStart}ms) | mode=${import.meta.env.MODE} | url=${typeof window !== 'undefined' ? window.location.pathname : '/'}`,
);

// Kick off active route lazy JS chunk download immediately at t=0ms in parallel with
// Firebase Auth and IndexedDB priority shard restoration instead of waiting on PrivateRouteShell.
if (typeof window !== 'undefined') {
  const initialPathname = window.location.pathname || '/';
  const isPublicEntryRoute =
    initialPathname.startsWith('/login') ||
    initialPathname.startsWith('/developers') ||
    initialPathname.startsWith('/oauth/authorize');
  if (isPublicEntryRoute || readAuthShellSnapshot() !== null) {
    preloadRouteByPathname(initialPathname);
  }
}

function scheduleIdleWork(callback: () => void): void {
  if (typeof window === 'undefined') {
    return;
  }
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(callback, {timeout: 3000});
    return;
  }
  setTimeout(callback, 1500);
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.DEV) {
    void navigator.serviceWorker
      .getRegistrations()
      .then(registrations =>
        Promise.all(registrations.map(reg => reg.unregister())),
      )
      .catch(() => {});
    if ('caches' in window) {
      void caches
        .keys()
        .then(keys => Promise.all(keys.map(key => caches.delete(key))))
        .catch(() => {});
    }
    scheduleIdleWork(() => {
      preloadCoreRouteChunks();
    });
  } else {
    window.addEventListener('load', () => {
      void navigator.serviceWorker
        .register('/sw.js', {scope: '/'})
        .then(reg => {
          void reg.update().catch(() => {});
          scheduleIdleWork(() => {
            preloadCoreRouteChunks();
            if (!shouldSkipBackgroundPreload()) {
              const swTarget =
                navigator.serviceWorker.controller || reg.active || reg.waiting;
              if (swTarget && typeof swTarget.postMessage === 'function') {
                swTarget.postMessage({type: 'WARM_OFFLINE_CHUNKS'});
              }
            }
          });
        })
        .catch(err => {
          console.warn('[boot] Service Worker registration skipped:', err);
          scheduleIdleWork(() => {
            preloadCoreRouteChunks();
          });
        });
    });
  }
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  console.error('[boot] Fatal: #root element not found in document!');
} else if (typeof window === 'undefined' || !window.__BOOKISH_BOOTED__) {
  if (typeof window !== 'undefined') {
    window.__BOOKISH_BOOTED__ = true;
    try {
      sessionStorage.removeItem('__bookish_boot_recovery_ts');
      sessionStorage.removeItem('__bookish_stale_asset_reload');
    } catch {
      // Ignore storage access errors in restricted browsing contexts
    }
    try {
      if (
        typeof window.name === 'string' &&
        window.name.startsWith('__bookish_cb:')
      ) {
        window.name = '';
      }
    } catch {
      // Ignore window.name access errors
    }
    try {
      const currentUrl = new URL(window.location.href);
      if (currentUrl.searchParams.has('_cb')) {
        currentUrl.searchParams.delete('_cb');
        window.history.replaceState(
          window.history.state,
          '',
          `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`,
        );
      }
    } catch {
      // Ignore URL normalization errors
    }
  }
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  console.info(`[boot] React root mounted (+${Date.now() - bootStart}ms)`);
}
