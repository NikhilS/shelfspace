import {createHash} from 'node:crypto';
import {
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {
  DEDUPE_ALGORITHM_VERSION,
  storedDeduplicationReportDocSchema,
  type StoredDeduplicationReportDoc,
} from '../../../schemas/deduplication';
import type {StoredLibraryDoc} from '../../../schemas/library';
import {normalizeFirestoreTimestamp} from '../book';

const MAX_ADJUDICATION_LEDGER_ENTRIES = 250;

export function hashShortSignature(raw: string): string {
  return createHash('sha256').update(raw).digest('hex').slice(0, 24);
}

export function computeCatalogFingerprint(params: {
  libraryDoc?: Partial<StoredLibraryDoc> | null;
  allowedSignature: string;
}): string {
  const updatedAt = params.libraryDoc?.updatedAt || 'initial';
  const bookCount =
    typeof params.libraryDoc?.bookCount === 'number'
      ? params.libraryDoc.bookCount
      : -1;
  const allowedHash =
    params.allowedSignature === 'none'
      ? 'none'
      : hashShortSignature(params.allowedSignature);
  return `v${DEDUPE_ALGORITHM_VERSION}:${updatedAt}:${bookCount}:${allowedHash}`;
}

export const deduplicationReportConverter = {
  fromFirestore(
    libraryId: string,
    raw: Record<string, unknown>,
  ): StoredDeduplicationReportDoc {
    const updatedAt =
      normalizeFirestoreTimestamp(raw.updatedAt) || new Date().toISOString();
    const candidate: Record<string, unknown> = {
      ...raw,
      libraryId,
      updatedAt,
    };
    for (const key of Object.keys(candidate)) {
      if (candidate[key] === undefined) {
        delete candidate[key];
      }
    }
    return validateFirestoreReadPayload(
      storedDeduplicationReportDocSchema,
      candidate,
      {
        entity: 'StoredDeduplicationReportDoc',
        documentPath: `/libraries/${libraryId}/computed/duplicates`,
        operation: 'read',
      },
    );
  },

  toFirestoreWrite(
    libraryId: string,
    doc: StoredDeduplicationReportDoc,
  ): StoredDeduplicationReportDoc {
    let trimmedLedger = doc.adjudicationLedger;
    if (trimmedLedger) {
      const entries = Object.entries(trimmedLedger);
      if (entries.length > MAX_ADJUDICATION_LEDGER_ENTRIES) {
        trimmedLedger = Object.fromEntries(
          entries.slice(entries.length - MAX_ADJUDICATION_LEDGER_ENTRIES),
        );
      }
    }
    const payload: StoredDeduplicationReportDoc = {
      ...doc,
      libraryId,
      ...(trimmedLedger ? {adjudicationLedger: trimmedLedger} : {}),
    };
    validateFirestoreWritePayload(storedDeduplicationReportDocSchema, payload, {
      entity: 'StoredDeduplicationReportDoc',
      documentPath: `/libraries/${libraryId}/computed/duplicates`,
      operation: 'upsert',
    });
    return payload;
  },
};

export async function readCachedDeduplicationReport(
  db: FirebaseFirestore.Firestore,
  libraryId: string,
): Promise<StoredDeduplicationReportDoc | null> {
  try {
    const snap = await db
      .collection('libraries')
      .doc(libraryId)
      .collection('computed')
      .doc('duplicates')
      .get();
    if (!snap.exists) {
      return null;
    }
    return deduplicationReportConverter.fromFirestore(
      libraryId,
      snap.data() || {},
    );
  } catch {
    return null;
  }
}

export async function writeCachedDeduplicationReport(
  db: FirebaseFirestore.Firestore,
  libraryId: string,
  report: StoredDeduplicationReportDoc,
): Promise<void> {
  const validated = deduplicationReportConverter.toFirestoreWrite(
    libraryId,
    report,
  );
  await db
    .collection('libraries')
    .doc(libraryId)
    .collection('computed')
    .doc('duplicates')
    .set(validated);
}
