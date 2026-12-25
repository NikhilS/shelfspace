import {FieldPath, FieldValue} from 'firebase-admin/firestore';
import {getAdminDb} from '../firebaseAdmin';
import {validateFirestoreWritePayload} from '../../../schemas/common';
import {
  storedBookDetailsDocSchema,
  storedBookDocSchema,
} from '../../../schemas/book';
import {
  storedEnrichmentJobDocSchema,
  storedLibraryDocSchema,
  storedUserProfileDocSchema,
} from '../../../schemas/libraryApi';
import {storedUserReadingStateDocSchema} from '../../../schemas/readingState';
import {
  normalizeLegacyBookDetailsReadCandidate,
  normalizeLegacyBookReadCandidate,
} from './legacyBookReadHealer';
import {
  collectDeprecatedLibraryFieldDeletes,
  stripDeprecatedReadingStateSnapshotFields,
  stripDeprecatedUserProfileFields,
} from './legacyEntityQuarantine';

const AUDIT_PAGE_SIZE = 500;
const AUDIT_BATCH_LIMIT = 400;

export interface CollectionLegacyAuditSummary {
  scanned: number;
  legacyFound: number;
  healed: number;
}

export interface LegacySchemaAuditReport {
  dryRun: boolean;
  allClean: boolean;
  checkedAtIso: string;
  collections: {
    libraries: CollectionLegacyAuditSummary;
    books: CollectionLegacyAuditSummary;
    bookDetails: CollectionLegacyAuditSummary;
    jobs: CollectionLegacyAuditSummary;
    users: CollectionLegacyAuditSummary;
    readingStates: CollectionLegacyAuditSummary;
  };
}

function createEmptySummary(): CollectionLegacyAuditSummary {
  return {scanned: 0, legacyFound: 0, healed: 0};
}

class ChunkedAuditBatchWriter {
  private readonly db: FirebaseFirestore.Firestore;
  private batch: FirebaseFirestore.WriteBatch;
  private pendingOps = 0;

  constructor(db: FirebaseFirestore.Firestore) {
    this.db = db;
    this.batch = db.batch();
  }

  async update(
    ref: FirebaseFirestore.DocumentReference,
    payload: Record<string, unknown>,
  ): Promise<void> {
    this.batch.update(ref, payload);
    this.pendingOps++;
    if (this.pendingOps >= AUDIT_BATCH_LIMIT) {
      await this.flush();
    }
  }

  async setMerge(
    ref: FirebaseFirestore.DocumentReference,
    payload: Record<string, unknown>,
  ): Promise<void> {
    this.batch.set(ref, payload, {merge: true});
    this.pendingOps++;
    if (this.pendingOps >= AUDIT_BATCH_LIMIT) {
      await this.flush();
    }
  }

  async flush(): Promise<void> {
    if (this.pendingOps === 0) {
      return;
    }
    const activeBatch = this.batch;
    this.batch = this.db.batch();
    this.pendingOps = 0;
    await activeBatch.commit();
  }
}

async function iterateCollectionPaginated(
  collectionRef: FirebaseFirestore.CollectionReference,
  pageSize: number,
  visitor: (doc: FirebaseFirestore.QueryDocumentSnapshot) => Promise<void>,
): Promise<void> {
  let cursor: FirebaseFirestore.QueryDocumentSnapshot | null = null;

  for (;;) {
    let query: FirebaseFirestore.Query = collectionRef
      .orderBy(FieldPath.documentId())
      .limit(pageSize);
    if (cursor) {
      query = query.startAfter(cursor);
    }
    const snap = await query.get();
    if (snap.empty || snap.docs.length === 0) {
      break;
    }
    for (const doc of snap.docs) {
      await visitor(doc);
    }
    if (snap.docs.length < pageSize) {
      break;
    }
    cursor = snap.docs[snap.docs.length - 1];
  }
}

function collectLegacyJobPatch(
  rawJob: Record<string, unknown>,
): Record<string, unknown> | null {
  if (!Object.prototype.hasOwnProperty.call(rawJob, 'leaseOwnerInstanceId')) {
    return null;
  }
  const patch: Record<string, unknown> = {
    leaseOwnerInstanceId: FieldValue.delete(),
  };
  if (
    typeof rawJob.leaseOwnerInstanceId === 'string' &&
    rawJob.leaseOwnerInstanceId.trim().length > 0 &&
    !rawJob.leaseOwnerId
  ) {
    patch.leaseOwnerId = rawJob.leaseOwnerInstanceId.trim();
  }
  return patch;
}

