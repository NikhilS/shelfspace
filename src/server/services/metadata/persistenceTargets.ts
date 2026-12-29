import type {
  EnrichableBook,
  EnrichmentKind,
  ProviderBookOutcome,
} from '../../../types';
import {bookDetailsDocConverter, bookDocConverter} from '../book';
import {getAdminDb} from '../firebaseAdmin';
import type {AbstractEnrichmentProvider} from './abstractEnrichmentProvider';
import {
  commitPendingEnrichmentWrites,
  createEnrichmentWriteCollector,
  type PerBookBatchCommitUpdate,
} from './enrichmentWriteBuilder';

export interface CommittedBatchReport {
  readonly stageIndex: number;
  readonly kind: EnrichmentKind;
  readonly processedCount: number;
  readonly notApplicableCount: number;
  readonly unresolvedCount: number;
  readonly failedCount: number;
  readonly previewPatches: ReadonlyArray<Record<string, unknown>>;
  readonly bookUpdates: readonly PerBookBatchCommitUpdate[];
}

export interface EnrichmentPersistenceTarget {
  commitProviderBatch<Value>(params: {
    stageIndex: number;
    provider: AbstractEnrichmentProvider<Value>;
    books: readonly EnrichableBook[];
    outcomes: ReadonlyMap<string, ProviderBookOutcome<Value>>;
    allowAiFallback?: boolean;
  }): Promise<CommittedBatchReport>;
}

export interface LoadedLibraryEnrichmentDataset {
  readonly target: FirestoreLibraryPersistenceTarget;
  readonly books: readonly EnrichableBook[];
  readonly missingOrUntitledBookIds: readonly string[];
}

const FIRESTORE_GET_ALL_CHUNK_SIZE = 450;

async function getAllSnapshotsChunked(
  db: FirebaseFirestore.Firestore,
  refs: readonly FirebaseFirestore.DocumentReference[],
): Promise<FirebaseFirestore.DocumentSnapshot[]> {
  if (refs.length === 0) {
    return [];
  }
  const snapshots: FirebaseFirestore.DocumentSnapshot[] = [];
  for (let i = 0; i < refs.length; i += FIRESTORE_GET_ALL_CHUNK_SIZE) {
    const chunk = refs.slice(i, i + FIRESTORE_GET_ALL_CHUNK_SIZE);
    const chunkSnaps = await db.getAll(...chunk);
    snapshots.push(...chunkSnaps);
  }
  return snapshots;
}

/**
 * Firestore persistence adapter writing enriched `/books/{bookId}` dot-notation
 * updates and `/bookDetails/{bookId}` merges atomically after every provider batch,
 * with deleted-book `NOT_FOUND` fallback safety.
 */
export class FirestoreLibraryPersistenceTarget implements EnrichmentPersistenceTarget {
  private readonly booksCollection: FirebaseFirestore.CollectionReference;
  private readonly detailsCollection: FirebaseFirestore.CollectionReference;

  constructor(
    private readonly db: FirebaseFirestore.Firestore,
    readonly libraryId: string,
    private readonly rawDocsById: Map<string, Record<string, unknown>>,
  ) {
    this.booksCollection = db
      .collection('libraries')
      .doc(libraryId)
      .collection('books');
    this.detailsCollection = db
      .collection('libraries')
      .doc(libraryId)
      .collection('bookDetails');
  }

