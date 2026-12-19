import {FieldValue} from 'firebase-admin/firestore';
import {getAdminDb, formatFirestoreAdminError} from '../firebaseAdmin';
import {validateFirestoreWritePayload} from '../../../schemas/common';
import {
  storedLibraryDocSchema,
  storedUserProfileDocSchema,
} from '../../../schemas/libraryApi';
import {storedUserReadingStateDocSchema} from '../../../schemas/readingState';
import type {StoredUserReadingStateDoc} from '../../../types';
import {canRunBackgroundSelfHeal} from './legacyBookReadHealer';

export const DEPRECATED_LIBRARY_DOC_KEYS = [
  'sharedWith',
  'customGenres',
  'description',
  'collaborators',
  'members',
  'memberIds',
  'bookIds',
] as const;

export const DEPRECATED_BOOK_SNAPSHOT_KEYS = new Set([
  'id',
  'synopsis',
  'description',
  'summary',
  'authorBio',
  'subgenres',
  'genres',
  'genre',
  'isCustomPrimary',
  'geoMetadata',
  'temporalMetadata',
  'clusterCoordinates',
  'embedding',
  'enrichmentStatus',
  'bookDetailsMetadata',
  'missingFlags',
  'primaryGenreLower',
  'dedupeKey',
  'searchTokens',
  'coverUrlRaw',
  'coverCandidates',
  'sources',
  'fieldSources',
  'skippedProviders',
  'addedBy',
  'addedAt',
  'updatedAt',
  'createdAt',
  'isVirtual',
  'readingStatus',
  'userRating',
]);

export const DEPRECATED_USER_PROFILE_KEYS = [
  'id',
  'role',
  'isAdmin',
  'lastLoginAt',
] as const;

const inFlightLibrarySelfHeals = new Set<string>();
const inFlightReadingStateHeals = new Set<string>();
const inFlightUserHeals = new Set<string>();

export function collectDeprecatedLibraryFieldDeletes(
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const deletes: Record<string, unknown> = {};
  for (const key of DEPRECATED_LIBRARY_DOC_KEYS) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) {
      deletes[key] = FieldValue.delete();
    }
  }
  return deletes;
}

export function scheduleLibrarySelfHeal(
  docId: string,
  healPatch: Record<string, unknown>,
  docRef?: FirebaseFirestore.DocumentReference,
): void {
  if (
    !docRef ||
    typeof docRef.update !== 'function' ||
    docId.startsWith('virtual_') ||
    inFlightLibrarySelfHeals.has(docId)
  ) {
    return;
  }
  inFlightLibrarySelfHeals.add(docId);
  validateFirestoreWritePayload(storedLibraryDocSchema.partial(), healPatch, {
    entity: 'StoredLibraryDoc',
    documentPath: `/libraries/${docId}`,
    operation: 'update',
  });
  void docRef
    .update(healPatch)
    .catch(err => {
      console.warn(
        `[LegacyQuarantine] Failed to self-heal /libraries/${docId}:`,
        formatFirestoreAdminError(err),
      );
    })
    .finally(() => {
      inFlightLibrarySelfHeals.delete(docId);
    });
}

export function stripDeprecatedReadingStateSnapshotFields(
  rawSnapshot: Record<string, unknown>,
): {cleaned: Record<string, unknown>; mutated: boolean} {
  const cleaned: Record<string, unknown> = {...rawSnapshot};
  let mutated = false;
  for (const k of Object.keys(cleaned)) {
    if (cleaned[k] === undefined || cleaned[k] === null) {
      if (cleaned[k] === null) {
        mutated = true;
      }
      delete cleaned[k];
    } else if (DEPRECATED_BOOK_SNAPSHOT_KEYS.has(k)) {
      delete cleaned[k];
      mutated = true;
    }
  }
  return {cleaned, mutated};
}

export function scheduleReadingStateSelfHeal(
  userId: string,
  docId: string,
  parsedState: StoredUserReadingStateDoc,
): void {
  if (userId === 'unknown_user' || !canRunBackgroundSelfHeal()) {
    return;
  }
  const healKey = `${userId}:${docId}`;
  if (inFlightReadingStateHeals.has(healKey)) {
    return;
  }
  inFlightReadingStateHeals.add(healKey);
  const healPatch: Record<string, unknown> = {};
  if (parsedState.status !== undefined) {
    healPatch.status = parsedState.status;
  }
  if (parsedState.bookSnapshot !== undefined) {
    healPatch.bookSnapshot = parsedState.bookSnapshot;
  }
  if (Object.keys(healPatch).length === 0) {
    inFlightReadingStateHeals.delete(healKey);
    return;
  }
  validateFirestoreWritePayload(
    storedUserReadingStateDocSchema.partial(),
    healPatch,
    {
      entity: 'StoredUserReadingStateDoc',
      documentPath: `/users/${userId}/readingStates/${docId}`,
      operation: 'update',
    },
  );
  void getAdminDb()
    .collection('users')
    .doc(userId)
    .collection('readingStates')
    .doc(docId)
    .update(healPatch)
    .catch(() => {})
    .finally(() => {
      inFlightReadingStateHeals.delete(healKey);
    });
}

export function stripDeprecatedUserProfileFields(
  candidate: Record<string, unknown>,
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const deletePatch: Record<string, unknown> = {};
  for (const depKey of DEPRECATED_USER_PROFILE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(raw, depKey)) {
      delete candidate[depKey];
      deletePatch[depKey] = FieldValue.delete();
    }
  }
  return deletePatch;
}

export function scheduleUserProfileSelfHeal(
  uid: string,
  deletePatch: Record<string, unknown>,
): void {
  if (
    Object.keys(deletePatch).length === 0 ||
    !canRunBackgroundSelfHeal() ||
    inFlightUserHeals.has(uid)
  ) {
    return;
  }
  inFlightUserHeals.add(uid);
  validateFirestoreWritePayload(
    storedUserProfileDocSchema.partial(),
    deletePatch,
    {
      entity: 'StoredUserProfileDoc',
      documentPath: `/users/${uid}`,
      operation: 'update',
    },
  );
  void getAdminDb()
    .collection('users')
    .doc(uid)
    .update(deletePatch)
    .catch(() => {})
    .finally(() => {
      inFlightUserHeals.delete(uid);
    });
}
