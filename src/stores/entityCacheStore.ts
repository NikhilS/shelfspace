import {create} from 'zustand';
import {devtools} from 'zustand/middleware';
import {computeReadingStateKey} from '../lib/readingStateKey';
import type {
  Book,
  CanonicalEnrichmentType,
  Library,
  ReadMarker,
  TrackedBookItem,
  TrackedShelfStatus,
} from '../types';
import {
  applyEntityRollbackState,
  applyTrackedShelfItemsHydration,
  clearBookEnrichmentFieldOnEntity,
  makeEntityBookKey,
  mergeBookPreservingHeavyDetails,
  normalizeCleanIsbn,
  normalizeStatusValue,
  reconcileShelfSummaryWithLocalMutations,
  reconcileUnreadBooksWithLocalMutations,
  selectBookWithOverlay,
  selectLibraryBooks,
  syncEntityIndexFromQueryData,
} from './entityCacheHelpers';

export {
  makeEntityBookKey,
  reconcileShelfSummaryWithLocalMutations,
  reconcileUnreadBooksWithLocalMutations,
  selectBookWithOverlay,
  selectLibraryBooks,
  syncEntityIndexFromQueryData,
};

export type NormalizedEntityReadingStatus = TrackedShelfStatus | 'unset';

export interface LocalReadingMutationBookHint {
  title: string;
  author: string;
  libraryName?: string;
  coverUrl?: string;
  coverUrlRaw?: string;
  isbn?: string;
  publishedDate?: string;
  primaryGenre?: string;
  subgenres?: string[];
  series?: string;
  synopsis?: string;
  format?: 'physical' | 'digital';
  ownershipStatus?: 'owned' | 'unowned';
  addedAt?: string;
}

export interface NormalizedReadingStateEntry {
  stateKey: string;
  entityKey?: string;
  libraryId: string;
  bookId: string;
  cleanIsbn?: string;
  status: NormalizedEntityReadingStatus;
  rating?: number;
  reviewedAt?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  readMarker?: ReadMarker | null;
  bookHint?: LocalReadingMutationBookHint;
  updatedAtMs: number;
  isOptimistic?: boolean;
  isLocalMutation?: boolean;
}

export interface EntityRollbackSnapshot {
  entityKey: string;
  stateKey: string;
  migratedFromStateKey?: string;
  migratedPreviousEntry?: NormalizedReadingStateEntry;
  libraryId: string;
  bookId: string;
  previousBook: Book | undefined;
  previousLibraryBookIds: string[] | undefined;
  previousReadingState: NormalizedReadingStateEntry | undefined;
  previousIsbnStateKey: {
    cleanIsbn: string;
    stateKey: string | undefined;
  } | null;
}

export interface PatchEntityReadingStateParams {
  libraryId: string;
  bookId: string;
  status: string | null | undefined;
  reviewedAt?: string | null;
  rating?: number;
  startedAt?: string | null;
  finishedAt?: string | null;
  readMarker?: ReadMarker | null;
  isbn?: string;
  cleanIsbn?: string;
  bookHint?: LocalReadingMutationBookHint;
  isOptimistic?: boolean;
}

export interface EntityCacheState {
  librariesById: Record<string, Library>;
  booksByKey: Record<string, Book>;
  bookIdsByLibrary: Record<string, string[]>;
  readingStatesByBookKey: Record<string, NormalizedReadingStateEntry>;
  isbnReadingStateIndex: Record<string, string>;
  mutationVersionByEntityKey: Record<string, number>;
  nextMutationVersion: number;

