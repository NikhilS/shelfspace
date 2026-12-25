import type {EnrichmentTier} from '../constants/enrichment';
import type {CanonicalEnrichmentType} from '../schemas/libraryApi';
import type {trpc} from '../lib/trpc';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import type {Book, ReadingShelfSummary} from '../types';

export type PerBookJobStage =
  | 'queued'
  | 'evaluating_decisions'
  | 'fetching_catalog'
  | 'fetching_ai'
  | 'completed'
  | 'skipped'
  | 'failed';

export interface BookJobTelemetry {
  bookId: string;
  stage: PerBookJobStage;
  winningProviders?: Record<string, string>;
  updatedFields?: string[];
  error?: string;
  updatedAt: number;
}

export interface ProviderTelemetrySummary {
  activeProviders: string[];
  delayedProviders: string[];
  cooldownProviders: Array<{providerId: string; cooldownRemainingMs: number}>;
  exhaustedProviders: string[];
  totalInFlight: number;
  maxGlobalConcurrent: number;
}

export interface ActiveEnrichmentWave {
  waveNumber: number;
  totalWaves: number;
  tier: EnrichmentTier;
  remainingInWave: number;
}

export interface BulkEnrichmentProgress {
  completed: number;
  failed: number;
  total: number;
}

export interface SseJobSnapshotPayload {
  jobId?: string;
  enrichmentType?: CanonicalEnrichmentType;
  status?: 'running' | 'cancelling' | 'completed' | 'cancelled' | 'failed';
  totalBooks?: number;
  completedBooks?: number;
  failedBooks?: number;
  skippedBooks?: number;
  commitSeq?: number;
  startedAt?: number;
  lastError?: string;
  overwrite?: boolean;
  activeWave?: ActiveEnrichmentWave;
  perBookStates?: Record<string, BookJobTelemetry>;
  providerTelemetry?: ProviderTelemetrySummary;
}

export interface SseBookProgressPayload {
  jobId?: string;
  book?: BookJobTelemetry;
  totalBooks?: number;
  completedBooks?: number;
  failedBooks?: number;
  skippedBooks?: number;
}

export interface SseProviderTelemetryPayload {
  telemetry?: ProviderTelemetrySummary;
}

export interface SseBatchCommittedPayload {
  jobId?: string;
  commitSeq?: number;
  results?: Array<Record<string, unknown> & {id: string}>;
  completedBooks?: number;
  failedBooks?: number;
  skippedBooks?: number;
  totalBooks?: number;
  activeWave?: ActiveEnrichmentWave;
}

export interface ParsedSseFrame {
  event: string;
  data: string;
}

export interface SyncChangesDeltaPayload {
  upsertedBooks?: Book[];
  deletedBookIds?: string[];
  syncCursorMs?: number;
  nextCursorMs?: number;
  hasMore?: boolean;
}

export function parseSseJson<Payload>(raw: unknown): Payload | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const parsed: unknown = JSON.parse(raw);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return parsed as Payload;
  }
  return null;
}

/**
 * Parses Server-Sent Event frames from an incremental text buffer, returning
 * complete frames and any trailing incomplete remainder.
 */
export function consumeSseFrames(buffer: string): {
  frames: ParsedSseFrame[];
  remainder: string;
} {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';
  const frames: ParsedSseFrame[] = [];

  for (const block of blocks) {
    const trimmedBlock = block.trim();
    if (!trimmedBlock) {
      continue;
    }
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) {
        continue;
      }
      if (line.startsWith('event:')) {
        eventName = line.slice('event:'.length).trim() || 'message';
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trimStart());
      }
    }
    if (dataLines.length > 0) {
      frames.push({
        event: eventName,
        data: dataLines.join('\n'),
      });
    }
  }

  return {frames, remainder};
}

function mergeLightweightBookPreservingHeavyDetails(
  existing: Record<string, unknown>,
  incoming: Book,
): Record<string, unknown> {
  const merged: Record<string, unknown> = {
    ...existing,
    ...incoming,
  };
  // Preserve heavy `/bookDetails` fields when lightweight `syncChanges` records omit them
  if (incoming.synopsis === undefined && existing.synopsis !== undefined) {
    merged.synopsis = existing.synopsis;
  }
  if (incoming.authorBio === undefined && existing.authorBio !== undefined) {
    merged.authorBio = existing.authorBio;
  }
  if (incoming.embedding === undefined && existing.embedding !== undefined) {
    merged.embedding = existing.embedding;
  }
  if (
    incoming.clusterCoordinates === undefined &&
    existing.clusterCoordinates !== undefined
  ) {
    merged.clusterCoordinates = existing.clusterCoordinates;
  }
  return merged;
}

/**
 * Merges authoritative `book.syncChanges` deltas into `useEntityCacheStore`,
 * `book.list` (preserving >1,000 drained books), `book.get` (preserving cached
 * `/bookDetails` heavy fields), and `readingTracker.getShelf`.
 */
