import {FieldValue} from 'firebase-admin/firestore';
import {
  storedBookDetailsDocSchema,
  storedBookDocSchema,
} from '../../../schemas/book';
import {validateFirestoreWritePayload} from '../../../schemas/common';
import type {
  BonusCatalogFields,
  EnrichableBook,
  EnrichmentKind,
  MetadataPersistencePatch,
} from '../../../types';
import {computeBookMissingFlags, computePrimaryGenreLower} from '../book';
import type {AbstractEnrichmentProvider} from './abstractEnrichmentProvider';
import {applyNonDestructiveBonusCatalogPatch} from './bonusCatalogPatcher';

export interface PendingEnrichmentWriteOperation {
  bookId: string;
  type: 'update' | 'set_merge';
  ref: FirebaseFirestore.DocumentReference;
  data: Record<string, unknown>;
  targetEntity: 'StoredBookDoc' | 'StoredBookDetailsDoc';
  documentPath: string;
}

export interface PerBookBatchCommitUpdate {
  bookId: string;
  kind: EnrichmentKind;
  outcome: 'enriched' | 'not_applicable' | 'unresolved' | 'failed';
  winningProviders?: Record<string, string>;
  updatedFields?: string[];
  error?: string;
}

export interface EnrichmentWriteCollectorParams {
  libraryId: string;
  provider: AbstractEnrichmentProvider;
  allowAiFallback?: boolean;
  booksCollection: FirebaseFirestore.CollectionReference;
  detailsCollection: FirebaseFirestore.CollectionReference;
  nowIso: string;
}

export interface EnrichmentWriteCollector {
  pendingWrites: PendingEnrichmentWriteOperation[];
  pendingProgressUpdates: PerBookBatchCommitUpdate[];
  results: Array<Record<string, unknown>>;
  getProcessedCount: () => number;
  getPrunedCount: () => number;
  applyRawDocMutations: (
    rawDocsById: Map<string, Record<string, unknown>>,
  ) => void;
  commitResolvedBook: (params: {
    bookData: EnrichableBook;
    rawDoc: Record<string, unknown>;
    value: unknown;
    winningProvider?: string;
    bonusCatalog?: BonusCatalogFields;
    isNotApplicableValue?: boolean;
  }) => void;
  commitNotApplicableBook: (params: {
    bookData: EnrichableBook;
    rawDoc: Record<string, unknown>;
    bonusCatalog?: BonusCatalogFields;
  }) => void;
  commitUnresolvedBook: (params: {
    bookData: EnrichableBook;
    rawDoc: Record<string, unknown>;
    bonusCatalog?: BonusCatalogFields;
  }) => void;
  commitFailedBook: (params: {bookId: string; error: string}) => void;
}

