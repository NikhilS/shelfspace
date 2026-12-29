import {TRPCError} from '@trpc/server';
import {FieldValue} from 'firebase-admin/firestore';
import {
  SchemaValidationError,
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import type {DismissDuplicateInput} from '../../../schemas/deduplication';
import {
  storedAllowedDuplicateDocSchema,
  type StoredAllowedDuplicateDoc,
} from '../../../schemas/library';
import {assertSafeDocId, normalizeFirestoreTimestamp} from '../book';

export interface LoadedAllowedDuplicates {
  docs: StoredAllowedDuplicateDoc[];
  bookIdSets: Array<Set<string>>;
  authorVariantSets: Array<Set<string>>;
  signature: string;
}

export const allowedDuplicateConverter = {
  fromFirestore(
    libraryId: string,
    docId: string,
    raw: Record<string, unknown>,
  ): StoredAllowedDuplicateDoc {
    const candidate: Record<string, unknown> = {
      ...raw,
      id: docId,
      createdAt: normalizeFirestoreTimestamp(raw.createdAt),
    };
    for (const key of Object.keys(candidate)) {
      if (candidate[key] === undefined) {
        delete candidate[key];
      }
    }
    return validateFirestoreReadPayload(
      storedAllowedDuplicateDocSchema,
      candidate,
      {
        entity: 'StoredAllowedDuplicateDoc',
        documentPath: `/libraries/${libraryId}/allowedDuplicates/${docId}`,
        operation: 'read',
      },
    );
  },

  toFirestoreWrite(
    libraryId: string,
    docId: string,
    input:
      | {kind: 'book'; bookIds: string[]}
      | {kind: 'author'; authorVariants: string[]}
      | string[],
  ): Record<string, unknown> {
    const payload: Record<string, unknown> = Array.isArray(input)
      ? {
          id: docId,
          kind: 'book',
          bookIds: Array.from(new Set(input)),
          createdAt: FieldValue.serverTimestamp(),
        }
      : input.kind === 'author'
        ? {
            id: docId,
            kind: 'author',
            authorVariants: Array.from(
              new Set(input.authorVariants.map(v => v.trim()).filter(Boolean)),
            ),
            createdAt: FieldValue.serverTimestamp(),
          }
        : {
            id: docId,
            kind: 'book',
            bookIds: Array.from(new Set(input.bookIds)),
            createdAt: FieldValue.serverTimestamp(),
          };

    validateFirestoreWritePayload(storedAllowedDuplicateDocSchema, payload, {
      entity: 'StoredAllowedDuplicateDoc',
      documentPath: `/libraries/${libraryId}/allowedDuplicates/${docId}`,
      operation: 'create',
    });
    return payload;
  },
};

export async function loadAllowedDuplicates(
  db: FirebaseFirestore.Firestore,
  libraryId: string,
): Promise<LoadedAllowedDuplicates> {
  try {
    const snap = await db
      .collection('libraries')
      .doc(libraryId)
      .collection('allowedDuplicates')
      .get();

    const docs: StoredAllowedDuplicateDoc[] = [];
    const bookIdSets: Array<Set<string>> = [];
    const authorVariantSets: Array<Set<string>> = [];
    const sigTokens: string[] = [];

    for (const docSnap of snap.docs) {
      const parsed = allowedDuplicateConverter.fromFirestore(
        libraryId,
        docSnap.id || 'dup_group',
        docSnap.data() || {},
      );
      docs.push(parsed);

      if (
        parsed.kind === 'author' &&
        Array.isArray(parsed.authorVariants) &&
        parsed.authorVariants.length >= 2
      ) {
        const normVariants = parsed.authorVariants
          .map(v => v.trim().toLowerCase())
          .filter(Boolean)
          .sort();
        if (normVariants.length >= 2) {
          authorVariantSets.push(new Set(normVariants));
          sigTokens.push(`a:${normVariants.join('|')}`);
        }
      } else if (Array.isArray(parsed.bookIds) && parsed.bookIds.length >= 2) {
        const sortedIds = [...parsed.bookIds].sort();
        bookIdSets.push(new Set(sortedIds));
        sigTokens.push(`b:${sortedIds.join('|')}`);
      }
    }

    sigTokens.sort();
    return {
      docs,
      bookIdSets,
      authorVariantSets,
      signature: sigTokens.length > 0 ? sigTokens.join(';') : 'none',
    };
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
    return {
      docs: [],
      bookIdSets: [],
      authorVariantSets: [],
      signature: 'none',
    };
  }
}

export function isAuthorClusterAllowed(
  variantNames: readonly string[],
  allowedAuthorSets: ReadonlyArray<ReadonlySet<string>>,
): boolean {
  if (variantNames.length < 2 || allowedAuthorSets.length === 0) {
    return false;
  }
  const normalized = variantNames.map(v => v.trim().toLowerCase());
  return allowedAuthorSets.some(allowedSet =>
    normalized.every(v => allowedSet.has(v)),
  );
}

export function isBookClusterAllowed(
  bookIds: readonly string[],
  allowedBookSets: ReadonlyArray<ReadonlySet<string>>,
): boolean {
  if (bookIds.length < 2 || allowedBookSets.length === 0) {
    return false;
  }
  return allowedBookSets.some(allowedSet =>
    bookIds.every(id => allowedSet.has(id)),
  );
}

export async function recordDismissedDuplicate(
  db: FirebaseFirestore.Firestore,
  input: DismissDuplicateInput,
): Promise<{allowedId: string}> {
  const libraryId = assertSafeDocId(input.libraryId, 'libraryId');
  const col = db
    .collection('libraries')
    .doc(libraryId)
    .collection('allowedDuplicates');
  const ref = col.doc();
  const docId = ref.id || `dup_${Date.now()}`;

  if (input.kind === 'author') {
    const uniqueVariants = Array.from(
      new Set(input.authorVariants.map(v => v.trim()).filter(Boolean)),
    );
    if (uniqueVariants.length < 2) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'At least two distinct author variants are required.',
      });
    }
    const payload = allowedDuplicateConverter.toFirestoreWrite(
      libraryId,
      docId,
      {kind: 'author', authorVariants: uniqueVariants},
    );
    await ref.set(payload);
    return {allowedId: docId};
  }

  const uniqueBookIds = Array.from(
    new Set(input.bookIds.map(id => assertSafeDocId(id, 'bookId'))),
  );
  if (uniqueBookIds.length < 2) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'At least two distinct book IDs are required.',
    });
  }
  const payload = allowedDuplicateConverter.toFirestoreWrite(libraryId, docId, {
    kind: 'book',
    bookIds: uniqueBookIds,
  });
  await ref.set(payload);
  return {allowedId: docId};
}

export async function removeDismissedDuplicate(
  db: FirebaseFirestore.Firestore,
  libraryId: string,
  allowedId: string,
): Promise<void> {
  const cleanLibId = assertSafeDocId(libraryId, 'libraryId');
  const cleanAllowedId = assertSafeDocId(allowedId, 'allowedId');
  await db
    .collection('libraries')
    .doc(cleanLibId)
    .collection('allowedDuplicates')
    .doc(cleanAllowedId)
    .delete();
}