  upsertLibrary: (library: Library) => void;
  removeLibrary: (libraryId: string) => void;
  adjustLibraryBookCount: (libraryId: string, delta: number) => void;
  setLibraryPendingStagedCount: (libraryId: string, count: number) => void;
  hydrateLibraryBooks: (
    libraryId: string,
    books: Book[],
    options?: {replace?: boolean},
  ) => void;
  indexBooksIntoCache: (books: Array<Book & {libraryId: string}>) => void;
  upsertBooksDelta: (
    libraryId: string,
    books: Array<Partial<Book> & {id: string}>,
    options?: {bookCountDelta?: number; prependNew?: boolean},
  ) => void;
  patchBookOptimistically: (
    libraryId: string,
    bookId: string,
    patch: Partial<Book>,
  ) => {
    version: number;
    snapshot: EntityRollbackSnapshot;
  };
  clearLibraryEnrichmentField: (
    libraryId: string,
    field: CanonicalEnrichmentType,
  ) => void;
  removeBooks: (
    libraryId: string,
    bookIds: string[],
    options?: {bookCountDelta?: number},
  ) => EntityRollbackSnapshot[];
  patchReadingState: (params: PatchEntityReadingStateParams) => {
    version: number;
    snapshot: EntityRollbackSnapshot;
  };
  rollbackEntitySnapshot: (
    snapshot: EntityRollbackSnapshot,
    expectedVersion?: number,
  ) => boolean;
  hydrateTrackedShelfItems: (items: TrackedBookItem[]) => void;
  clearAllEntities: () => void;
}

const INITIAL_ENTITY_CACHE_STATE = {
  librariesById: {} as Record<string, Library>,
  booksByKey: {} as Record<string, Book>,
  bookIdsByLibrary: {} as Record<string, string[]>,
  readingStatesByBookKey: {} as Record<string, NormalizedReadingStateEntry>,
  isbnReadingStateIndex: {} as Record<string, string>,
  mutationVersionByEntityKey: {} as Record<string, number>,
  nextMutationVersion: 1,
};

function findExistingStateEntryForEntity(
  readingStatesByBookKey: Record<string, NormalizedReadingStateEntry>,
  entityKey: string,
  targetStateKey: string,
): {key: string; entry: NormalizedReadingStateEntry} | undefined {
  for (const [key, entry] of Object.entries(readingStatesByBookKey)) {
    if (key !== targetStateKey && entry.entityKey === entityKey) {
      return {key, entry};
    }
  }
  return undefined;
}