export function isNonEmptyMetadataValue(value: unknown): boolean {
  return (
    value !== undefined &&
    value !== null &&
    !(typeof value === 'string' && value.trim() === '') &&
    !(Array.isArray(value) && value.length === 0)
  );
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildDotNotationEnrichmentUpdate(params: {
  bookUpdate: Record<string, unknown>;
  rawDoc: Record<string, unknown>;
  existingStatus: Record<string, unknown>;
  existingDetailsMeta: Record<string, unknown>;
}): {
  dotUpdate: Record<string, unknown>;
  nextRawDoc: Record<string, unknown>;
} {
  const {bookUpdate, rawDoc, existingStatus, existingDetailsMeta} = params;
  const incomingStatus = isPlainRecord(bookUpdate.enrichmentStatus)
    ? bookUpdate.enrichmentStatus
    : undefined;
  const incomingDetailsMeta = isPlainRecord(bookUpdate.bookDetailsMetadata)
    ? bookUpdate.bookDetailsMetadata
    : undefined;

  const mergedBookState: Record<string, unknown> = {
    ...rawDoc,
    ...bookUpdate,
  };
  const nextStatusMap: Record<string, unknown> = {
    ...existingStatus,
    ...(incomingStatus || {}),
  };
  const nextDetailsMetaMap: Record<string, unknown> = {
    ...existingDetailsMeta,
    ...(incomingDetailsMeta || {}),
  };
  mergedBookState.enrichmentStatus = nextStatusMap;
  mergedBookState.bookDetailsMetadata = nextDetailsMetaMap;

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(bookUpdate)) {
    if (key === 'enrichmentStatus' || key === 'bookDetailsMetadata') {
      continue;
    }
    out[key] = val;
  }

  // Emit only changed or explicitly set map keys using dot-notation so
  // concurrent enrichment dimensions never clobber sibling status keys.
  if (incomingStatus) {
    for (const [k, v] of Object.entries(incomingStatus)) {
      if (v !== undefined && existingStatus[k] !== v) {
        out[`enrichmentStatus.${k}`] = v;
      }
    }
  }

  if (incomingDetailsMeta) {
    for (const [k, v] of Object.entries(incomingDetailsMeta)) {
      if (v !== undefined && existingDetailsMeta[k] !== v) {
        out[`bookDetailsMetadata.${k}`] = v;
      }
    }
  }

  const nextGenreLower = computePrimaryGenreLower(mergedBookState.primaryGenre);
  if (nextGenreLower) {
    out.primaryGenreLower = nextGenreLower;
    mergedBookState.primaryGenreLower = nextGenreLower;
  }
  const nextMissingFlags = computeBookMissingFlags(
    mergedBookState,
    nextDetailsMetaMap,
  );
  out.missingFlags = nextMissingFlags;
  mergedBookState.missingFlags = nextMissingFlags;
  out.updatedAt = FieldValue.serverTimestamp();
  return {dotUpdate: out, nextRawDoc: mergedBookState};
}

function isFirestoreNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const code = (err as {code?: unknown}).code;
  if (code === 5 || code === 'not-found' || code === 'NOT_FOUND') {
    return true;
  }
  const msg =
    err instanceof Error
      ? err.message
      : typeof (err as {message?: unknown}).message === 'string'
        ? (err as {message: string}).message
        : '';
  return (
    msg.includes('NOT_FOUND') ||
    msg.includes('No document to update') ||
    msg.includes('not-found')
  );
}