/**
 * Runs an authenticated Admin-only cursor-paginated audit across ALL persisted collections
 * (`users`, `readingStates`, `libraries`, `books`, `bookDetails`, and `jobs`).
 * Never truncates at fixed `.limit(500)`/`.limit(3000)` caps, and batches heals in 400-op commits.
 */
export async function auditAndSweepLegacySchema(options: {
  dryRun: boolean;
  pageSize?: number;
}): Promise<LegacySchemaAuditReport> {
  const db = getAdminDb();
  const dryRun = options.dryRun;
  const pageSize = Math.max(
    1,
    Math.min(1000, options.pageSize ?? AUDIT_PAGE_SIZE),
  );
  const writer = new ChunkedAuditBatchWriter(db);

  const librariesSummary = createEmptySummary();
  const booksSummary = createEmptySummary();
  const bookDetailsSummary = createEmptySummary();
  const jobsSummary = createEmptySummary();
  const usersSummary = createEmptySummary();
  const readingStatesSummary = createEmptySummary();

  // 1. Audit users & per-user readingStates (cursor-paginated)
  await iterateCollectionPaginated(
    db.collection('users'),
    pageSize,
    async userDoc => {
      usersSummary.scanned++;
      const rawUser = (userDoc.data() || {}) as Record<string, unknown>;
      const candidateUser = {...rawUser, uid: userDoc.id};
      const userDeletePatch = stripDeprecatedUserProfileFields(
        candidateUser,
        rawUser,
      );
      if (Object.keys(userDeletePatch).length > 0) {
        usersSummary.legacyFound++;
        if (!dryRun) {
          validateFirestoreWritePayload(
            storedUserProfileDocSchema.partial(),
            userDeletePatch,
            {
              entity: 'StoredUserProfileDoc',
              documentPath: `/users/${userDoc.id}`,
              operation: 'update',
            },
          );
          await writer.update(userDoc.ref, userDeletePatch);
          usersSummary.healed++;
        }
      }

      await iterateCollectionPaginated(
        userDoc.ref.collection('readingStates'),
        pageSize,
        async stateDoc => {
          readingStatesSummary.scanned++;
          const rawState = (stateDoc.data() || {}) as Record<string, unknown>;
          let stateNeedsHeal = rawState.status === 'completed';
          const healPatch: Record<string, unknown> = {};
          if (rawState.status === 'completed') {
            healPatch.status = 'finished';
          }
          if (
            rawState.bookSnapshot &&
            typeof rawState.bookSnapshot === 'object' &&
            !Array.isArray(rawState.bookSnapshot)
          ) {
            const stripped = stripDeprecatedReadingStateSnapshotFields(
              rawState.bookSnapshot as Record<string, unknown>,
            );
            if (stripped.mutated) {
              stateNeedsHeal = true;
              healPatch.bookSnapshot = stripped.cleaned;
            }
          }
          if (stateNeedsHeal) {
            readingStatesSummary.legacyFound++;
            if (!dryRun && Object.keys(healPatch).length > 0) {
              validateFirestoreWritePayload(
                storedUserReadingStateDocSchema.partial(),
                healPatch,
                {
                  entity: 'StoredUserReadingStateDoc',
                  documentPath: `/users/${userDoc.id}/readingStates/${stateDoc.id}`,
                  operation: 'update',
                },
              );
              await writer.update(stateDoc.ref, healPatch);
              readingStatesSummary.healed++;
            }
          }
        },
      );
    },
  );

  // 2. Audit libraries, books, bookDetails, and enrichment jobs (cursor-paginated)
  await iterateCollectionPaginated(
    db.collection('libraries'),
    pageSize,
    async libDoc => {
      librariesSummary.scanned++;
      const rawLib = (libDoc.data() || {}) as Record<string, unknown>;
      const libDeletePatch = collectDeprecatedLibraryFieldDeletes(rawLib);
      if (Object.keys(libDeletePatch).length > 0) {
        librariesSummary.legacyFound++;
        if (!dryRun) {
          validateFirestoreWritePayload(
            storedLibraryDocSchema.partial(),
            libDeletePatch,
            {
              entity: 'StoredLibraryDoc',
              documentPath: `/libraries/${libDoc.id}`,
              operation: 'update',
            },
          );
          await writer.update(libDoc.ref, libDeletePatch);
          librariesSummary.healed++;
        }
      }

      await iterateCollectionPaginated(
        libDoc.ref.collection('books'),
        pageSize,
        async bookDoc => {
          booksSummary.scanned++;
          const rawBook = (bookDoc.data() || {}) as Record<string, unknown>;
          const candidateBook = {...rawBook, id: bookDoc.id};
          const bookPlan = normalizeLegacyBookReadCandidate(
            candidateBook,
            rawBook,
          );
          if (bookPlan) {
            booksSummary.legacyFound++;
            if (!dryRun) {
              if (Object.keys(bookPlan.bookPatch).length > 0) {
                validateFirestoreWritePayload(
                  storedBookDocSchema.partial(),
                  bookPlan.bookPatch,
                  {
                    entity: 'StoredBookDoc',
                    documentPath: `/libraries/${libDoc.id}/books/${bookDoc.id}`,
                    operation: 'update',
                  },
                );
                await writer.update(bookDoc.ref, bookPlan.bookPatch);
              }
              if (
                bookPlan.rescuedHeavy &&
                Object.keys(bookPlan.rescuedHeavy).length > 0
              ) {
                validateFirestoreWritePayload(
                  storedBookDetailsDocSchema.partial(),
                  bookPlan.rescuedHeavy,
                  {
                    entity: 'StoredBookDetailsDoc',
                    documentPath: `/libraries/${libDoc.id}/bookDetails/${bookDoc.id}`,
                    operation: 'upsert',
                  },
                );
                await writer.setMerge(
                  libDoc.ref.collection('bookDetails').doc(bookDoc.id),
                  bookPlan.rescuedHeavy,
                );
              }
              booksSummary.healed++;
            }
          }
        },
      );

      await iterateCollectionPaginated(
        libDoc.ref.collection('bookDetails'),
        pageSize,
        async detailDoc => {
          bookDetailsSummary.scanned++;
          const rawDetail = (detailDoc.data() || {}) as Record<string, unknown>;
          const candidateDetail = {...rawDetail};
          const detailPatch = normalizeLegacyBookDetailsReadCandidate(
            candidateDetail,
            rawDetail,
          );
          if (detailPatch) {
            bookDetailsSummary.legacyFound++;
            if (!dryRun) {
              validateFirestoreWritePayload(
                storedBookDetailsDocSchema.partial(),
                detailPatch,
                {
                  entity: 'StoredBookDetailsDoc',
                  documentPath: `/libraries/${libDoc.id}/bookDetails/${detailDoc.id}`,
                  operation: 'update',
                },
              );
              await writer.update(detailDoc.ref, detailPatch);
              bookDetailsSummary.healed++;
            }
          }
        },
      );

      await iterateCollectionPaginated(
        libDoc.ref.collection('jobs'),
        pageSize,
        async jobDoc => {
          jobsSummary.scanned++;
          const rawJob = (jobDoc.data() || {}) as Record<string, unknown>;
          const jobPatch = collectLegacyJobPatch(rawJob);
          if (jobPatch) {
            jobsSummary.legacyFound++;
            if (!dryRun) {
              validateFirestoreWritePayload(
                storedEnrichmentJobDocSchema.partial(),
                jobPatch,
                {
                  entity: 'StoredEnrichmentJobDoc',
                  documentPath: `/libraries/${libDoc.id}/jobs/${jobDoc.id}`,
                  operation: 'update',
                },
              );
              await writer.update(jobDoc.ref, jobPatch);
              jobsSummary.healed++;
            }
          }
        },
      );
    },
  );

  if (!dryRun) {
    await writer.flush();
  }

  const totalRemaining = dryRun
    ? librariesSummary.legacyFound +
      booksSummary.legacyFound +
      bookDetailsSummary.legacyFound +
      jobsSummary.legacyFound +
      usersSummary.legacyFound +
      readingStatesSummary.legacyFound
    : librariesSummary.legacyFound -
      librariesSummary.healed +
      (booksSummary.legacyFound - booksSummary.healed) +
      (bookDetailsSummary.legacyFound - bookDetailsSummary.healed) +
      (jobsSummary.legacyFound - jobsSummary.healed) +
      (usersSummary.legacyFound - usersSummary.healed) +
      (readingStatesSummary.legacyFound - readingStatesSummary.healed);

  return {
    dryRun,
    allClean: totalRemaining === 0,
    checkedAtIso: new Date().toISOString(),
    collections: {
      libraries: librariesSummary,
      books: booksSummary,
      bookDetails: bookDetailsSummary,
      jobs: jobsSummary,
      users: usersSummary,
      readingStates: readingStatesSummary,
    },
  };
}