  static async loadForBooks(
    libraryId: string,
    bookIds: readonly string[],
    options?: {
      db?: FirebaseFirestore.Firestore;
      signal?: AbortSignal;
    },
  ): Promise<LoadedLibraryEnrichmentDataset> {
    const db = options?.db ?? getAdminDb();
    const rawDocsById = new Map<string, Record<string, unknown>>();
    const target = new FirestoreLibraryPersistenceTarget(
      db,
      libraryId,
      rawDocsById,
    );

    const uniqueBookIds = Array.from(new Set(bookIds));
    if (uniqueBookIds.length === 0 || options?.signal?.aborted) {
      return {
        target,
        books: [],
        missingOrUntitledBookIds: [],
      };
    }

    const booksCol = db
      .collection('libraries')
      .doc(libraryId)
      .collection('books');
    const detailsCol = db
      .collection('libraries')
      .doc(libraryId)
      .collection('bookDetails');

    const bookRefs = uniqueBookIds.map(id => booksCol.doc(id));
    const bookSnaps = await getAllSnapshotsChunked(db, bookRefs);

    const books: EnrichableBook[] = [];
    const missingOrUntitledBookIds: string[] = [];
    const detailLookupIndices: Array<{bookId: string; index: number}> = [];

    for (let i = 0; i < uniqueBookIds.length; i++) {
      if (options?.signal?.aborted) {
        break;
      }
      const bookId = uniqueBookIds[i];
      const snap = bookSnaps[i];
      if (!snap?.exists) {
        missingOrUntitledBookIds.push(bookId);
        continue;
      }

      const rawData = (snap.data?.() || {}) as Record<string, unknown>;
      const parsedBook = bookDocConverter.fromFirestore(
        bookId,
        rawData,
        `/libraries/${libraryId}/books/${bookId}`,
      );
      const title =
        typeof parsedBook.title === 'string' ? parsedBook.title.trim() : '';
      if (!title) {
        missingOrUntitledBookIds.push(bookId);
        continue;
      }

      rawDocsById.set(bookId, parsedBook);

      const enrichable: EnrichableBook = {
        id: bookId,
        title,
        author: parsedBook.author || 'Unknown Author',
        ...(parsedBook.isbn ? {isbn: parsedBook.isbn} : {}),
        ...(parsedBook.cleanIsbn ? {cleanIsbn: parsedBook.cleanIsbn} : {}),
        ...(parsedBook.coverUrl ? {coverUrl: parsedBook.coverUrl} : {}),
        ...(parsedBook.coverUrlRaw
          ? {coverUrlRaw: parsedBook.coverUrlRaw}
          : {}),
        ...(parsedBook.publishedDate
          ? {publishedDate: parsedBook.publishedDate}
          : {}),
        ...(typeof parsedBook.pageCount === 'number'
          ? {pageCount: parsedBook.pageCount}
          : {}),
        ...(parsedBook.primaryGenre
          ? {primaryGenre: parsedBook.primaryGenre}
          : {}),
        ...(parsedBook.subgenres ? {subgenres: parsedBook.subgenres} : {}),
        ...(parsedBook.isCustomPrimary !== undefined
          ? {isCustomPrimary: parsedBook.isCustomPrimary}
          : {}),
        ...(parsedBook.series ? {series: parsedBook.series} : {}),
        ...(parsedBook.geoMetadata
          ? {geoMetadata: parsedBook.geoMetadata}
          : {}),
        ...(parsedBook.temporalMetadata &&
        typeof parsedBook.temporalMetadata.isNonHistorical === 'boolean'
          ? {
              temporalMetadata: parsedBook.temporalMetadata,
            }
          : {}),
        ...(parsedBook.enrichmentStatus
          ? {enrichmentStatus: parsedBook.enrichmentStatus}
          : {}),
        ...(parsedBook.bookDetailsMetadata
          ? {bookDetailsMetadata: parsedBook.bookDetailsMetadata}
          : {}),
      };

      const index = books.length;
      books.push(enrichable);
      detailLookupIndices.push({bookId, index});
    }

    if (detailLookupIndices.length > 0 && !options?.signal?.aborted) {
      const detailRefs = detailLookupIndices.map(item =>
        detailsCol.doc(item.bookId),
      );
      const detailSnaps = await getAllSnapshotsChunked(db, detailRefs);
      for (let j = 0; j < detailLookupIndices.length; j++) {
        const {bookId, index} = detailLookupIndices[j];
        const detailSnap = detailSnaps[j];
        const targetBook = books[index];
        if (!targetBook) {
          continue;
        }
        if (detailSnap?.exists) {
          const parsedDetails = bookDetailsDocConverter.fromFirestore(
            bookId,
            detailSnap.data?.() || {},
            `/libraries/${libraryId}/bookDetails/${bookId}`,
          );
          if (
            !targetBook.synopsis &&
            typeof parsedDetails.synopsis === 'string' &&
            parsedDetails.synopsis.trim()
          ) {
            targetBook.synopsis = parsedDetails.synopsis.trim();
          }
          if (
            !targetBook.authorBio &&
            typeof parsedDetails.authorBio === 'string' &&
            parsedDetails.authorBio.trim()
          ) {
            targetBook.authorBio = parsedDetails.authorBio.trim();
          }
          if (
            !targetBook.embedding &&
            Array.isArray(parsedDetails.embedding) &&
            parsedDetails.embedding.length > 0
          ) {
            targetBook.embedding = parsedDetails.embedding;
          }
        }
      }
    }

    return {
      target,
      books,
      missingOrUntitledBookIds,
    };
  }