export function createEnrichmentWriteCollector(
  params: EnrichmentWriteCollectorParams,
): EnrichmentWriteCollector {
  const {
    libraryId,
    provider,
    allowAiFallback,
    booksCollection,
    detailsCollection,
    nowIso,
  } = params;
  const statusKey = provider.kind;
  const providerLabel = provider.label;

  const pendingWrites: PendingEnrichmentWriteOperation[] = [];
  const pendingProgressUpdates: PerBookBatchCommitUpdate[] = [];
  const results: Array<Record<string, unknown>> = [];
  const mutatedRawDocs = new Map<string, Record<string, unknown>>();
  let processedCount = 0;
  let prunedCount = 0;

  function commitResolvedBook(bookParams: {
    bookData: EnrichableBook;
    rawDoc: Record<string, unknown>;
    value: unknown;
    winningProvider?: string;
    bonusCatalog?: BonusCatalogFields;
    isNotApplicableValue?: boolean;
  }): void {
    const {
      bookData,
      rawDoc,
      value,
      winningProvider,
      bonusCatalog,
      isNotApplicableValue,
    } = bookParams;
    const bookId = bookData.id;
    const bookRef = booksCollection.doc(bookId);
    const detailRef = detailsCollection.doc(bookId);
    const bookDocPath = `/libraries/${libraryId}/books/${bookId}`;
    const detailDocPath = `/libraries/${libraryId}/bookDetails/${bookId}`;

    const existingStatus = isPlainRecord(rawDoc.enrichmentStatus)
      ? {...rawDoc.enrichmentStatus}
      : {};
    const existingDetailsMeta = isPlainRecord(rawDoc.bookDetailsMetadata)
      ? {...rawDoc.bookDetailsMetadata}
      : {};

    const parsedOutput = provider.outputSchema.safeParse(value);
    if (!parsedOutput.success) {
      pendingProgressUpdates.push({
        bookId,
        kind: statusKey,
        outcome: 'failed',
        error: parsedOutput.error.message,
      });
      return;
    }

    const basePatch = provider.toPersistencePatch({
      book: bookData,
      value: parsedOutput.data,
      existingStatus,
      existingDetailsMeta,
      nowIso,
    });

    const {patch, bonusUpdatedFields} = applyNonDestructiveBonusCatalogPatch({
      rawDoc,
      book: bookData,
      primaryStatusKey: statusKey,
      patch: basePatch,
      bonusCatalog,
      existingStatus,
      existingDetailsMeta,
      nowIso,
    });

    const {dotUpdate, nextRawDoc} = buildDotNotationEnrichmentUpdate({
      bookUpdate: patch.bookUpdate,
      rawDoc,
      existingStatus,
      existingDetailsMeta,
    });
    mutatedRawDocs.set(bookId, nextRawDoc);

    pendingWrites.push({
      bookId,
      type: 'update',
      ref: bookRef,
      targetEntity: 'StoredBookDoc',
      documentPath: bookDocPath,
      data: dotUpdate,
    });

    if (patch.detailsUpdate) {
      pendingWrites.push({
        bookId,
        type: 'set_merge',
        ref: detailRef,
        targetEntity: 'StoredBookDetailsDoc',
        documentPath: detailDocPath,
        data: {
          ...patch.detailsUpdate,
          updatedAt: FieldValue.serverTimestamp(),
        },
      });
    }

    if (isNotApplicableValue) {
      prunedCount++;
      results.push(patch.resultPreview);
      pendingProgressUpdates.push({
        bookId,
        kind: statusKey,
        outcome: 'not_applicable',
        ...(bonusUpdatedFields.length > 0
          ? {updatedFields: bonusUpdatedFields}
          : {}),
      });
      return;
    }

    processedCount++;
    results.push(patch.resultPreview);
    pendingProgressUpdates.push({
      bookId,
      kind: statusKey,
      outcome: 'enriched',
      winningProviders: {[statusKey]: winningProvider || providerLabel},
      updatedFields: [statusKey, ...bonusUpdatedFields],
    });
  }

  function commitNotApplicableBook(bookParams: {
    bookData: EnrichableBook;
    rawDoc: Record<string, unknown>;
    bonusCatalog?: BonusCatalogFields;
  }): void {
    const {bookData, rawDoc, bonusCatalog} = bookParams;
    const bookId = bookData.id;
    const bookRef = booksCollection.doc(bookId);
    const detailRef = detailsCollection.doc(bookId);
    const bookDocPath = `/libraries/${libraryId}/books/${bookId}`;
    const detailDocPath = `/libraries/${libraryId}/bookDetails/${bookId}`;

    const existingStatus = isPlainRecord(rawDoc.enrichmentStatus)
      ? {...rawDoc.enrichmentStatus}
      : {};
    const existingDetailsMeta = isPlainRecord(rawDoc.bookDetailsMetadata)
      ? {...rawDoc.bookDetailsMetadata}
      : {};

    const basePrunedPatch: MetadataPersistencePatch = {
      bookUpdate: {
        enrichmentStatus: {
          ...existingStatus,
          [statusKey]: 'unsupported',
        },
      },
      resultPreview: {
        id: bookId,
        enrichmentStatus: {
          ...existingStatus,
          [statusKey]: 'unsupported',
        },
      },
    };

    const {patch, bonusUpdatedFields} = applyNonDestructiveBonusCatalogPatch({
      rawDoc,
      book: bookData,
      primaryStatusKey: statusKey,
      patch: basePrunedPatch,
      bonusCatalog,
      existingStatus,
      existingDetailsMeta,
      nowIso,
    });

    const {dotUpdate, nextRawDoc} = buildDotNotationEnrichmentUpdate({
      bookUpdate: patch.bookUpdate,
      rawDoc,
      existingStatus,
      existingDetailsMeta,
    });
    mutatedRawDocs.set(bookId, nextRawDoc);

    pendingWrites.push({
      bookId,
      type: 'update',
      ref: bookRef,
      targetEntity: 'StoredBookDoc',
      documentPath: bookDocPath,
      data: dotUpdate,
    });

    if (patch.detailsUpdate) {
      pendingWrites.push({
        bookId,
        type: 'set_merge',
        ref: detailRef,
        targetEntity: 'StoredBookDetailsDoc',
        documentPath: detailDocPath,
        data: {
          ...patch.detailsUpdate,
          updatedAt: FieldValue.serverTimestamp(),
        },
      });
    }

    if (bonusUpdatedFields.length > 0) {
      results.push(patch.resultPreview);
    }
    prunedCount++;
    pendingProgressUpdates.push({
      bookId,
      kind: statusKey,
      outcome: 'not_applicable',
      ...(bonusUpdatedFields.length > 0
        ? {updatedFields: bonusUpdatedFields}
        : {}),
    });
  }

  function commitUnresolvedBook(bookParams: {
    bookData: EnrichableBook;
    rawDoc: Record<string, unknown>;
    bonusCatalog?: BonusCatalogFields;
  }): void {
    const {bookData, rawDoc, bonusCatalog} = bookParams;
    const bookId = bookData.id;
    const bookRef = booksCollection.doc(bookId);
    const detailRef = detailsCollection.doc(bookId);
    const bookDocPath = `/libraries/${libraryId}/books/${bookId}`;
    const detailDocPath = `/libraries/${libraryId}/bookDetails/${bookId}`;

    const existingStatus = isPlainRecord(rawDoc.enrichmentStatus)
      ? {...rawDoc.enrichmentStatus}
      : {};
    const existingDetailsMeta = isPlainRecord(rawDoc.bookDetailsMetadata)
      ? {...rawDoc.bookDetailsMetadata}
      : {};

    const skippedAiFallback =
      provider.supportsHybridAiFallback && allowAiFallback === false;

    const baseBookUpdate: Record<string, unknown> = skippedAiFallback
      ? {}
      : {
          enrichmentStatus: {
            ...existingStatus,
            [statusKey]: 'unsupported',
          },
        };

    const {patch, bonusUpdatedFields} = applyNonDestructiveBonusCatalogPatch({
      rawDoc,
      book: bookData,
      primaryStatusKey: statusKey,
      patch: {
        bookUpdate: baseBookUpdate,
        resultPreview: {id: bookId},
      },
      bonusCatalog,
      existingStatus,
      existingDetailsMeta,
      nowIso,
    });

    if (Object.keys(patch.bookUpdate).length > 0) {
      const {dotUpdate, nextRawDoc} = buildDotNotationEnrichmentUpdate({
        bookUpdate: patch.bookUpdate,
        rawDoc,
        existingStatus,
        existingDetailsMeta,
      });
      mutatedRawDocs.set(bookId, nextRawDoc);
      pendingWrites.push({
        bookId,
        type: 'update',
        ref: bookRef,
        targetEntity: 'StoredBookDoc',
        documentPath: bookDocPath,
        data: dotUpdate,
      });
    }

    if (patch.detailsUpdate) {
      pendingWrites.push({
        bookId,
        type: 'set_merge',
        ref: detailRef,
        targetEntity: 'StoredBookDetailsDoc',
        documentPath: detailDocPath,
        data: {
          ...patch.detailsUpdate,
          updatedAt: FieldValue.serverTimestamp(),
        },
      });
    }

    if (bonusUpdatedFields.length > 0) {
      results.push(patch.resultPreview);
    }
    pendingProgressUpdates.push({
      bookId,
      kind: statusKey,
      outcome: 'unresolved',
      ...(bonusUpdatedFields.length > 0
        ? {updatedFields: bonusUpdatedFields}
        : {}),
    });
  }

  function commitFailedBook(bookParams: {bookId: string; error: string}): void {
    pendingProgressUpdates.push({
      bookId: bookParams.bookId,
      kind: statusKey,
      outcome: 'failed',
      error: bookParams.error,
    });
  }

  function applyRawDocMutations(
    rawDocsById: Map<string, Record<string, unknown>>,
  ): void {
    for (const [bookId, nextRaw] of mutatedRawDocs.entries()) {
      rawDocsById.set(bookId, nextRaw);
    }
  }

  return {
    pendingWrites,
    pendingProgressUpdates,
    results,
    getProcessedCount: () => processedCount,
    getPrunedCount: () => prunedCount,
    applyRawDocMutations,
    commitResolvedBook,
    commitNotApplicableBook,
    commitUnresolvedBook,
    commitFailedBook,
  };
}

