import type {QueryClient} from '@tanstack/react-query';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import type {ReadingShelfSummary} from '../../types';
import {extractProcedureAndInput} from '../idbQueryShardPersister';
import {queryClient as defaultQueryClient} from '../queryClient';
import {triggerHaptics} from '../utils';
import {commitReadingStatusDeltaInternal} from './deltaCommitters';
import {
  cancelSlotIfWarm,
  DEFAULT_READING_STATES_LIST_INPUT,
  doesBookMatchListFilters,
  normalizeReadingStatus,
  patchAllBookListQueriesForLibrary,
  patchAllReadingStateListQueries,
  patchBookInListCache,
  UNREAD_CROSS_LIBRARY_LIST_INPUT,
} from './snapshotHelpers';
import type {
  OptimisticBookEditParams,
  OptimisticReadingStatusParams,
  ReadingStatusCacheUtils,
} from './types';

export function applyOptimisticReadingStatusPatch(
  utils: ReadingStatusCacheUtils | undefined,
  params: OptimisticReadingStatusParams,
  targetQueryClient: QueryClient = defaultQueryClient,
): () => void {
  if (!utils || !params.libraryId || !params.bookId) {
    return () => {};
  }

  triggerHaptics(15);

  const {
    libraryId,
    bookId,
    rating,
    userId,
    reviewedAtIso,
    startedAt,
    finishedAt,
    readMarker,
    bookHint,
  } = params;
  const normalizedStatus = normalizeReadingStatus(params.status);

  const prevBookGet = utils.books?.get?.getData?.({libraryId, bookId});
  const prevBookList = utils.books?.list?.getData?.({libraryId});
  const prevListReviews = utils.reviews?.list?.getData?.({
    libraryId,
    bookId,
  });
  const prevShelfAll = utils.readingStates?.list?.getData?.(
    DEFAULT_READING_STATES_LIST_INPUT,
  );
  const prevUnread = utils.books?.list?.getData?.(
    UNREAD_CROSS_LIBRARY_LIST_INPUT,
  );
  const prevClientBookLists = targetQueryClient
    .getQueryCache()
    .findAll({
      predicate: q => {
        const {procedure, input} = extractProcedureAndInput(q.queryKey);
        return (
          procedure === 'books.list' &&
          (input?.libraryId === libraryId || input?.libraryId === '-')
        );
      },
    })
    .map(q => ({queryKey: q.queryKey, data: q.state.data}));
  const prevClientReadingStates = targetQueryClient
    .getQueryCache()
    .findAll({
      predicate: q =>
        extractProcedureAndInput(q.queryKey).procedure === 'readingStates.list',
    })
    .map(q => ({queryKey: q.queryKey, data: q.state.data}));
  const prevClientRecommendations = targetQueryClient
    .getQueryCache()
    .findAll({
      predicate: q =>
        extractProcedureAndInput(q.queryKey).procedure ===
        'recommendations.list',
    })
    .map(q => ({queryKey: q.queryKey, data: q.state.data}));

  const entityPatch = commitReadingStatusDeltaInternal(
    utils,
    {
      libraryId,
      bookId,
      status: normalizedStatus,
      ...(rating !== undefined ? {rating} : {}),
      ...(userId ? {userId} : {}),
      reviewedAt: reviewedAtIso,
      ...(startedAt !== undefined ? {startedAt} : {}),
      ...(finishedAt !== undefined ? {finishedAt} : {}),
      ...(readMarker !== undefined ? {readMarker} : {}),
      bookHint,
    },
    {isOptimistic: true, targetQueryClient},
  );

  return () => {
    if (entityPatch) {
      const didRollback = useEntityCacheStore
        .getState()
        .rollbackEntitySnapshot(entityPatch.snapshot, entityPatch.version);
      if (!didRollback) {
        // Newer mutation superseded this optimistic patch; skip stale cache rollback
        return;
      }
    }
    if (prevBookGet !== undefined) {
      utils.books?.get?.setData?.({libraryId, bookId}, prevBookGet);
    }
    if (prevClientBookLists.length > 0) {
      for (const snap of prevClientBookLists) {
        if (snap.data !== undefined) {
          targetQueryClient.setQueryData(snap.queryKey, snap.data);
        }
      }
    } else {
      if (prevBookList !== undefined) {
        utils.books?.list?.setData?.({libraryId}, prevBookList);
      }
      if (prevUnread !== undefined) {
        utils.books?.list?.setData?.(
          UNREAD_CROSS_LIBRARY_LIST_INPUT,
          prevUnread,
        );
      }
    }
    if (prevListReviews !== undefined) {
      utils.reviews?.list?.setData?.({libraryId, bookId}, prevListReviews);
    }
    if (prevClientReadingStates.length > 0) {
      for (const snap of prevClientReadingStates) {
        if (snap.data !== undefined) {
          targetQueryClient.setQueryData(snap.queryKey, snap.data);
        }
      }
    } else if (prevShelfAll !== undefined) {
      utils.readingStates?.list?.setData?.(
        DEFAULT_READING_STATES_LIST_INPUT,
        prevShelfAll,
      );
    }
    for (const snap of prevClientRecommendations) {
      if (snap.data !== undefined) {
        targetQueryClient.setQueryData(snap.queryKey, snap.data);
      }
    }
  };
}

/**
 * Optimistically synchronizes a single-book edit across `useEntityCacheStore`,
 * `books.get`, `books.list`, and `readingStates.list`.
 *
 * Returns a version-guarded rollback closure that will NOT clobber newer
 * authoritative mutations committed while the optimistic edit was in flight.
 */
