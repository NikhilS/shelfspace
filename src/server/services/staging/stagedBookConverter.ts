import {
  computeBookDedupeKey,
  normalizeIsbnForDedupe,
} from '../../../lib/catalogNormalization';
import {
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {
  storedStagedBookDocSchema,
  type StagedBookEnrichmentStatus,
  type StoredStagedBookDoc,
} from '../../../schemas/staging';
import {normalizeFirestoreTimestamp} from '../book';

function hasNonEmptyText(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

/**
 * Computes how complete a staged draft's catalog/book details are for display
 * and review triage.
 */
export function computeStagedEnrichmentStatus(fields: {
  coverUrl?: string | null;
  synopsis?: string | null;
  primaryGenre?: string | null;
  publishedDate?: string | null;
  pageCount?: number | null;
  series?: string | null;
}): StagedBookEnrichmentStatus {
  const hasCover = hasNonEmptyText(fields.coverUrl);
  const hasSynopsis = hasNonEmptyText(fields.synopsis);
  const hasGenre = hasNonEmptyText(fields.primaryGenre);
  const hasPublishedDate = hasNonEmptyText(fields.publishedDate);
  const hasPageCount =
    typeof fields.pageCount === 'number' &&
    Number.isFinite(fields.pageCount) &&
    fields.pageCount > 0;
  const hasSeries = hasNonEmptyText(fields.series);

  if (
    hasCover &&
    (hasSynopsis || hasGenre || (hasPublishedDate && hasPageCount))
  ) {
    return 'enriched';
  }
  if (
    hasCover ||
    hasSynopsis ||
    hasGenre ||
    hasPublishedDate ||
    hasPageCount ||
    hasSeries
  ) {
    return 'partial';
  }
  return 'minimal';
}

export const stagedBookDocConverter = {
  fromFirestore(
    docId: string,
    raw: Record<string, unknown>,
    documentPath: string,
  ): StoredStagedBookDoc {
    const createdAt =
      normalizeFirestoreTimestamp(raw.createdAt) ?? new Date(0).toISOString();
    const updatedAt = normalizeFirestoreTimestamp(raw.updatedAt) ?? createdAt;
    const resolvedAt = normalizeFirestoreTimestamp(raw.resolvedAt);

    const title =
      typeof raw.title === 'string' && raw.title.trim().length > 0
        ? raw.title.trim()
        : 'Untitled Book';
    const author =
      typeof raw.author === 'string' && raw.author.trim().length > 0
        ? raw.author.trim()
        : 'Unknown Author';

    const isbn =
      typeof raw.isbn === 'string' && raw.isbn.trim().length > 0
        ? raw.isbn.trim()
        : undefined;
    const computedCleanIsbn =
      typeof raw.cleanIsbn === 'string' && raw.cleanIsbn.trim().length > 0
        ? raw.cleanIsbn.trim()
        : normalizeIsbnForDedupe(isbn) || undefined;
    const computedDedupeKey =
      typeof raw.dedupeKey === 'string' && raw.dedupeKey.trim().length > 0
        ? raw.dedupeKey.trim()
        : computeBookDedupeKey(title, author) || undefined;

    const candidate: Record<string, unknown> = {
      ...raw,
      id: docId,
      title,
      author,
      createdAt,
      updatedAt,
    };

    if (isbn !== undefined) {
      candidate.isbn = isbn;
    } else {
      delete candidate.isbn;
    }

    if (computedCleanIsbn !== undefined) {
      candidate.cleanIsbn = computedCleanIsbn;
    } else {
      delete candidate.cleanIsbn;
    }

    if (computedDedupeKey !== undefined) {
      candidate.dedupeKey = computedDedupeKey;
    } else {
      delete candidate.dedupeKey;
    }

    if (resolvedAt !== undefined) {
      candidate.resolvedAt = resolvedAt;
    } else {
      delete candidate.resolvedAt;
    }
    if (
      candidate.geoMetadata &&
      typeof candidate.geoMetadata === 'object' &&
      'locations' in candidate.geoMetadata &&
      !('countries' in candidate.geoMetadata)
    ) {
      delete candidate.geoMetadata;
    }

    if (
      typeof raw.enrichmentStatus !== 'string' ||
      !['enriched', 'partial', 'minimal'].includes(raw.enrichmentStatus)
    ) {
      candidate.enrichmentStatus = computeStagedEnrichmentStatus({
        coverUrl: typeof raw.coverUrl === 'string' ? raw.coverUrl : undefined,
        synopsis: typeof raw.synopsis === 'string' ? raw.synopsis : undefined,
        primaryGenre:
          typeof raw.primaryGenre === 'string' ? raw.primaryGenre : undefined,
        publishedDate:
          typeof raw.publishedDate === 'string' ? raw.publishedDate : undefined,
        pageCount:
          typeof raw.pageCount === 'number' ? raw.pageCount : undefined,
        series: typeof raw.series === 'string' ? raw.series : undefined,
      });
    }

    for (const key of Object.keys(candidate)) {
      if (candidate[key] === undefined) {
        delete candidate[key];
      }
    }

    return validateFirestoreReadPayload(storedStagedBookDocSchema, candidate, {
      entity: 'StoredStagedBookDoc',
      documentPath,
      operation: 'read',
    });
  },

  toFirestoreWrite(
    docId: string,
    payload: Record<string, unknown>,
    operation: 'create' | 'update',
    documentPath: string,
  ): Record<string, unknown> {
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(payload)) {
      if (value !== undefined) {
        clean[key] = value;
      }
    }

    if (operation === 'create') {
      clean.id = docId;
      validateFirestoreWritePayload(storedStagedBookDocSchema, clean, {
        entity: 'StoredStagedBookDoc',
        documentPath,
        operation: 'create',
      });
      return clean;
    }

    validateFirestoreWritePayload(storedStagedBookDocSchema.partial(), clean, {
      entity: 'StoredStagedBookDoc',
      documentPath,
      operation: 'update',
    });
    return clean;
  },
};
