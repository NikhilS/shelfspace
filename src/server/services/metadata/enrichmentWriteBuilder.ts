import {FieldValue} from 'firebase-admin/firestore';
import {
  storedBookDetailsDocSchema,
  storedBookDocSchema,
} from '../../../schemas/book';
import {validateFirestoreWritePayload} from '../../../schemas/common';
import type {
  BonusCatalogFields,
  CanonicalEnrichmentType,
  CoreBookData,
  MetadataPersistencePatch,
} from '../../../types/metadata';
import {
  computeBookMissingFlags,
  computePrimaryGenreLower,
} from '../book/bookPartitioner';
import type {PerBookProgressUpdate} from '../enrichmentService';
import {applyNonDestructiveBonusCatalogPatch} from './bonusCatalogPatcher';
import type {MetadataPluginSpec} from './pluginSpecs';

export interface PendingEnrichmentWriteOperation {
  bookId: string;
  type: 'update' | 'set_merge';
  ref: FirebaseFirestore.DocumentReference;
  data: Record<string, unknown>;
  targetEntity: 'StoredBookDoc' | 'StoredBookDetailsDoc';
  documentPath: string;
}

export interface EnrichmentWriteCollectorParams {
  libraryId: string;
  statusKey: CanonicalEnrichmentType;
  providerLabel: string;
  allowAiFallback?: boolean;
  pluginSpec: MetadataPluginSpec;
  booksCollection: FirebaseFirestore.CollectionReference;
  detailsCollection: FirebaseFirestore.CollectionReference;
  nowIso: string;
}

export interface EnrichmentWriteCollector {
  pendingWrites: PendingEnrichmentWriteOperation[];
  pendingProgressUpdates: PerBookProgressUpdate[];
  results: Array<Record<string, unknown>>;
  getProcessedCount: () => number;
  getPrunedCount: () => number;
  commitResolvedBook: (params: {
    bookData: CoreBookData;
    rawDoc: Record<string, unknown>;
    value: unknown;
    winningProvider?: string;
    bonusCatalog?: BonusCatalogFields;
  }) => void;
  commitPrunedBook: (params: {
    bookData: CoreBookData;
    rawDoc: Record<string, unknown>;
    bonusCatalog?: BonusCatalogFields;
  }) => void;
  commitUnresolvedBook: (params: {
    bookData: CoreBookData;
    rawDoc: Record<string, unknown>;
    bonusCatalog?: BonusCatalogFields;
  }) => void;
}

export function isNonEmptyMetadataValue(value: unknown): boolean {
  return (
    value !== undefined &&
    value !== null &&
    !(typeof value === 'string' && value.trim() === '') &&
    !(Array.isArray(value) && value.length === 0)
  );
}