export async function commitPendingEnrichmentWrites(
  db: FirebaseFirestore.Firestore,
  pendingWrites: readonly PendingEnrichmentWriteOperation[],
): Promise<void> {
  if (pendingWrites.length === 0) {
    return;
  }
  // Group writes by bookId before chunking so a book's core and detail ops never
  // split across separate WriteBatches (preserving atomic NOT_FOUND fallback safety).
  const groupedByBook = new Map<string, PendingEnrichmentWriteOperation[]>();
  for (const op of pendingWrites) {
    const existing = groupedByBook.get(op.bookId);
    if (existing) {
      existing.push(op);
    } else {
      groupedByBook.set(op.bookId, [op]);
    }
  }

  const maxBatchOps = 400;
  const chunks: PendingEnrichmentWriteOperation[][] = [];
  let currentChunk: PendingEnrichmentWriteOperation[] = [];
  for (const bookOps of groupedByBook.values()) {
    if (
      currentChunk.length > 0 &&
      currentChunk.length + bookOps.length > maxBatchOps
    ) {
      chunks.push(currentChunk);
      currentChunk = [];
    }
    currentChunk.push(...bookOps);
  }
  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  for (const chunk of chunks) {
    const writeBatch = db.batch();
    for (const op of chunk) {
      validateFirestoreWritePayload(
        op.targetEntity === 'StoredBookDoc'
          ? storedBookDocSchema.partial()
          : storedBookDetailsDocSchema.partial(),
        op.data,
        {
          entity: op.targetEntity,
          documentPath: op.documentPath,
          operation: op.type === 'update' ? 'update' : 'upsert',
        },
      );
      if (op.type === 'update') {
        writeBatch.update(op.ref, op.data);
      } else {
        writeBatch.set(op.ref, op.data, {merge: true});
      }
    }
    try {
      await writeBatch.commit();
    } catch (batchErr: unknown) {
      if (!isFirestoreNotFoundError(batchErr)) {
        throw batchErr;
      }
      // Atomic batch failed because one or more books were deleted mid-enrichment.
      // Fall back to per-book writes and skip detailRef whenever bookRef is NOT_FOUND.
      const opsByBookId = new Map<string, PendingEnrichmentWriteOperation[]>();
      for (const op of chunk) {
        const list = opsByBookId.get(op.bookId) ?? [];
        list.push(op);
        opsByBookId.set(op.bookId, list);
      }

      const settled = await Promise.allSettled(
        Array.from(opsByBookId.values()).map(async bookOps => {
          const coreOps = bookOps.filter(
            op => op.targetEntity === 'StoredBookDoc',
          );
          const detailOps = bookOps.filter(
            op => op.targetEntity === 'StoredBookDetailsDoc',
          );

          for (const coreOp of coreOps) {
            try {
              if (coreOp.type === 'update') {
                await coreOp.ref.update(coreOp.data);
              } else {
                await coreOp.ref.set(coreOp.data, {merge: true});
              }
            } catch (coreErr: unknown) {
              if (isFirestoreNotFoundError(coreErr)) {
                return;
              }
              throw coreErr;
            }
          }

          for (const detailOp of detailOps) {
            if (detailOp.type === 'update') {
              await detailOp.ref.update(detailOp.data);
            } else {
              await detailOp.ref.set(detailOp.data, {merge: true});
            }
          }
        }),
      );

      for (const outcome of settled) {
        if (outcome.status === 'rejected') {
          throw outcome.reason;
        }
      }
    }
  }
}
