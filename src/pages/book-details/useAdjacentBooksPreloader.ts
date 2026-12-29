import {useEffect, useRef} from 'react';
import {
  buildResponsiveCoverSrcSet,
  buildResponsiveCoverUrl,
  getCoverVariantSizing,
} from '../../lib/coverProxy';
import {registerLibraryCacheEvictionHandler} from '../../lib/libraryCacheEviction';
import {registerClientCacheResetHandler} from '../../lib/queryClient';
import {trpc, trpcVanilla} from '../../lib/trpc';
import {
  selectBookWithOverlay,
  useEntityCacheStore,
} from '../../stores/entityCacheStore';
import type {Book, BookDetailsPayload, FirestoreDate} from '../../types';

const MAX_PRELOADED_COVERS = 120;
const preloadedCoverCacheKeys = new Set<string>();
const hydratedDetailEntityKeys = new Set<string>();
const inFlightChunkEntityKeys = new Set<string>();
const inFlightSingleFetches = new Map<string, Promise<void>>();

const FORWARD_OFFSETS = [1, -1, 2, 3, 4, -2] as const;
const BACKWARD_OFFSETS = [-1, 1, -2, -3, -4, 2] as const;

type SerializedWireDate =
  string | number | {seconds?: number; nanoseconds?: number};

function serializeWireDate(
  value: FirestoreDate | undefined,
): SerializedWireDate | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value.toDate === 'function') {
    return value.toDate().toISOString();
  }
  return {
    ...(value.seconds !== undefined ? {seconds: value.seconds} : {}),
    ...(value.nanoseconds !== undefined
      ? {nanoseconds: value.nanoseconds}
      : {}),
  };
}

type WireBookRecord = Omit<Book, 'addedAt' | 'updatedAt'> & {
  addedAt: SerializedWireDate;
  updatedAt?: SerializedWireDate;
};

function normalizeBookForDetailCache(
  base: Book,
  details?: Partial<BookDetailsPayload>,
): WireBookRecord {
  const addedAt = serializeWireDate(base.addedAt) ?? '';
  const updatedAt = serializeWireDate(base.updatedAt);
  const synopsis = details?.synopsis ?? base.synopsis ?? undefined;
  const authorBio = details?.authorBio ?? base.authorBio ?? undefined;
  const clusterCoordinates =
    details?.clusterCoordinates ?? base.clusterCoordinates ?? undefined;

  const normalized: WireBookRecord = {
    ...base,
    addedAt,
    updatedAt,
    ...(synopsis !== undefined ? {synopsis} : {}),
    ...(authorBio !== undefined ? {authorBio} : {}),
    ...(clusterCoordinates !== undefined ? {clusterCoordinates} : {}),
  };
  if (updatedAt === undefined) {
    delete normalized.updatedAt;
  }
  return normalized;
}

function isStandardCatalogId(id: string): boolean {
  return (
    Boolean(id) && !id.includes(':') && !id.includes('/') && id.length <= 128
  );
}

/**
 * Pre-decodes the exact responsive `/api/media/cover` image URL and `srcSet`
 * used by `<ArchivalCoverImage variant="detail" />` so swiping or stepping into
 * an adjacent book hits a warm decoded bitmap cache with zero flash.
 */
export function preloadDetailCoverBitmap(
  coverUrl: string | null | undefined,
): void {
  if (!coverUrl || typeof Image === 'undefined') {
    return;
  }
  const trimmed = coverUrl.trim();
  if (!trimmed) {
    return;
  }

  const sizing = getCoverVariantSizing('detail');
  const activeSrc =
    buildResponsiveCoverUrl(trimmed, sizing.defaultWidth) || trimmed;
  const activeSrcSet = buildResponsiveCoverSrcSet(trimmed, sizing.widths);
  const cacheKey = activeSrcSet ? `${activeSrc}|${activeSrcSet}` : activeSrc;

  if (preloadedCoverCacheKeys.has(cacheKey)) {
    return;
  }
  if (preloadedCoverCacheKeys.size >= MAX_PRELOADED_COVERS) {
    const oldest = preloadedCoverCacheKeys.values().next().value;
    if (oldest) {
      preloadedCoverCacheKeys.delete(oldest);
    }
  }
  preloadedCoverCacheKeys.add(cacheKey);

  try {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    if (activeSrcSet) {
      img.sizes = sizing.sizes;
      img.srcset = activeSrcSet;
    }
    img.src = activeSrc;
    if (typeof img.decode === 'function') {
      void img.decode().catch(() => {
        // Ignore decode errors in offline or headless environments
      });
    }
  } catch {
    // Ignore Image constructor failures
  }
}

