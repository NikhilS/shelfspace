import type {QueryClient} from '@tanstack/react-query';
import type {BookRecommendationItem} from '../schemas/recommendation';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import type {
  Library,
  ReadingShelfSummary,
  TrackedBookItem,
  UnreadLibraryBookItem,
} from '../types';
import {
  deletePersistedLibraryShards,
  extractProcedureAndInput,
  resolveQueryShardKey,
} from './idbQueryShardPersister';
import {
  getActivePersistenceUid,
  queryClient as defaultQueryClient,
} from './queryClient';
import type {ReadingStatusCacheUtils} from './reading-status-cache';

interface TrpcErrorLike {
  data?: {code?: unknown} | null;
  shape?: {data?: {code?: unknown} | null} | null;
  message?: unknown;
}

const libraryEvictionHandlers = new Set<(libraryId: string) => void>();

export function registerLibraryCacheEvictionHandler(
  handler: (libraryId: string) => void,
): () => void {
  libraryEvictionHandlers.add(handler);
  return () => {
    libraryEvictionHandlers.delete(handler);
  };
}

function computeShelfCounts(
  items: TrackedBookItem[],
): ReadingShelfSummary['counts'] {
  const counts: ReadingShelfSummary['counts'] = {
    all: items.length,
    want_to_read: 0,
    reading: 0,
    finished: 0,
    abandoned: 0,
  };
  for (const item of items) {
    if (item.readingStatus === 'want_to_read') {
      counts.want_to_read += 1;
    } else if (item.readingStatus === 'reading') {
      counts.reading += 1;
    } else if (item.readingStatus === 'finished') {
      counts.finished += 1;
    } else if (item.readingStatus === 'abandoned') {
      counts.abandoned += 1;
    }
  }
  return counts;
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

/**
 * Purges all cached library metadata, book lists, book details, reviews, staging items,
 * constellation topologies, Reading Room shelf/unread/recommendation items, and persisted
 * `bookish-cache-v3` IndexedDB shards (`library:<id>`, `staging:<id>`, `constellation:<id>`,
 * `book-detail:<id>:*`) when a library is deleted, left, declined, or revoked.
 */
export function purgeRevokedLibraryCache(
  libraryId: string,
  utils?: unknown,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  if (!libraryId) {
    return;
  }

  const typedUtils = utils as ReadingStatusCacheUtils | undefined;
  for (const handler of libraryEvictionHandlers) {
    try {
      handler(libraryId);
    } catch {
      // Ignore individual eviction callback errors
    }
  }
  useEntityCacheStore.getState().removeLibrary(libraryId);

  targetQueryClient.removeQueries({
    predicate: query => {
      const {input} = extractProcedureAndInput(query.queryKey);
      if (input?.libraryId === libraryId) {
        return true;
      }
      const shardKey = resolveQueryShardKey(query.queryKey);
      return (
        shardKey === `library:${libraryId}` ||
        shardKey === `staging:${libraryId}` ||
        shardKey === `constellation:${libraryId}` ||
        Boolean(shardKey?.startsWith(`book-detail:${libraryId}:`))
      );
    },
  });

  if (typedUtils?.libraries?.get?.cancel) {
    void typedUtils.libraries.get.cancel({libraryId});
  }
  typedUtils?.libraries?.get?.setData?.({libraryId}, undefined);

  // Filter deleted/left library out of all `library.list` caches (`libraries` + `pendingInvites`)
  const filterLibraryFromList = (old: unknown): unknown => {
    if (!old) {
      return old;
    }
    if (Array.isArray(old)) {
      return (old as Library[]).filter(lib => lib.id !== libraryId);
    }
    if (typeof old === 'object') {
      const container = old as {
        libraries?: Library[];
        pendingInvites?: Library[];
        [k: string]: unknown;
      };
      const nextLibraries = Array.isArray(container.libraries)
        ? container.libraries.filter(lib => lib.id !== libraryId)
        : undefined;
      const nextPendingInvites = Array.isArray(container.pendingInvites)
        ? container.pendingInvites.filter(lib => lib.id !== libraryId)
        : undefined;
      if (nextLibraries === undefined && nextPendingInvites === undefined) {
        return old;
      }
      return {
        ...container,
        ...(nextLibraries !== undefined ? {libraries: nextLibraries} : {}),
        ...(nextPendingInvites !== undefined
          ? {pendingInvites: nextPendingInvites}
          : {}),
      };
    }
    return old;
  };

  const libListQueries = targetQueryClient.getQueryCache().findAll({
    predicate: q =>
      extractProcedureAndInput(q.queryKey).procedure === 'libraries.list',
  });
  if (libListQueries.length > 0) {
    for (const q of libListQueries) {
      targetQueryClient.setQueryData(q.queryKey, filterLibraryFromList);
    }
  } else {
    for (const listInput of [
      undefined,
      {scopes: ['owned', 'shared'] as Array<'owned' | 'shared' | 'all'>},
      {scopes: ['all'] as Array<'owned' | 'shared' | 'all'>},
    ]) {
      typedUtils?.libraries?.list?.setData?.(listInput, filterLibraryFromList);
    }
  }

  // Remove ghost books belonging to `libraryId` from Reading Room `readingStates.list`
  const patchShelf = (old: unknown): unknown => {
    if (!old || typeof old !== 'object') {
      return old;
    }
    const summary = old as ReadingShelfSummary;
    if (!Array.isArray(summary.items)) {
      return old;
    }
    const nextItems = summary.items.filter(
      item => item.libraryId !== libraryId,
    );
    if (nextItems.length === summary.items.length) {
      return old;
    }
    return {
      ...summary,
      items: nextItems,
      counts: computeShelfCounts(nextItems),
    } satisfies ReadingShelfSummary;
  };
  const shelfQueries = targetQueryClient.getQueryCache().findAll({
    predicate: q =>
      extractProcedureAndInput(q.queryKey).procedure === 'readingStates.list',
  });
  if (shelfQueries.length > 0) {
    for (const q of shelfQueries) {
      targetQueryClient.setQueryData(q.queryKey, patchShelf);
    }
  } else {
    typedUtils?.readingStates?.list?.setData?.({status: 'all'}, patchShelf);
  }

  // Remove ghost books belonging to `libraryId` from cross-library unread `books.list({libraryId: '-'})`
  const patchUnread = (old: unknown): unknown => {
    if (!old) {
      return old;
    }
    if (Array.isArray(old)) {
      const typed = old as UnreadLibraryBookItem[];
      const next = typed.filter(item => item.libraryId !== libraryId);
      return next.length !== typed.length ? next : typed;
    }
    if (
      typeof old === 'object' &&
      Array.isArray((old as {books?: unknown}).books)
    ) {
      const container = old as {
        books: UnreadLibraryBookItem[];
        totalCount?: number;
        [k: string]: unknown;
      };
      const next = container.books.filter(item => item.libraryId !== libraryId);
      return next.length !== container.books.length
        ? {
            ...container,
            books: next,
            ...(typeof container.totalCount === 'number'
              ? {
                  totalCount: Math.max(
                    0,
                    container.totalCount -
                      (container.books.length - next.length),
                  ),
                }
              : {}),
          }
        : old;
    }
    return old;
  };
  const unreadQueries = targetQueryClient.getQueryCache().findAll({
    predicate: q => {
      const {procedure, input} = extractProcedureAndInput(q.queryKey);
      return procedure === 'books.list' && input?.libraryId === '-';
    },
  });
  if (unreadQueries.length > 0) {
    for (const q of unreadQueries) {
      targetQueryClient.setQueryData(q.queryKey, patchUnread);
    }
  } else {
    typedUtils?.books?.list?.setData?.(
      {libraryId: '-', filter: {status: 'unread'}},
      patchUnread,
    );
  }

  // Remove ghost books belonging to `libraryId` from `recommendations.list`
  const patchRecs = (old: unknown): unknown => {
    if (!old || typeof old !== 'object') {
      return old;
    }
    if (Array.isArray(old)) {
      const typed = old as BookRecommendationItem[];
      const next = typed.filter(item => item.libraryId !== libraryId);
      return next.length !== typed.length ? next : typed;
    }
    const container = old as {
      items?: BookRecommendationItem[];
      [k: string]: unknown;
    };
    if (!Array.isArray(container.items)) {
      return old;
    }
    const next = container.items.filter(item => item.libraryId !== libraryId);
    return next.length !== container.items.length
      ? {...container, items: next}
      : old;
  };
  const recQueries = targetQueryClient.getQueryCache().findAll({
    predicate: q =>
      extractProcedureAndInput(q.queryKey).procedure === 'recommendations.list',
  });
  if (recQueries.length > 0) {
    for (const q of recQueries) {
      targetQueryClient.setQueryData(q.queryKey, patchRecs);
    }
  } else {
    typedUtils?.recommendations?.list?.setData?.(undefined, patchRecs);
  }

  void deletePersistedLibraryShards(getActivePersistenceUid(), libraryId);
  void typedUtils?.libraries?.list?.invalidate?.();
}

export const purgeLibraryFromClientCaches = purgeRevokedLibraryCache;
