import {resetClientQueryCaches} from '../lib/queryClient';

export interface HardResetResult {
  unregisteredSwCount: number;
  deletedCacheCount: number;
}

/**
 * Purges Service Worker registrations, `bookish-*` CacheStorage buckets,
 * in-memory `EntityCacheStore` + TanStack Query state, and `bookish-cache-v3`
 * IndexedDB shards, then optionally reloads the window cleanly.
 */
export async function purgeServiceWorkerAndRebuildCaches(options?: {
  reload?: boolean;
}): Promise<HardResetResult> {
  await resetClientQueryCaches();

  let unregisteredSwCount = 0;
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      const results = await Promise.all(
        registrations.map(reg => reg.unregister()),
      );
      unregisteredSwCount = results.filter(Boolean).length;
    } catch {
      // Ignore SW unregister errors in restricted contexts
    }
  }

  let deletedCacheCount = 0;
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const keys = await window.caches.keys();
      const targetKeys = keys.filter(key => key.startsWith('bookish-'));
      const deleted = await Promise.all(
        targetKeys.map(key => window.caches.delete(key)),
      );
      deletedCacheCount = deleted.filter(Boolean).length;
    } catch {
      // Ignore CacheStorage errors
    }
  }

  if (options?.reload !== false && typeof window !== 'undefined') {
    window.location.reload();
  }

  return {unregisteredSwCount, deletedCacheCount};
}