  async commitProviderBatch<Value>(params: {
    stageIndex: number;
    provider: AbstractEnrichmentProvider<Value>;
    books: readonly EnrichableBook[];
    outcomes: ReadonlyMap<string, ProviderBookOutcome<Value>>;
    allowAiFallback?: boolean;
  }): Promise<CommittedBatchReport> {
    const {stageIndex, provider, books, outcomes, allowAiFallback} = params;
    const nowIso = new Date().toISOString();
    const collector = createEnrichmentWriteCollector({
      libraryId: this.libraryId,
      provider: provider,
      allowAiFallback,
      booksCollection: this.booksCollection,
      detailsCollection: this.detailsCollection,
      nowIso,
    });

    let unresolvedCount = 0;
    let failedCount = 0;

    for (const book of books) {
      const rawDoc =
        this.rawDocsById.get(book.id) ??
        (book as unknown as Record<string, unknown>);
      const outcome = outcomes.get(book.id);

      if (!outcome || outcome.status === 'unresolved') {
        unresolvedCount++;
        collector.commitUnresolvedBook({
          bookData: book,
          rawDoc,
          bonusCatalog: outcome?.bonusCatalog,
        });
        continue;
      }

      if (outcome.status === 'enriched') {
        collector.commitResolvedBook({
          bookData: book,
          rawDoc,
          value: outcome.value,
          winningProvider: outcome.source,
          bonusCatalog: outcome.bonusCatalog,
        });
        continue;
      }

      if (outcome.status === 'not_applicable') {
        if (outcome.value !== undefined) {
          collector.commitResolvedBook({
            bookData: book,
            rawDoc,
            value: outcome.value,
            winningProvider: outcome.source,
            bonusCatalog: outcome.bonusCatalog,
            isNotApplicableValue: true,
          });
        } else {
          collector.commitNotApplicableBook({
            bookData: book,
            rawDoc,
            bonusCatalog: outcome.bonusCatalog,
          });
        }
        continue;
      }

      failedCount++;
      collector.commitFailedBook({
        bookId: book.id,
        error: outcome.error,
      });
    }

    await commitPendingEnrichmentWrites(this.db, collector.pendingWrites);
    collector.applyRawDocMutations(this.rawDocsById);

    const actualFailedFromValidation = collector.pendingProgressUpdates.filter(
      u => u.outcome === 'failed',
    ).length;

    return {
      stageIndex,
      kind: provider.kind,
      processedCount: collector.getProcessedCount(),
      notApplicableCount: collector.getPrunedCount(),
      unresolvedCount,
      failedCount: Math.max(failedCount, actualFailedFromValidation),
      previewPatches: collector.results,
      bookUpdates: collector.pendingProgressUpdates,
    };
  }
}

export interface DraftEnrichmentSummary {
  readonly books: EnrichableBook[];
  readonly sourcesByBookId: ReadonlyMap<string, readonly string[]>;
  readonly fieldSourcesByBookId: ReadonlyMap<string, Record<string, string>>;
}

/**
 * In-memory persistence adapter used when enriching staged book drafts (via UI
 * staging or `/api/v1/libraries/:libraryId/stagedBooks:batchCreate`) prior to `/books` creation.
 */
export class InMemoryDraftPersistenceTarget implements EnrichmentPersistenceTarget {
  private readonly booksById = new Map<string, EnrichableBook>();
  private readonly sourcesByBookId = new Map<string, Set<string>>();
  private readonly fieldSourcesByBookId = new Map<
    string,
    Record<string, string>
  >();