export const useEntityCacheStore = create<EntityCacheState>()(
  devtools(
    (set, get) => ({
      ...INITIAL_ENTITY_CACHE_STATE,

      upsertLibrary: library => {
        if (!library?.id) {
          return;
        }
        set(state => ({
          librariesById: {
            ...state.librariesById,
            [library.id]: {
              ...(state.librariesById[library.id] || {}),
              ...library,
            },
          },
        }));
      },

      adjustLibraryBookCount: (libraryId, delta) => {
        if (!libraryId || !delta || libraryId.startsWith('virtual_')) {
          return;
        }
        set(state => {
          const existing = state.librariesById[libraryId];
          if (!existing) {
            return state;
          }
          const current =
            typeof existing.bookCount === 'number' ? existing.bookCount : 0;
          return {
            librariesById: {
              ...state.librariesById,
              [libraryId]: {
                ...existing,
                bookCount: Math.max(0, current + delta),
              },
            },
          };
        });
      },

      removeLibrary: libraryId => {
        if (!libraryId) {
          return;
        }
        set(state => {
          const nextLibraries = {...state.librariesById};
          delete nextLibraries[libraryId];
          const nextBookIdsByLibrary = {...state.bookIdsByLibrary};
          const oldIds = nextBookIdsByLibrary[libraryId] || [];
          delete nextBookIdsByLibrary[libraryId];
          const nextBooksByKey = {...state.booksByKey};
          for (const bookId of oldIds) {
            delete nextBooksByKey[makeEntityBookKey(libraryId, bookId)];
          }
          const prefix = `${libraryId}:`;
          for (const key of Object.keys(nextBooksByKey)) {
            if (key.startsWith(prefix)) {
              delete nextBooksByKey[key];
            }
          }
          const nextReadingStates = {...state.readingStatesByBookKey};
          const removedStateKeys = new Set<string>();
          for (const [stateKey, entry] of Object.entries(nextReadingStates)) {
            if (entry.libraryId === libraryId) {
              delete nextReadingStates[stateKey];
              removedStateKeys.add(stateKey);
            }
          }
          const nextIsbnIndex = {...state.isbnReadingStateIndex};
          if (removedStateKeys.size > 0) {
            for (const [isbnKey, mappedStateKey] of Object.entries(
              nextIsbnIndex,
            )) {
              if (removedStateKeys.has(mappedStateKey)) {
                delete nextIsbnIndex[isbnKey];
              }
            }
          }
          const nextMutationVersions = {...state.mutationVersionByEntityKey};
          for (const entityKey of Object.keys(nextMutationVersions)) {
            if (entityKey.startsWith(prefix)) {
              delete nextMutationVersions[entityKey];
            }
          }
          return {
            librariesById: nextLibraries,
            bookIdsByLibrary: nextBookIdsByLibrary,
            booksByKey: nextBooksByKey,
            readingStatesByBookKey: nextReadingStates,
            isbnReadingStateIndex: nextIsbnIndex,
            mutationVersionByEntityKey: nextMutationVersions,
          };
        });
      },

      setLibraryPendingStagedCount: (libraryId, count) => {
        if (!libraryId || libraryId.startsWith('virtual_')) {
          return;
        }
        const safeCount = Math.max(0, Math.floor(count));
        set(state => {
          const existing = state.librariesById[libraryId];
          if (!existing) {
            return state;
          }
          return {
            librariesById: {
              ...state.librariesById,
              [libraryId]: {
                ...existing,
                pendingStagedCount: safeCount,
              },
            },
          };
        });
      },

      hydrateLibraryBooks: (libraryId, books, options) => {
        if (!libraryId) {
          return;
        }
        set(state => {
          const replace = options?.replace !== false;
          const nextBooksByKey = {...state.booksByKey};
          const nextReadingStates = {...state.readingStatesByBookKey};
          const nextIsbnIndex = {...state.isbnReadingStateIndex};
          const existingIds = state.bookIdsByLibrary[libraryId] || [];

          if (replace) {
            const incomingIdSet = new Set(books.map(b => b.id));
            for (const oldId of existingIds) {
              if (!incomingIdSet.has(oldId)) {
                delete nextBooksByKey[makeEntityBookKey(libraryId, oldId)];
              }
            }
          }

          const seenIds = new Set<string>();
          const orderedIds: string[] = [];

          if (!replace) {
            for (const id of existingIds) {
              if (!seenIds.has(id)) {
                seenIds.add(id);
                orderedIds.push(id);
              }
            }
          }

          const nowMs = Date.now();
          for (const incoming of books) {
            if (!incoming?.id) {
              continue;
            }
            const entityKey = makeEntityBookKey(libraryId, incoming.id);
            const existingBook = nextBooksByKey[entityKey];
            const stateKey = computeReadingStateKey({
              libraryId,
              isbn: incoming.isbn,
              cleanIsbn: incoming.cleanIsbn,
              bookId: incoming.id,
            });
            const existingState = nextReadingStates[stateKey];

            // Preserve in-flight optimistic or local reading-state mutations over stale background hydration
            const preserveLocalState = Boolean(
              existingState?.isOptimistic || existingState?.isLocalMutation,
            );
            const normalizedIncomingStatus = normalizeStatusValue(
              incoming.readingStatus,
            );

            const mergedBook: Book = {
              ...mergeBookPreservingHeavyDetails(existingBook, incoming),
              id: incoming.id,
              libraryId,
              ...(preserveLocalState && existingState
                ? {
                    readingStatus: existingState.status,
                    ...(existingState.rating !== undefined
                      ? {userRating: existingState.rating}
                      : {}),
                    ...(existingState.reviewedAt !== undefined
                      ? {readStatusReviewedAt: existingState.reviewedAt}
                      : {}),
                    ...(existingState.readMarker !== undefined
                      ? {readMarker: existingState.readMarker}
                      : {}),
                  }
                : {}),
            };
            nextBooksByKey[entityKey] = mergedBook;

            if (!seenIds.has(incoming.id)) {
              seenIds.add(incoming.id);
              orderedIds.push(incoming.id);
            }

            if (!preserveLocalState && normalizedIncomingStatus !== 'unset') {
              const cleanIsbn = normalizeCleanIsbn(
                incoming.cleanIsbn || incoming.isbn,
              );
              nextReadingStates[stateKey] = {
                stateKey,
                entityKey,
                libraryId,
                bookId: incoming.id,
                ...(cleanIsbn ? {cleanIsbn} : {}),
                status: normalizedIncomingStatus,
                ...(incoming.userRating !== undefined
                  ? {rating: incoming.userRating}
                  : {}),
                ...(incoming.readStatusReviewedAt !== undefined
                  ? {reviewedAt: incoming.readStatusReviewedAt}
                  : {}),
                ...(incoming.startedAt !== undefined
                  ? {startedAt: incoming.startedAt}
                  : {}),
                ...(incoming.finishedAt !== undefined
                  ? {finishedAt: incoming.finishedAt}
                  : {}),
                ...(incoming.readMarker !== undefined
                  ? {readMarker: incoming.readMarker}
                  : {}),
                updatedAtMs: nowMs,
              };
              if (cleanIsbn) {
                nextIsbnIndex[cleanIsbn] = stateKey;
              }
            }
          }

          return {
            booksByKey: nextBooksByKey,
            bookIdsByLibrary: {
              ...state.bookIdsByLibrary,
              [libraryId]: orderedIds,
            },
            readingStatesByBookKey: nextReadingStates,
            isbnReadingStateIndex: nextIsbnIndex,
          };
        });
      },

      indexBooksIntoCache: books => {
        if (!books || books.length === 0) {
          return;
        }
        set(state => {
          const nextBooksByKey = {...state.booksByKey};
          let changed = false;

          for (const incoming of books) {
            if (!incoming?.id || !incoming.libraryId) {
              continue;
            }
            const entityKey = makeEntityBookKey(
              incoming.libraryId,
              incoming.id,
            );
            const existingBook = nextBooksByKey[entityKey];
            const stateKey = computeReadingStateKey({
              libraryId: incoming.libraryId,
              isbn: incoming.isbn ?? existingBook?.isbn,
              cleanIsbn: incoming.cleanIsbn ?? existingBook?.cleanIsbn,
              bookId: incoming.id,
            });
            const existingState = state.readingStatesByBookKey[stateKey];
            if (
              existingState?.isOptimistic ||
              state.mutationVersionByEntityKey[entityKey]
            ) {
              if (!existingBook) {
                nextBooksByKey[entityKey] = {
                  ...incoming,
                  ...(existingState
                    ? {
                        readingStatus: existingState.status,
                        ...(existingState.rating !== undefined
                          ? {userRating: existingState.rating}
                          : {}),
                        ...(existingState.reviewedAt !== undefined
                          ? {readStatusReviewedAt: existingState.reviewedAt}
                          : {}),
                        ...(existingState.readMarker !== undefined
                          ? {readMarker: existingState.readMarker}
                          : {}),
                      }
                    : {}),
                };
                changed = true;
              }
              continue;
            }

            nextBooksByKey[entityKey] = {
              ...mergeBookPreservingHeavyDetails(existingBook, incoming),
              id: incoming.id,
              libraryId: incoming.libraryId,
            };
            changed = true;
          }

          if (!changed) {
            return state;
          }
          return {
            booksByKey: nextBooksByKey,
          };
        });
      },

      upsertBooksDelta: (libraryId, books, options) => {
        if (!libraryId || books.length === 0) {
          return;
        }
        set(state => {
          const nextBooksByKey = {...state.booksByKey};
          const existingIds = state.bookIdsByLibrary[libraryId] || [];
          const existingSet = new Set(existingIds);
          const prependedIds: string[] = [];
          const appendedIds: string[] = [];
          const nextMutationVersions = {...state.mutationVersionByEntityKey};
          let versionCounter = state.nextMutationVersion;

          for (const patch of books) {
            if (!patch?.id) {
              continue;
            }
            const entityKey = makeEntityBookKey(libraryId, patch.id);
            const current = nextBooksByKey[entityKey];
            const merged: Book = {
              ...mergeBookPreservingHeavyDetails(current, patch),
              format: patch.format ?? current?.format ?? 'physical',
              addedAt:
                patch.addedAt ?? current?.addedAt ?? new Date().toISOString(),
              title: patch.title ?? current?.title ?? 'Untitled Book',
              author: patch.author ?? current?.author ?? 'Unknown Author',
              id: patch.id,
              libraryId,
            };
            nextBooksByKey[entityKey] = merged;
            nextMutationVersions[entityKey] = versionCounter++;

            if (!existingSet.has(patch.id)) {
              existingSet.add(patch.id);
              if (options?.prependNew !== false) {
                prependedIds.push(patch.id);
              } else {
                appendedIds.push(patch.id);
              }
            }
          }

          const nextIds = [...prependedIds, ...existingIds, ...appendedIds];
          const nextLibraries = {...state.librariesById};
          const countDelta = options?.bookCountDelta ?? 0;
          if (
            countDelta !== 0 &&
            !libraryId.startsWith('virtual_') &&
            nextLibraries[libraryId]
          ) {
            const existingLib = nextLibraries[libraryId];
            const currentCount =
              typeof existingLib.bookCount === 'number'
                ? existingLib.bookCount
                : 0;
            nextLibraries[libraryId] = {
              ...existingLib,
              bookCount: Math.max(0, currentCount + countDelta),
            };
          }

          return {
            booksByKey: nextBooksByKey,
            bookIdsByLibrary: {
              ...state.bookIdsByLibrary,
              [libraryId]: nextIds,
            },
            librariesById: nextLibraries,
            mutationVersionByEntityKey: nextMutationVersions,
            nextMutationVersion: versionCounter,
          };
        });
      },

      patchBookOptimistically: (libraryId, bookId, patch) => {
        const entityKey = makeEntityBookKey(libraryId, bookId);
        const currentState = get();
        const existingBook = currentState.booksByKey[entityKey];
        const cleanIsbn = normalizeCleanIsbn(
          patch.cleanIsbn ||
            patch.isbn ||
            existingBook?.cleanIsbn ||
            existingBook?.isbn,
        );
        const stateKey = computeReadingStateKey({
          libraryId,
          isbn: patch.isbn ?? existingBook?.isbn,
          cleanIsbn,
          bookId,
        });

        const migrated = findExistingStateEntryForEntity(
          currentState.readingStatesByBookKey,
          entityKey,
          stateKey,
        );

        const snapshot: EntityRollbackSnapshot = {
          entityKey,
          stateKey,
          ...(migrated
            ? {
                migratedFromStateKey: migrated.key,
                migratedPreviousEntry: migrated.entry,
              }
            : {}),
          libraryId,
          bookId,
          previousBook: existingBook,
          previousLibraryBookIds: currentState.bookIdsByLibrary[libraryId],
          previousReadingState: currentState.readingStatesByBookKey[stateKey],
          previousIsbnStateKey: cleanIsbn
            ? {
                cleanIsbn,
                stateKey: currentState.isbnReadingStateIndex[cleanIsbn],
              }
            : null,
        };

        const assignedVersion = currentState.nextMutationVersion;

        set(state => {
          const nextBooksByKey = {...state.booksByKey};
          const nextReadingStates = {...state.readingStatesByBookKey};
          const nextIsbnIndex = {...state.isbnReadingStateIndex};
          const prevBook = nextBooksByKey[entityKey];

          if (prevBook || patch.title) {
            nextBooksByKey[entityKey] = {
              ...(prevBook || {}),
              ...patch,
              id: bookId,
              libraryId,
              format: patch.format ?? prevBook?.format ?? 'physical',
              addedAt:
                patch.addedAt ?? prevBook?.addedAt ?? new Date().toISOString(),
              title: patch.title ?? prevBook?.title ?? 'Untitled Book',
              author: patch.author ?? prevBook?.author ?? 'Unknown Author',
            };
          }

          if (patch.readingStatus !== undefined) {
            const normalizedStatus = normalizeStatusValue(patch.readingStatus);
            const prevStateEntry =
              nextReadingStates[stateKey] ?? migrated?.entry;
            if (migrated) {
              delete nextReadingStates[migrated.key];
            }
            const nowMs = Date.now();
            nextReadingStates[stateKey] = {
              stateKey,
              entityKey,
              libraryId,
              bookId,
              ...(cleanIsbn ? {cleanIsbn} : {}),
              status: normalizedStatus,
              rating: patch.userRating ?? prevStateEntry?.rating,
              reviewedAt:
                patch.readStatusReviewedAt !== undefined
                  ? patch.readStatusReviewedAt
                  : prevStateEntry?.reviewedAt,
              startedAt:
                patch.startedAt !== undefined
                  ? patch.startedAt
                  : prevStateEntry?.startedAt,
              finishedAt:
                patch.finishedAt !== undefined
                  ? patch.finishedAt
                  : prevStateEntry?.finishedAt,
              readMarker:
                patch.readMarker !== undefined
                  ? patch.readMarker
                  : prevStateEntry?.readMarker,
              bookHint: prevStateEntry?.bookHint,
              updatedAtMs: nowMs,
              isOptimistic: true,
              isLocalMutation: true,
            };
            if (normalizedStatus === 'unset') {
              if (cleanIsbn && nextIsbnIndex[cleanIsbn] === stateKey) {
                delete nextIsbnIndex[cleanIsbn];
              }
            } else if (cleanIsbn) {
              nextIsbnIndex[cleanIsbn] = stateKey;
            }
          }

          return {
            booksByKey: nextBooksByKey,
            readingStatesByBookKey: nextReadingStates,
            isbnReadingStateIndex: nextIsbnIndex,
            mutationVersionByEntityKey: {
              ...state.mutationVersionByEntityKey,
              [entityKey]: assignedVersion,
            },
            nextMutationVersion: state.nextMutationVersion + 1,
          };
        });

        return {version: assignedVersion, snapshot};
      },

      clearLibraryEnrichmentField: (libraryId, field) => {
        if (!libraryId) {
          return;
        }
        set(state => {
          const ids = state.bookIdsByLibrary[libraryId] || [];
          if (ids.length === 0) {
            return state;
          }
          const nextBooksByKey = {...state.booksByKey};
          const nextMutationVersions = {...state.mutationVersionByEntityKey};
          let versionCounter = state.nextMutationVersion;

          for (const bookId of ids) {
            const entityKey = makeEntityBookKey(libraryId, bookId);
            const existing = nextBooksByKey[entityKey];
            if (!existing) {
              continue;
            }
            nextBooksByKey[entityKey] = clearBookEnrichmentFieldOnEntity(
              existing,
              field,
            );
            nextMutationVersions[entityKey] = versionCounter++;
          }

          return {
            booksByKey: nextBooksByKey,
            mutationVersionByEntityKey: nextMutationVersions,
            nextMutationVersion: versionCounter,
          };
        });
      },

      removeBooks: (libraryId, bookIds, options) => {
        if (!libraryId || bookIds.length === 0) {
          return [];
        }
        const snapshots: EntityRollbackSnapshot[] = [];
        const currentState = get();
        const removeSet = new Set(bookIds);
        const prevIds = currentState.bookIdsByLibrary[libraryId];

        for (const bookId of bookIds) {
          const entityKey = makeEntityBookKey(libraryId, bookId);
          const prevBook = currentState.booksByKey[entityKey];
          const cleanIsbn = normalizeCleanIsbn(
            prevBook?.cleanIsbn || prevBook?.isbn,
          );
          const stateKey = computeReadingStateKey({
            libraryId,
            isbn: prevBook?.isbn,
            cleanIsbn,
            bookId,
          });
          const migrated = findExistingStateEntryForEntity(
            currentState.readingStatesByBookKey,
            entityKey,
            stateKey,
          );
          snapshots.push({
            entityKey,
            stateKey,
            ...(migrated
              ? {
                  migratedFromStateKey: migrated.key,
                  migratedPreviousEntry: migrated.entry,
                }
              : {}),
            libraryId,
            bookId,
            previousBook: prevBook,
            previousLibraryBookIds: prevIds,
            previousReadingState: currentState.readingStatesByBookKey[stateKey],
            previousIsbnStateKey: cleanIsbn
              ? {
                  cleanIsbn,
                  stateKey: currentState.isbnReadingStateIndex[cleanIsbn],
                }
              : null,
          });
        }

        set(state => {
          const nextBooksByKey = {...state.booksByKey};
          const nextReadingStates = {...state.readingStatesByBookKey};
          const nextIsbnIndex = {...state.isbnReadingStateIndex};
          const nextMutationVersions = {...state.mutationVersionByEntityKey};
          let versionCounter = state.nextMutationVersion;
          const nowMs = Date.now();

          for (const bookId of bookIds) {
            const entityKey = makeEntityBookKey(libraryId, bookId);
            const prevBook = nextBooksByKey[entityKey];
            const cleanIsbn = normalizeCleanIsbn(
              prevBook?.cleanIsbn || prevBook?.isbn,
            );
            const stateKey = computeReadingStateKey({
              libraryId,
              isbn: prevBook?.isbn,
              cleanIsbn,
              bookId,
            });
            const migrated = findExistingStateEntryForEntity(
              nextReadingStates,
              entityKey,
              stateKey,
            );
            if (migrated) {
              delete nextReadingStates[migrated.key];
            }
            delete nextBooksByKey[entityKey];
            nextReadingStates[stateKey] = {
              stateKey,
              entityKey,
              libraryId,
              bookId,
              ...(cleanIsbn ? {cleanIsbn} : {}),
              status: 'unset',
              updatedAtMs: nowMs,
              isOptimistic: false,
              isLocalMutation: true,
            };
            if (cleanIsbn && nextIsbnIndex[cleanIsbn] === stateKey) {
              delete nextIsbnIndex[cleanIsbn];
            }
            nextMutationVersions[entityKey] = versionCounter++;
          }

          const existingIds = state.bookIdsByLibrary[libraryId] || [];
          const filteredIds = existingIds.filter(id => !removeSet.has(id));

          const nextLibraries = {...state.librariesById};
          const countDelta = options?.bookCountDelta ?? 0;
          if (
            countDelta !== 0 &&
            !libraryId.startsWith('virtual_') &&
            nextLibraries[libraryId]
          ) {
            const existingLib = nextLibraries[libraryId];
            const currentCount =
              typeof existingLib.bookCount === 'number'
                ? existingLib.bookCount
                : 0;
            nextLibraries[libraryId] = {
              ...existingLib,
              bookCount: Math.max(0, currentCount + countDelta),
            };
          }

          return {
            booksByKey: nextBooksByKey,
            bookIdsByLibrary: {
              ...state.bookIdsByLibrary,
              [libraryId]: filteredIds,
            },
            readingStatesByBookKey: nextReadingStates,
            isbnReadingStateIndex: nextIsbnIndex,
            librariesById: nextLibraries,
            mutationVersionByEntityKey: nextMutationVersions,
            nextMutationVersion: versionCounter,
          };
        });

        return snapshots;
      },

      patchReadingState: params => {
        const {libraryId, bookId} = params;
        const entityKey = makeEntityBookKey(libraryId, bookId);
        const currentState = get();
        const existingBook = currentState.booksByKey[entityKey];
        const cleanIsbn = normalizeCleanIsbn(
          params.cleanIsbn ||
            params.isbn ||
            existingBook?.cleanIsbn ||
            existingBook?.isbn,
        );
        const stateKey = computeReadingStateKey({
          libraryId,
          cleanIsbn,
          bookId,
        });

        const migrated = findExistingStateEntryForEntity(
          currentState.readingStatesByBookKey,
          entityKey,
          stateKey,
        );

        const snapshot: EntityRollbackSnapshot = {
          entityKey,
          stateKey,
          ...(migrated
            ? {
                migratedFromStateKey: migrated.key,
                migratedPreviousEntry: migrated.entry,
              }
            : {}),
          libraryId,
          bookId,
          previousBook: existingBook,
          previousLibraryBookIds: currentState.bookIdsByLibrary[libraryId],
          previousReadingState: currentState.readingStatesByBookKey[stateKey],
          previousIsbnStateKey: cleanIsbn
            ? {
                cleanIsbn,
                stateKey: currentState.isbnReadingStateIndex[cleanIsbn],
              }
            : null,
        };

        const assignedVersion = currentState.nextMutationVersion;
        const normalizedStatus = normalizeStatusValue(params.status);

        set(state => {
          const nextBooksByKey = {...state.booksByKey};
          const nextReadingStates = {...state.readingStatesByBookKey};
          const nextIsbnIndex = {...state.isbnReadingStateIndex};
          const prevStateEntry = nextReadingStates[stateKey] ?? migrated?.entry;
          if (migrated) {
            delete nextReadingStates[migrated.key];
          }
          const nowMs = Date.now();

          nextReadingStates[stateKey] = {
            stateKey,
            entityKey,
            libraryId,
            bookId,
            ...(cleanIsbn ? {cleanIsbn} : {}),
            status: normalizedStatus,
            rating: params.rating ?? prevStateEntry?.rating,
            reviewedAt:
              params.reviewedAt !== undefined
                ? params.reviewedAt
                : prevStateEntry?.reviewedAt,
            startedAt:
              params.startedAt !== undefined
                ? params.startedAt
                : prevStateEntry?.startedAt,
            finishedAt:
              params.finishedAt !== undefined
                ? params.finishedAt
                : prevStateEntry?.finishedAt,
            readMarker:
              params.readMarker !== undefined
                ? params.readMarker
                : prevStateEntry?.readMarker,
            bookHint: params.bookHint ?? prevStateEntry?.bookHint,
            updatedAtMs: nowMs,
            isOptimistic: Boolean(params.isOptimistic),
            isLocalMutation: true,
          };

          if (normalizedStatus === 'unset') {
            if (cleanIsbn && nextIsbnIndex[cleanIsbn] === stateKey) {
              delete nextIsbnIndex[cleanIsbn];
            }
          } else if (cleanIsbn) {
            nextIsbnIndex[cleanIsbn] = stateKey;
          }

          const bookRecord = nextBooksByKey[entityKey];
          if (bookRecord) {
            nextBooksByKey[entityKey] = {
              ...bookRecord,
              readingStatus: normalizedStatus,
              ...(params.rating !== undefined
                ? {userRating: params.rating}
                : {}),
              ...(params.reviewedAt !== undefined
                ? {readStatusReviewedAt: params.reviewedAt}
                : {}),
              ...(params.startedAt !== undefined
                ? {startedAt: params.startedAt ?? undefined}
                : {}),
              ...(params.finishedAt !== undefined
                ? {finishedAt: params.finishedAt ?? undefined}
                : {}),
              ...(params.readMarker !== undefined
                ? {readMarker: params.readMarker ?? undefined}
                : {}),
            };
          } else if (params.bookHint?.title) {
            nextBooksByKey[entityKey] = {
              id: bookId,
              libraryId,
              libraryName: params.bookHint.libraryName,
              title: params.bookHint.title,
              author: params.bookHint.author || 'Unknown Author',
              coverUrl: params.bookHint.coverUrl,
              coverUrlRaw: params.bookHint.coverUrlRaw,
              isbn: params.isbn ?? params.bookHint.isbn,
              ...(cleanIsbn ? {cleanIsbn} : {}),
              publishedDate: params.bookHint.publishedDate,
              primaryGenre: params.bookHint.primaryGenre,
              subgenres: params.bookHint.subgenres,
              series: params.bookHint.series,
              synopsis: params.bookHint.synopsis,
              format: params.bookHint.format ?? 'physical',
              ownershipStatus: params.bookHint.ownershipStatus,
              addedAt: params.bookHint.addedAt ?? new Date().toISOString(),
              readingStatus: normalizedStatus,
              ...(params.rating !== undefined
                ? {userRating: params.rating}
                : {}),
              ...(params.reviewedAt !== undefined
                ? {readStatusReviewedAt: params.reviewedAt}
                : {}),
              ...(params.startedAt !== undefined
                ? {startedAt: params.startedAt ?? undefined}
                : {}),
              ...(params.finishedAt !== undefined
                ? {finishedAt: params.finishedAt ?? undefined}
                : {}),
              ...(params.readMarker !== undefined
                ? {readMarker: params.readMarker ?? undefined}
                : {}),
            };
          }

          return {
            booksByKey: nextBooksByKey,
            readingStatesByBookKey: nextReadingStates,
            isbnReadingStateIndex: nextIsbnIndex,
            mutationVersionByEntityKey: {
              ...state.mutationVersionByEntityKey,
              [entityKey]: assignedVersion,
            },
            nextMutationVersion: state.nextMutationVersion + 1,
          };
        });

        return {version: assignedVersion, snapshot};
      },

      rollbackEntitySnapshot: (snapshot, expectedVersion) => {
        const currentVersion =
          get().mutationVersionByEntityKey[snapshot.entityKey] ?? 0;
        if (
          expectedVersion !== undefined &&
          currentVersion !== expectedVersion
        ) {
          // Newer mutation superseded this optimistic patch; ignore stale rollback
          return false;
        }

        set(state => applyEntityRollbackState(state, snapshot));

        return true;
      },

      hydrateTrackedShelfItems: items => {
        if (!items || items.length === 0) {
          return;
        }
        set(state => applyTrackedShelfItemsHydration(state, items));
      },

      clearAllEntities: () => {
        set({
          ...INITIAL_ENTITY_CACHE_STATE,
        });
      },
    }),
    {
      name: 'bookish/entityCacheStore',
      enabled: import.meta.env.DEV,
    },
  ),
);