export function evictPreloadedBookDetails(
  libraryId: string,
  bookIds?: readonly string[],
): void {
  if (!libraryId) {
    return;
  }
  if (bookIds && bookIds.length > 0) {
    for (const bookId of bookIds) {
      if (bookId) {
        hydratedDetailEntityKeys.delete(`${libraryId}:${bookId}`);
      }
    }
    return;
  }
  const prefix = `${libraryId}:`;
  for (const key of Array.from(hydratedDetailEntityKeys)) {
    if (key.startsWith(prefix)) {
      hydratedDetailEntityKeys.delete(key);
    }
  }
}

export function resetAdjacentPreloaderForTests(): void {
  preloadedCoverCacheKeys.clear();
  hydratedDetailEntityKeys.clear();
  inFlightChunkEntityKeys.clear();
  inFlightSingleFetches.clear();
}

registerClientCacheResetHandler(() => {
  resetAdjacentPreloaderForTests();
});

registerLibraryCacheEvictionHandler(libraryId => {
  evictPreloadedBookDetails(libraryId);
});

export interface UseAdjacentBooksPreloaderOptions {
  libraryId: string | undefined;
  bookList: string[];
  activeIndex: number;
  previewIndex?: number | null;
  cachedBooks?: Book[];
}

/**
 * Directional sliding-window preloader for Book Details navigation (mobile folio
 * swipe + desktop stepper). Prioritizes immediate `±1` cover bitmap pre-decoding
 * on mid-flight preview, biases lookahead (`+4` ahead, `-2` behind) in travel
 * direction, batches missing `synopsis` / `authorBio` / `clusterCoordinates`
 * into a single `books.batchGetDetails` call when list metadata is warm, and
 * never aborts in-flight preloads during rapid consecutive swipes.
 */