  constructor(drafts: readonly EnrichableBook[]) {
    for (const draft of drafts) {
      this.booksById.set(draft.id, {...draft});
      this.sourcesByBookId.set(draft.id, new Set<string>());
      this.fieldSourcesByBookId.set(draft.id, {});
    }
  }

  private recordSource(bookId: string, field: string, source?: string): void {
    if (!source || !source.trim()) {
      return;
    }
    const clean = source.trim();
    const set = this.sourcesByBookId.get(bookId) ?? new Set<string>();
    set.add(clean);
    this.sourcesByBookId.set(bookId, set);

    const fieldMap = this.fieldSourcesByBookId.get(bookId) ?? {};
    if (!fieldMap[field]) {
      fieldMap[field] = clean;
    }
    this.fieldSourcesByBookId.set(bookId, fieldMap);
  }

  async commitProviderBatch<Value>(params: {
    stageIndex: number;
    provider: AbstractEnrichmentProvider<Value>;
    books: readonly EnrichableBook[];
    outcomes: ReadonlyMap<string, ProviderBookOutcome<Value>>;
  }): Promise<CommittedBatchReport> {
    const {stageIndex, provider, books, outcomes} = params;
    const bookUpdates: PerBookBatchCommitUpdate[] = [];
    const previewPatches: Array<Record<string, unknown>> = [];
    let processedCount = 0;
    let notApplicableCount = 0;
    let unresolvedCount = 0;
    let failedCount = 0;

    for (const book of books) {
      const current = this.booksById.get(book.id) ?? book;
      const outcome = outcomes.get(book.id);
      if (!outcome) {
        unresolvedCount++;
        bookUpdates.push({
          bookId: book.id,
          kind: provider.kind,
          outcome: 'unresolved',
        });
        continue;
      }

      const updatedBook = provider.applyToBook(current, outcome);
      this.booksById.set(book.id, updatedBook);

      if ('bonusCatalog' in outcome && outcome.bonusCatalog?.winningProvider) {
        const bonusWinner = outcome.bonusCatalog.winningProvider;
        if (!current.coverUrl && updatedBook.coverUrl) {
          this.recordSource(book.id, 'coverUrl', bonusWinner);
        }
        if (!current.isbn && updatedBook.isbn) {
          this.recordSource(book.id, 'isbn', bonusWinner);
        }
        if (!current.publishedDate && updatedBook.publishedDate) {
          this.recordSource(book.id, 'publishedDate', bonusWinner);
        }
        if (!current.series && updatedBook.series) {
          this.recordSource(book.id, 'series', bonusWinner);
        }
        if (!current.synopsis && updatedBook.synopsis) {
          this.recordSource(book.id, 'synopsis', bonusWinner);
        }
      }

      if (outcome.status === 'enriched') {
        processedCount++;
        this.recordSource(book.id, provider.kind, outcome.source);
        previewPatches.push({id: book.id});
        bookUpdates.push({
          bookId: book.id,
          kind: provider.kind,
          outcome: 'enriched',
          winningProviders: {[provider.kind]: outcome.source},
          updatedFields: [provider.kind],
        });
      } else if (outcome.status === 'not_applicable') {
        notApplicableCount++;
        bookUpdates.push({
          bookId: book.id,
          kind: provider.kind,
          outcome: 'not_applicable',
        });
      } else if (outcome.status === 'unresolved') {
        unresolvedCount++;
        bookUpdates.push({
          bookId: book.id,
          kind: provider.kind,
          outcome: 'unresolved',
        });
      } else {
        failedCount++;
        bookUpdates.push({
          bookId: book.id,
          kind: provider.kind,
          outcome: 'failed',
          error: outcome.error,
        });
      }
    }

    return {
      stageIndex,
      kind: provider.kind,
      processedCount,
      notApplicableCount,
      unresolvedCount,
      failedCount,
      previewPatches,
      bookUpdates,
    };
  }

  getSummary(): DraftEnrichmentSummary {
    const sources = new Map<string, readonly string[]>();
    for (const [bookId, set] of this.sourcesByBookId.entries()) {
      sources.set(bookId, Array.from(set));
    }
    return {
      books: Array.from(this.booksById.values()),
      sourcesByBookId: sources,
      fieldSourcesByBookId: this.fieldSourcesByBookId,
    };
  }
}
