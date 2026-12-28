import type {QueryClient} from '@tanstack/react-query';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import {resolveQueryShardKey} from './idbQueryShardPersister';
import {queryClient as defaultQueryClient} from './queryClient';

interface TrpcErrorLike {
  data?: {code?: unknown} | null;
  shape?: {data?: {code?: unknown} | null} | null;
  message?: unknown;
}

/**
 * Returns true when an error represents an authoritative server denial (`FORBIDDEN`
 * or `NOT_FOUND`), distinguishing access revocation / deletion from transient offline
 * or 5xx network failures.
 */
export function isRevokedLibraryError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const candidate = error as TrpcErrorLike;
  const code = candidate.data?.code ?? candidate.shape?.data?.code ?? undefined;
  if (code === 'FORBIDDEN' || code === 'NOT_FOUND') {
    return true;
  }

  if (typeof candidate.message === 'string') {
    const msg = candidate.message;
    if (
      msg.includes(
        'Access denied: You do not have permission to access library',
      ) ||
      msg.includes('Forbidden: Required role') ||
      /^Library '[^']+' not found$/i.test(msg.trim())
    ) {
      return true;
    }
  }

  return false;
}

interface UtilsInvalidateLike {
  library?: {
    list?: {
      invalidate?: () => unknown;
    };
  };
}

/**
 * Purges all cached library metadata, book lists, book details, and reviews for a
 * revoked/left/deleted library across `useEntityCacheStore`, TanStack Query memory,
 * and `bookish-cache-v3` IndexedDB shards (`library:<id>` and `book-detail:<id>:*`).
 */
export function purgeRevokedLibraryCache(
  libraryId: string,
  utils?: unknown,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  if (!libraryId) {
    return;
  }

  useEntityCacheStore.getState().removeLibrary(libraryId);

  targetQueryClient.removeQueries({
    predicate: query => {
      const key = query.queryKey;
      if (
        Array.isArray(key) &&
        key[0] === 'libraryPermissions' &&
        key[1] === libraryId
      ) {
        return true;
      }
      const shardKey = resolveQueryShardKey(key);
      return (
        shardKey === `library:${libraryId}` ||
        Boolean(shardKey?.startsWith(`book-detail:${libraryId}:`))
      );
    },
  });

  const typedUtils = utils as UtilsInvalidateLike | undefined;
  void typedUtils?.library?.list?.invalidate?.();
}