export function useAdjacentBooksPreloader({
  libraryId,
  bookList,
  activeIndex,
  previewIndex,
  cachedBooks,
}: UseAdjacentBooksPreloaderOptions): void {
  const utils = trpc.useUtils();
  const prevIndexRef = useRef<number>(activeIndex);
  const directionRef = useRef<1 | -1>(1);

  const focalIndex =
    typeof previewIndex === 'number' &&
    previewIndex >= 0 &&
    previewIndex < bookList.length
      ? previewIndex
      : activeIndex;

  if (focalIndex !== prevIndexRef.current) {
    directionRef.current = focalIndex > prevIndexRef.current ? 1 : -1;
    prevIndexRef.current = focalIndex;
  }

  const cachedBooksRef = useRef<Book[] | undefined>(cachedBooks);
  cachedBooksRef.current = cachedBooks;

  const bookListKey = bookList.join(',');

  useEffect(() => {
    if (!libraryId || bookList.length <= 1) {
      return;
    }

    const direction = directionRef.current;
    const offsets = direction >= 0 ? FORWARD_OFFSETS : BACKWARD_OFFSETS;
    const windowBookIds: string[] = [];
    const seen = new Set<string>();

    for (const offset of offsets) {
      const targetIdx = focalIndex + offset;
      if (targetIdx < 0 || targetIdx >= bookList.length) {
        continue;
      }
      const candidateId = bookList[targetIdx];
      if (!candidateId || seen.has(candidateId)) {
        continue;
      }
      seen.add(candidateId);
      windowBookIds.push(candidateId);
    }

    if (windowBookIds.length === 0) {
      return;
    }

    const resolveKnownBaseBook = (id: string): Book | undefined => {
      const fromDetailCache = utils.books?.get?.getData?.({
        libraryId,
        bookId: id,
      }) as Book | undefined;
      if (fromDetailCache) {
        return fromDetailCache;
      }
      const fromEntityStore = selectBookWithOverlay(
        useEntityCacheStore.getState(),
        libraryId,
        id,
      );
      if (fromEntityStore) {
        return fromEntityStore;
      }
      return cachedBooksRef.current?.find(b => b.id === id);
    };

    // Tier 0 (0ms): Immediately pre-decode `±1` flanking proxy cover bitmaps
    for (const immediateOffset of [direction, -direction] as const) {
      const idx = focalIndex + immediateOffset;
      const immediateId =
        idx >= 0 && idx < bookList.length ? bookList[idx] : undefined;
      if (!immediateId) {
        continue;
      }
      const known = resolveKnownBaseBook(immediateId);
      preloadDetailCoverBitmap(known?.coverUrl);
    }

    // Tier 1: Hydrate sliding window heavy details & remaining cover bitmaps
    const isVirtualLibrary = libraryId.startsWith('virtual_');
    const canUseChunkQuery =
      !isVirtualLibrary &&
      typeof trpcVanilla?.books?.batchGetDetails?.query === 'function';

    const chunkCandidateIds: string[] = [];
    const chunkBaseBooksById = new Map<string, Book>();
    const coldFallbackIds: string[] = [];

    for (const targetBookId of windowBookIds) {
      const entityKey = `${libraryId}:${targetBookId}`;
      const existingDetail = utils.books?.get?.getData?.({
        libraryId,
        bookId: targetBookId,
      }) as Book | undefined;

      if (existingDetail?.coverUrl) {
        preloadDetailCoverBitmap(existingDetail.coverUrl);
      }

      const alreadyHydrated =
        hydratedDetailEntityKeys.has(entityKey) ||
        Boolean(
          existingDetail &&
          (existingDetail.synopsis !== undefined ||
            existingDetail.authorBio !== undefined ||
            existingDetail.clusterCoordinates !== undefined),
        );

      if (alreadyHydrated) {
        hydratedDetailEntityKeys.add(entityKey);
        continue;
      }

      const baseBook = resolveKnownBaseBook(targetBookId);
      if (baseBook?.coverUrl) {
        preloadDetailCoverBitmap(baseBook.coverUrl);
      }

      if (canUseChunkQuery && baseBook && isStandardCatalogId(targetBookId)) {
        if (!inFlightChunkEntityKeys.has(entityKey)) {
          chunkCandidateIds.push(targetBookId);
          chunkBaseBooksById.set(targetBookId, baseBook);
        }
      } else {
        coldFallbackIds.push(targetBookId);
      }
    }

    if (chunkCandidateIds.length > 0) {
      for (const id of chunkCandidateIds) {
        inFlightChunkEntityKeys.add(`${libraryId}:${id}`);
      }

      void trpcVanilla.books.batchGetDetails
        .query({
          libraryId,
          bookIds: chunkCandidateIds,
          fields: ['synopsis', 'authorBio', 'clusterCoordinates'],
        })
        .then(response => {
          const detailsMap = response?.details ?? {};
          const entityPatches: Array<Partial<Book> & {id: string}> = [];

          for (const id of chunkCandidateIds) {
            const entityKey = `${libraryId}:${id}`;
            hydratedDetailEntityKeys.add(entityKey);
            const detail = detailsMap[id];
            const base = chunkBaseBooksById.get(id) ?? resolveKnownBaseBook(id);

            if (base) {
              const merged = normalizeBookForDetailCache(base, detail);
              utils.books?.get?.setData?.({libraryId, bookId: id}, merged);
              preloadDetailCoverBitmap(merged.coverUrl);
            }

            if (detail) {
              entityPatches.push({
                id,
                ...(detail.synopsis !== undefined
                  ? {synopsis: detail.synopsis ?? undefined}
                  : {}),
                ...(detail.authorBio !== undefined
                  ? {authorBio: detail.authorBio ?? undefined}
                  : {}),
                ...(detail.clusterCoordinates !== undefined
                  ? {clusterCoordinates: detail.clusterCoordinates ?? undefined}
                  : {}),
              });
            }
          }

          if (entityPatches.length > 0) {
            useEntityCacheStore
              .getState()
              .upsertBooksDelta(libraryId, entityPatches, {
                bookCountDelta: 0,
              });
          }
        })
        .catch(() => {
          // Allow future retry if offline or transient error
        })
        .finally(() => {
          for (const id of chunkCandidateIds) {
            inFlightChunkEntityKeys.delete(`${libraryId}:${id}`);
          }
        });
    }

    for (const coldId of coldFallbackIds) {
      const entityKey = `${libraryId}:${coldId}`;
      if (inFlightSingleFetches.has(entityKey)) {
        continue;
      }

      const runSingleFetch = async (): Promise<void> => {
        try {
          if (typeof utils.books?.get?.prefetch === 'function') {
            await utils.books.get.prefetch(
              {libraryId, bookId: coldId},
              {staleTime: 1000 * 60 * 5},
            );
            const fetched = utils.books?.get?.getData?.({
              libraryId,
              bookId: coldId,
            }) as Book | undefined;
            hydratedDetailEntityKeys.add(entityKey);
            preloadDetailCoverBitmap(fetched?.coverUrl);
            return;
          }
          if (typeof trpcVanilla?.books?.get?.query === 'function') {
            const fetched = (await trpcVanilla.books.get.query({
              libraryId,
              bookId: coldId,
            })) as Book | null | undefined;
            if (fetched) {
              hydratedDetailEntityKeys.add(entityKey);
              const wireFetched = normalizeBookForDetailCache(fetched);
              utils.books?.get?.setData?.(
                {libraryId, bookId: coldId},
                wireFetched,
              );
              preloadDetailCoverBitmap(wireFetched.coverUrl);
            }
          }
        } catch {
          // Ignore prefetch errors while offline
        } finally {
          inFlightSingleFetches.delete(entityKey);
        }
      };

      inFlightSingleFetches.set(entityKey, runSingleFetch());
    }
  }, [libraryId, bookListKey, bookList, focalIndex, utils]);
}