export function applySyncChangesDeltaToCaches(
  targetLibId: string,
  delta: SyncChangesDeltaPayload,
  utils: ReturnType<typeof trpc.useUtils> | null,
): number {
  const upserted = Array.isArray(delta.upsertedBooks)
    ? delta.upsertedBooks
    : [];
  const deletedIds = Array.isArray(delta.deletedBookIds)
    ? delta.deletedBookIds
    : [];

  if (upserted.length === 0 && deletedIds.length === 0) {
    return 0;
  }

  const entityStore = useEntityCacheStore.getState();
  if (upserted.length > 0) {
    const normalizedUpserted = upserted.map(book => ({
      ...book,
      libraryId: book.libraryId || targetLibId,
    }));
    entityStore.upsertBooksDelta(targetLibId, normalizedUpserted);
  }
  if (deletedIds.length > 0) {
    entityStore.removeBooks(targetLibId, deletedIds);
  }

  const upsertedById = new Map(upserted.map(b => [b.id, b]));
  const deletedSet = new Set(deletedIds);

  // 1. Patch `book.list` in-place without invalidating/truncating >1,000 drained books
  if (utils?.book?.list?.setData) {
    utils.book.list.setData({libraryId: targetLibId}, old => {
      if (!old || !Array.isArray(old.books)) {
        return old;
      }
      const seenIds = new Set<string>();
      const nextBooks: typeof old.books = [];
      for (const existing of old.books) {
        if (deletedSet.has(existing.id)) {
          continue;
        }
        seenIds.add(existing.id);
        const incoming = upsertedById.get(existing.id);
        if (incoming) {
          nextBooks.push({
            ...existing,
            ...(incoming as Partial<typeof existing>),
            ...(incoming.synopsis === undefined &&
            existing.synopsis !== undefined
              ? {synopsis: existing.synopsis}
              : {}),
            ...(incoming.authorBio === undefined &&
            existing.authorBio !== undefined
              ? {authorBio: existing.authorBio}
              : {}),
            ...(incoming.embedding === undefined &&
            existing.embedding !== undefined
              ? {embedding: existing.embedding}
              : {}),
            ...(incoming.clusterCoordinates === undefined &&
            existing.clusterCoordinates !== undefined
              ? {clusterCoordinates: existing.clusterCoordinates}
              : {}),
          });
        } else {
          nextBooks.push(existing);
        }
      }
      for (const incoming of upserted) {
        if (!seenIds.has(incoming.id) && !deletedSet.has(incoming.id)) {
          nextBooks.unshift(incoming as (typeof old.books)[number]);
        }
      }
      return {
        ...old,
        books: nextBooks,
      };
    });
  }

  // 2. Patch warm `book.get` cache entries while preserving heavy `/bookDetails` fields
  if (utils?.book?.get?.setData) {
    for (const incoming of upserted) {
      utils.book.get.setData(
        {libraryId: targetLibId, bookId: incoming.id},
        old => {
          if (!old || typeof old !== 'object') {
            return old;
          }
          return mergeLightweightBookPreservingHeavyDetails(
            old,
            incoming,
          ) as typeof old;
        },
      );
    }
    for (const deletedId of deletedIds) {
      utils.book.get.setData(
        {libraryId: targetLibId, bookId: deletedId},
        undefined,
      );
    }
  }

  // 3. Patch `readingTracker.getShelf({shelf: 'all'})` tracked entries belonging to this library
  const getShelfSetData = utils?.readingTracker?.getShelf?.setData;
  if (getShelfSetData && (upserted.length > 0 || deletedIds.length > 0)) {
    getShelfSetData({shelf: 'all'}, old => {
      if (!old || typeof old !== 'object') {
        return old;
      }
      const summary = old as ReadingShelfSummary;
      if (!Array.isArray(summary.items)) {
        return old;
      }
      let touched = false;
      const nextItems = summary.items.map(item => {
        if (item.libraryId !== targetLibId) {
          return item;
        }
        const incoming = upsertedById.get(item.id);
        if (!incoming) {
          return item;
        }
        touched = true;
        return {
          ...item,
          ...(incoming as Partial<typeof item>),
          // Preserve personal reading-tracker attributes stamped by readingShelfHydrator
          libraryId: item.libraryId,
          libraryName: item.libraryName,
          isVirtual: item.isVirtual,
          canEnrichBook: item.canEnrichBook,
          ownershipStatus: item.ownershipStatus,
          readingStatus: item.readingStatus,
          ...(item.userRating !== undefined
            ? {userRating: item.userRating}
            : {}),
          ...(item.userReview !== undefined
            ? {userReview: item.userReview}
            : {}),
          ...(incoming.synopsis === undefined && item.synopsis !== undefined
            ? {synopsis: item.synopsis}
            : {}),
          ...(incoming.authorBio === undefined && item.authorBio !== undefined
            ? {authorBio: item.authorBio}
            : {}),
        };
      });
      if (!touched) {
        return old;
      }
      return {
        ...summary,
        items: nextItems,
      } as typeof old;
    });
  }

  return upserted.length + deletedIds.length;
}

export function applyBookPatchesToCaches(
  targetLibId: string,
  patches: ReadonlyArray<Record<string, unknown> & {id: string}>,
  utils: ReturnType<typeof trpc.useUtils> | null,
): boolean {
  if (patches.length === 0) {
    return false;
  }

  const entityStore = useEntityCacheStore.getState();
  const mergedForStore: Book[] = [];
  for (const patch of patches) {
    const existing = entityStore.booksByKey[`${targetLibId}:${patch.id}`];
    if (existing) {
      mergedForStore.push({
        ...existing,
        ...(patch as Partial<Book>),
        libraryId: targetLibId,
      });
    }
  }
  if (mergedForStore.length > 0) {
    entityStore.upsertBooksDelta(targetLibId, mergedForStore);
  }

  if (utils?.book?.list?.setData) {
    const patchesById = new Map(patches.map(r => [r.id, r]));
    utils.book.list.setData({libraryId: targetLibId}, old => {
      if (!old || !Array.isArray(old.books)) {
        return old;
      }
      return {
        ...old,
        books: old.books.map(b => {
          const patch = patchesById.get(b.id);
          return patch ? {...b, ...(patch as Partial<typeof b>)} : b;
        }),
      };
    });
    return true;
  }

  return mergedForStore.length > 0;
}
