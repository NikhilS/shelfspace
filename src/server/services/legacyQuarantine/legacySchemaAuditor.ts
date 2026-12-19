import {getAdminDb} from '../firebaseAdmin';
import {validateFirestoreWritePayload} from '../../../schemas/common';
import {
  storedBookDetailsDocSchema,
  storedBookDocSchema,
} from '../../../schemas/book';
import {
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
    users: CollectionLegacyAuditSummary;
    readingStates: CollectionLegacyAuditSummary;
  };
}

function createEmptySummary(): CollectionLegacyAuditSummary {
  return {scanned: 0, legacyFound: 0, healed: 0};
}

/**
 * Runs an authenticated Admin-only audit across all persisted collections that have
 * quarantined legacy normalizers (`libraries`, `books`, `bookDetails`, `users`, `readingStates`).
 * When `dryRun: false`, rewrites residual legacy documents into strict canonical schema shape.
 */
export async function auditAndSweepLegacySchema(options: {
  dryRun: boolean;
}): Promise<LegacySchemaAuditReport> {
  const db = getAdminDb();
  const dryRun = options.dryRun;

  const librariesSummary = createEmptySummary();
  const booksSummary = createEmptySummary();
  const bookDetailsSummary = createEmptySummary();
  const usersSummary = createEmptySummary();
  const readingStatesSummary = createEmptySummary();

  // 1. Audit users & per-user readingStates
  const usersSnap = await db.collection('users').limit(500).get();
  for (const userDoc of usersSnap.docs) {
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
        await userDoc.ref.update(userDeletePatch);
        usersSummary.healed++;
      }
    }

    const statesSnap = await userDoc.ref
      .collection('readingStates')
      .limit(2000)
      .get();
    for (const stateDoc of statesSnap.docs) {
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
          await stateDoc.ref.update(healPatch);
          readingStatesSummary.healed++;
        }
      }
    }
  }

  // 2. Audit libraries, books, and bookDetails
  const librariesSnap = await db.collection('libraries').limit(500).get();
  for (const libDoc of librariesSnap.docs) {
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
        await libDoc.ref.update(libDeletePatch);
        librariesSummary.healed++;
      }
    }

    const booksSnap = await libDoc.ref.collection('books').limit(3000).get();
    for (const bookDoc of booksSnap.docs) {
      booksSummary.scanned++;
      const rawBook = (bookDoc.data() || {}) as Record<string, unknown>;
      const candidateBook = {...rawBook, id: bookDoc.id};
      const bookPlan = normalizeLegacyBookReadCandidate(candidateBook, rawBook);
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
            await bookDoc.ref.update(bookPlan.bookPatch);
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
            await libDoc.ref
              .collection('bookDetails')
              .doc(bookDoc.id)
              .set(bookPlan.rescuedHeavy, {merge: true});
          }
          booksSummary.healed++;
        }
      }
    }

    const detailsSnap = await libDoc.ref
      .collection('bookDetails')
      .limit(3000)
      .get();
    for (const detailDoc of detailsSnap.docs) {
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
          await detailDoc.ref.update(detailPatch);
          bookDetailsSummary.healed++;
        }
      }
    }
  }

  const totalRemaining = dryRun
    ? librariesSummary.legacyFound +
      booksSummary.legacyFound +
      bookDetailsSummary.legacyFound +
      usersSummary.legacyFound +
      readingStatesSummary.legacyFound
    : librariesSummary.legacyFound -
      librariesSummary.healed +
      (booksSummary.legacyFound - booksSummary.healed) +
      (bookDetailsSummary.legacyFound - bookDetailsSummary.healed) +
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
      users: usersSummary,
      readingStates: readingStatesSummary,
    },
  };
}