export function applyOptimisticBookEditPatch(
  utils: ReadingStatusCacheUtils | undefined,
  params: OptimisticBookEditParams,
  targetQueryClient: QueryClient = defaultQueryClient,
): () => void {
  if (!utils || !params.libraryId || !params.bookId) {
    return () => {};
  }

  const {libraryId, bookId, patch, bookHint} = params;

  const prevBookGet = utils.books?.get?.getData?.({libraryId, bookId});
  const prevBookList = utils.books?.list?.getData?.({libraryId});
  const prevShelfAll = utils.readingStates?.list?.getData?.(
    DEFAULT_READING_STATES_LIST_INPUT,
  );
  const prevUnread = utils.books?.list?.getData?.(
    UNREAD_CROSS_LIBRARY_LIST_INPUT,
  );
  const prevClientBookLists = targetQueryClient
    .getQueryCache()
    .findAll({
      predicate: q => {
        const {procedure, input} = extractProcedureAndInput(q.queryKey);
        return (
          procedure === 'books.list' &&
          (input?.libraryId === libraryId || input?.libraryId === '-')
        );
      },
    })
    .map(q => ({queryKey: q.queryKey, data: q.state.data}));
  const prevClientReadingStates = targetQueryClient
    .getQueryCache()
    .findAll({
      predicate: q =>
        extractProcedureAndInput(q.queryKey).procedure === 'readingStates.list',
    })
    .map(q => ({queryKey: q.queryKey, data: q.state.data}));

  const entityPatch = useEntityCacheStore
    .getState()
    .patchBookOptimistically(libraryId, bookId, patch);

  if (patch.readingStatus !== undefined) {
    commitReadingStatusDeltaInternal(
      utils,
      {
        libraryId,
        bookId,
        status: patch.readingStatus,
        bookHint: {...bookHint, ...patch},
      },
      {isOptimistic: true, skipEntityPatch: true, targetQueryClient},
    );
  }

  cancelSlotIfWarm(utils.books?.get, {libraryId, bookId});
  utils.books?.get?.setData?.({libraryId, bookId}, (old: unknown) => {
    if (!old || typeof old !== 'object') {
      return old;
    }
    return {
      ...(old as Record<string, unknown>),
      ...patch,
    };
  });

  patchAllBookListQueriesForLibrary(
    utils,
    libraryId,
    (old: unknown, input: Record<string, unknown> | undefined) =>
      patchBookInListCache(old, bookId, existing => {
        const updated = {
          ...existing,
          ...patch,
          synopsis:
            patch.synopsis !== undefined
              ? (patch.synopsis ?? undefined)
              : existing.synopsis,
          authorBio:
            patch.authorBio !== undefined
              ? (patch.authorBio ?? undefined)
              : existing.authorBio,
          embedding:
            patch.embedding !== undefined
              ? (patch.embedding ?? undefined)
              : existing.embedding,
          clusterCoordinates:
            patch.clusterCoordinates !== undefined
              ? (patch.clusterCoordinates ?? undefined)
              : existing.clusterCoordinates,
        };
        return doesBookMatchListFilters(updated, input?.filter)
          ? updated
          : null;
      }),
    targetQueryClient,
  );

  patchAllReadingStateListQueries(
    utils,
    (old: unknown) => {
      if (!old || typeof old !== 'object') {
        return old;
      }
      const summary = old as ReadingShelfSummary;
      if (!Array.isArray(summary.items)) {
        return old;
      }
      const idx = summary.items.findIndex(
        item => item.id === bookId && item.libraryId === libraryId,
      );
      if (idx === -1) {
        return old;
      }
      return {
        ...summary,
        items: summary.items.map((item, i) =>
          i === idx
            ? {
                ...item,
                ...(patch.title !== undefined ? {title: patch.title} : {}),
                ...(patch.author !== undefined ? {author: patch.author} : {}),
                ...(patch.coverUrl !== undefined
                  ? {coverUrl: patch.coverUrl}
                  : {}),
                ...(patch.isbn !== undefined ? {isbn: patch.isbn} : {}),
                ...(patch.primaryGenre !== undefined
                  ? {primaryGenre: patch.primaryGenre}
                  : {}),
                ...(patch.subgenres !== undefined
                  ? {subgenres: patch.subgenres}
                  : {}),
                ...(patch.series !== undefined ? {series: patch.series} : {}),
                ...(patch.synopsis !== undefined
                  ? {synopsis: patch.synopsis}
                  : {}),
              }
            : item,
        ),
      };
    },
    targetQueryClient,
  );

  return () => {
    const didRollback = useEntityCacheStore
      .getState()
      .rollbackEntitySnapshot(entityPatch.snapshot, entityPatch.version);
    if (!didRollback) {
      return;
    }
    if (prevBookGet !== undefined) {
      utils.books?.get?.setData?.({libraryId, bookId}, prevBookGet);
    }
    if (prevClientBookLists.length > 0) {
      for (const snap of prevClientBookLists) {
        if (snap.data !== undefined) {
          targetQueryClient.setQueryData(snap.queryKey, snap.data);
        }
      }
    } else {
      if (prevBookList !== undefined) {
        utils.books?.list?.setData?.({libraryId}, prevBookList);
      }
      if (prevUnread !== undefined) {
        utils.books?.list?.setData?.(
          UNREAD_CROSS_LIBRARY_LIST_INPUT,
          prevUnread,
        );
      }
    }
    if (prevClientReadingStates.length > 0) {
      for (const snap of prevClientReadingStates) {
        if (snap.data !== undefined) {
          targetQueryClient.setQueryData(snap.queryKey, snap.data);
        }
      }
    } else if (prevShelfAll !== undefined) {
      utils.readingStates?.list?.setData?.(
        DEFAULT_READING_STATES_LIST_INPUT,
        prevShelfAll,
      );
    }
  };
}