function buildDotNotationEnrichmentUpdate(params: {
  bookUpdate: Record<string, unknown>;
  rawDoc: Record<string, unknown>;
  existingStatus: Record<string, unknown>;
  existingDetailsMeta: Record<string, unknown>;
}): Record<string, unknown> {
  const {bookUpdate, rawDoc, existingStatus, existingDetailsMeta} = params;
  const mergedBookState: Record<string, unknown> = {
    ...rawDoc,
    ...bookUpdate,
  };
  const nextStatusMap: Record<string, unknown> = {
    ...existingStatus,
    ...((bookUpdate.enrichmentStatus as Record<string, unknown> | undefined) ||
      {}),
  };
  const nextDetailsMetaMap: Record<string, unknown> = {
    ...existingDetailsMeta,
    ...((bookUpdate.bookDetailsMetadata as
      Record<string, unknown> | undefined) || {}),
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
  // concurrent enrichment jobs never clobber sibling dimensions.
  const incomingStatus = bookUpdate.enrichmentStatus as
    Record<string, unknown> | undefined;
  if (incomingStatus && typeof incomingStatus === 'object') {
    for (const [k, v] of Object.entries(incomingStatus)) {
      if (v !== undefined && existingStatus[k] !== v) {
        out[`enrichmentStatus.${k}`] = v;
      }
    }
  }

  const incomingDetailsMeta = bookUpdate.bookDetailsMetadata as
    Record<string, unknown> | undefined;
  if (incomingDetailsMeta && typeof incomingDetailsMeta === 'object') {
    for (const [k, v] of Object.entries(incomingDetailsMeta)) {
      if (v !== undefined && existingDetailsMeta[k] !== v) {
        out[`bookDetailsMetadata.${k}`] = v;
      }
    }
  }

  const nextGenreLower = computePrimaryGenreLower(mergedBookState.primaryGenre);
  if (nextGenreLower) {
    out.primaryGenreLower = nextGenreLower;
  }
  out.missingFlags = computeBookMissingFlags(
    mergedBookState,
    nextDetailsMetaMap,
  );
  out.updatedAt = FieldValue.serverTimestamp();
  return out;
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
    statusKey,
    providerLabel,
    allowAiFallback,
    pluginSpec,
    booksCollection,
    detailsCollection,
    nowIso,
  } = params;

  const pendingWrites: PendingEnrichmentWriteOperation[] = [];
  const pendingProgressUpdates: PerBookProgressUpdate[] = [];
  const results: Array<Record<string, unknown>> = [];
  let processedCount = 0;
  let prunedCount = 0;

  function commitResolvedBook(bookParams: {
    bookData: CoreBookData;
    rawDoc: Record<string, unknown>;
    value: unknown;
    winningProvider?: string;
    bonusCatalog?: BonusCatalogFields;
  }): void {
    const {bookData, rawDoc, value, winningProvider, bonusCatalog} = bookParams;
    const bookId = bookData.id;
    const bookRef = booksCollection.doc(bookId);
    const detailRef = detailsCollection.doc(bookId);
    const bookDocPath = `/libraries/${libraryId}/books/${bookId}`;
    const detailDocPath = `/libraries/${libraryId}/bookDetails/${bookId}`;

    const existingStatus =
      rawDoc.enrichmentStatus && typeof rawDoc.enrichmentStatus === 'object'
        ? {...(rawDoc.enrichmentStatus as Record<string, unknown>)}
        : {};
    const existingDetailsMeta =
      rawDoc.bookDetailsMetadata &&
      typeof rawDoc.bookDetailsMetadata === 'object'
        ? {...(rawDoc.bookDetailsMetadata as Record<string, unknown>)}
        : {};

    let validatedValue: unknown = value;
    if (pluginSpec.outputSchema) {
      const parsedOutput = pluginSpec.outputSchema.safeParse(value);
      if (!parsedOutput.success) {
        pendingProgressUpdates.push({
          bookId,
          stage: 'failed',
          error: parsedOutput.error.message,
        });
        return;
      }
      validatedValue = parsedOutput.data;
    }

    const basePatch = pluginSpec.toPersistencePatch({
      book: bookData,
      value: validatedValue,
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

    const enrichedBookUpdate = buildDotNotationEnrichmentUpdate({
      bookUpdate: patch.bookUpdate,
      rawDoc,
      existingStatus,
      existingDetailsMeta,
    });

    pendingWrites.push({
      bookId,
      type: 'update',
      ref: bookRef,
      targetEntity: 'StoredBookDoc',
      documentPath: bookDocPath,
      data: enrichedBookUpdate,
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

    processedCount++;
    results.push(patch.resultPreview);

    pendingProgressUpdates.push({
      bookId,
      stage: 'completed',
      winningProviders: {[statusKey]: winningProvider || providerLabel},
      updatedFields: [statusKey, ...bonusUpdatedFields],
    });
  }

  function commitPrunedBook(bookParams: {
    bookData: CoreBookData;
    rawDoc: Record<string, unknown>;
    bonusCatalog?: BonusCatalogFields;
  }): void {
    const {bookData, rawDoc, bonusCatalog} = bookParams;
    const bookId = bookData.id;
    const bookRef = booksCollection.doc(bookId);
    const detailRef = detailsCollection.doc(bookId);
    const bookDocPath = `/libraries/${libraryId}/books/${bookId}`;
    const detailDocPath = `/libraries/${libraryId}/bookDetails/${bookId}`;

    const existingStatus =
      rawDoc.enrichmentStatus && typeof rawDoc.enrichmentStatus === 'object'
        ? {...(rawDoc.enrichmentStatus as Record<string, unknown>)}
        : {};
    const existingDetailsMeta =
      rawDoc.bookDetailsMetadata &&
      typeof rawDoc.bookDetailsMetadata === 'object'
        ? {...(rawDoc.bookDetailsMetadata as Record<string, unknown>)}
        : {};

    const basePrunedPatch: MetadataPersistencePatch = {
      bookUpdate: {
        enrichmentStatus: {
          ...existingStatus,
          [statusKey]: 'unsupported',
        },
      },
      resultPreview: {id: bookId},
    };

    const {patch} = applyNonDestructiveBonusCatalogPatch({
      rawDoc,
      book: bookData,
      primaryStatusKey: statusKey,
      patch: basePrunedPatch,
      bonusCatalog,
      existingStatus,
      existingDetailsMeta,
      nowIso,
    });

    const prunedBookUpdate = buildDotNotationEnrichmentUpdate({
      bookUpdate: patch.bookUpdate,
      rawDoc,
      existingStatus,
      existingDetailsMeta,
    });

    pendingWrites.push({
      bookId,
      type: 'update',
      ref: bookRef,
      targetEntity: 'StoredBookDoc',
      documentPath: bookDocPath,
      data: prunedBookUpdate,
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

    prunedCount++;
    pendingProgressUpdates.push({
      bookId,
      stage: 'skipped',
    });
  }

  function commitUnresolvedBook(bookParams: {
    bookData: CoreBookData;
    rawDoc: Record<string, unknown>;
    bonusCatalog?: BonusCatalogFields;
  }): void {
    const {bookData, rawDoc, bonusCatalog} = bookParams;
    const bookId = bookData.id;
    const bookRef = booksCollection.doc(bookId);
    const detailRef = detailsCollection.doc(bookId);
    const bookDocPath = `/libraries/${libraryId}/books/${bookId}`;
    const detailDocPath = `/libraries/${libraryId}/bookDetails/${bookId}`;

    const existingStatus =
      rawDoc.enrichmentStatus && typeof rawDoc.enrichmentStatus === 'object'
        ? {...(rawDoc.enrichmentStatus as Record<string, unknown>)}
        : {};
    const existingDetailsMeta =
      rawDoc.bookDetailsMetadata &&
      typeof rawDoc.bookDetailsMetadata === 'object'
        ? {...(rawDoc.bookDetailsMetadata as Record<string, unknown>)}
        : {};

    const skippedAiFallback =
      pluginSpec.supportsHybridAiFallback && allowAiFallback === false;

    const baseBookUpdate: Record<string, unknown> = skippedAiFallback
      ? {}
      : {
          enrichmentStatus: {
            ...existingStatus,
            [statusKey]: 'unsupported',
          },
        };

    const {patch} = applyNonDestructiveBonusCatalogPatch({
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
      const unresolvedBookUpdate = buildDotNotationEnrichmentUpdate({
        bookUpdate: patch.bookUpdate,
        rawDoc,
        existingStatus,
        existingDetailsMeta,
      });
      pendingWrites.push({
        bookId,
        type: 'update',
        ref: bookRef,
        targetEntity: 'StoredBookDoc',
        documentPath: bookDocPath,
        data: unresolvedBookUpdate,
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

    pendingProgressUpdates.push({
      bookId,
      stage: 'skipped',
    });
  }

  return {
    pendingWrites,
    pendingProgressUpdates,
    results,
    getProcessedCount: () => processedCount,
    getPrunedCount: () => prunedCount,
    commitResolvedBook,
    commitPrunedBook,
    commitUnresolvedBook,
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
