import {
  getAdminApp,
  getAdminDb,
  firebaseConfig,
  formatFirestoreAdminError,
} from '../firebaseAdmin';
import {getStorage} from 'firebase-admin/storage';
import crypto from 'node:crypto';
import {FieldValue} from 'firebase-admin/firestore';
import {TRPCError} from '@trpc/server';
import {verifyLibraryAccess} from './index';
import {libraryMetadataCache} from './libraryMetadataCache';
import {scheduleLibraryHeroEvolution} from './libraryHeroCurator';
import {
  isTrustedAuditableCoverHost,
  safeFetchBoundedBytes,
} from '../network/safeImageFetch';
import {catalogOrchestrator} from '../catalog';
import {geminiDecisionProvider, verifyCoverImageWithDecisions} from '../gemini';
import {
  bookDocConverter,
  bookDetailsDocConverter,
  normalizeFirestoreTimestamp,
} from '../book';
import {storedBookDocSchema} from '../../../schemas/book';
import {
  storedAllowedDuplicateDocSchema,
  type StoredAllowedDuplicateDoc,
} from '../../../schemas/library';
import type {CanonicalEnrichmentType} from '../../../schemas/enrichmentJob';
import {
  SchemaValidationError,
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import type {StoredBookDoc} from '../../../types';
import {serverLogger} from '../../logging/logger';

export const allowedDuplicateConverter = {
  toFirestoreWrite(
    libraryId: string,
    docId: string,
    bookIds: string[],
  ): {bookIds: string[]; createdAt: unknown} {
    const payload = {
      bookIds,
      createdAt: FieldValue.serverTimestamp(),
    };
    validateFirestoreWritePayload(storedAllowedDuplicateDocSchema, payload, {
      entity: 'StoredAllowedDuplicateDoc',
      documentPath: `/libraries/${libraryId}/allowedDuplicates/${docId}`,
      operation: 'create',
    });
    return payload;
  },

  fromFirestore(
    libraryId: string,
    docId: string,
    raw: Record<string, unknown>,
  ): StoredAllowedDuplicateDoc {
    const createdAt = normalizeFirestoreTimestamp(raw.createdAt);
    const candidate: Record<string, unknown> = {
      ...raw,
      id: docId,
    };
    if (createdAt !== undefined) {
      candidate.createdAt = createdAt;
    } else {
      delete candidate.createdAt;
    }
    for (const k of Object.keys(candidate)) {
      if (candidate[k] === undefined) {
        delete candidate[k];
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
};

function doesStoredBookHaveResettableDetail(
  book: StoredBookDoc,
  metadataType: CanonicalEnrichmentType,
): boolean {
  const hasEnrichmentRecord = Boolean(book.enrichmentStatus?.[metadataType]);
  const hasFieldSource = Boolean(book.fieldSources?.[metadataType]);

  switch (metadataType) {
    case 'genre':
      return Boolean(
        (typeof book.primaryGenre === 'string' &&
          book.primaryGenre.trim().length > 0) ||
        (Array.isArray(book.subgenres) && book.subgenres.length > 0) ||
        book.isCustomPrimary ||
        hasEnrichmentRecord ||
        hasFieldSource ||
        book.fieldSources?.primaryGenre,
      );
    case 'geo':
      return Boolean(book.geoMetadata || hasEnrichmentRecord || hasFieldSource);
    case 'temporal':
      return Boolean(
        book.temporalMetadata || hasEnrichmentRecord || hasFieldSource,
      );
    case 'synopsis':
      return Boolean(
        book.bookDetailsMetadata?.hasSynopsis ||
        hasEnrichmentRecord ||
        hasFieldSource,
      );
    case 'authorBio':
      return Boolean(
        book.bookDetailsMetadata?.hasAuthorBio ||
        hasEnrichmentRecord ||
        hasFieldSource,
      );
    case 'embedding':
      return Boolean(
        book.bookDetailsMetadata?.hasEmbedding ||
        book.bookDetailsMetadata?.hasClusterCoordinates ||
        hasEnrichmentRecord ||
        hasFieldSource,
      );
    case 'coverImage':
      return Boolean(
        (typeof book.coverUrl === 'string' &&
          book.coverUrl.trim().length > 0) ||
        (typeof book.coverUrlRaw === 'string' &&
          book.coverUrlRaw.trim().length > 0) ||
        (Array.isArray(book.coverCandidates) &&
          book.coverCandidates.length > 0) ||
        hasEnrichmentRecord ||
        hasFieldSource ||
        book.fieldSources?.coverUrl,
      );
    case 'series':
      return Boolean(
        (typeof book.series === 'string' && book.series.trim().length > 0) ||
        hasEnrichmentRecord ||
        hasFieldSource,
      );
    default:
      return false;
  }
}

/**
 * Generalized metadata reset: purges a supported metadata category only from books
 * that currently carry that detail (or recorded enrichment state), stamping fresh
 * `updatedAt` timestamps so warm incremental `book.syncChanges` clients observe the reset.
 */
const PROVIDERS_FOR_RESET_DIMENSION: Readonly<
  Record<CanonicalEnrichmentType, readonly string[]>
> = {
  genre: [
    'Open Library',
    'Google Books',
    'Gemini',
    'open_library',
    'google_books',
    'gemini',
    'gemini_decision',
    'gemini_structured',
  ],
  geo: ['Gemini', 'gemini', 'gemini_decision', 'gemini_structured'],
  temporal: ['Gemini', 'gemini', 'gemini_decision', 'gemini_structured'],
  synopsis: [
    'Open Library',
    'Google Books',
    'Hardcover',
    'Penguin Random House',
    'Gemini',
    'open_library',
    'google_books',
    'gemini',
  ],
  authorBio: ['Wikipedia', 'Open Library', 'Gemini', 'wikipedia', 'gemini'],
  embedding: ['Gemini', 'gemini', 'gemini_embedding'],
  coverImage: [
    'Open Library',
    'Google Books',
    'Hardcover',
    'Penguin Random House',
    'open_library',
    'google_books',
  ],
  series: [
    'Open Library',
    'Google Books',
    'Hardcover',
    'Gemini',
    'open_library',
    'google_books',
    'gemini',
  ],
};

function computeNextSkippedProvidersForReset(
  existingSkipped: readonly string[] | undefined,
  metadataType: CanonicalEnrichmentType,
): {changed: boolean; value: unknown} {
  if (!Array.isArray(existingSkipped) || existingSkipped.length === 0) {
    return {changed: false, value: undefined};
  }
  const removable = new Set(
    (PROVIDERS_FOR_RESET_DIMENSION[metadataType] ?? []).map(p =>
      p.toLowerCase(),
    ),
  );
  const remaining = existingSkipped.filter(
    (provider): provider is string =>
      typeof provider === 'string' &&
      !removable.has(provider.trim().toLowerCase()),
  );
  if (remaining.length === existingSkipped.length) {
    return {changed: false, value: undefined};
  }
  if (remaining.length === 0) {
    return {changed: true, value: FieldValue.delete()};
  }
  return {changed: true, value: remaining};
}

export async function resetMetadata(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  metadataType: CanonicalEnrichmentType,
  options?: {skipAccessCheck?: boolean},
): Promise<{count: number}> {
  if (!options?.skipAccessCheck) {
    await verifyLibraryAccess(userId, userEmail, libraryId, 'editor');
  }

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(libraryId);
    const booksRef = libRef.collection('books');
    const snapshot = await booksRef.get();

    if (snapshot.empty) {
      return {count: 0};
    }

    const serverTs = FieldValue.serverTimestamp();
    let deletePayload: Record<string, unknown> = {};
    let detailDeletePayload: Record<string, unknown> | undefined;

    if (metadataType === 'genre') {
      deletePayload = {
        primaryGenre: FieldValue.delete(),
        primaryGenreLower: FieldValue.delete(),
        subgenres: FieldValue.delete(),
        isCustomPrimary: FieldValue.delete(),
        missingFlags: FieldValue.arrayUnion('genre'),
        'enrichmentStatus.genre': FieldValue.delete(),
        'fieldSources.genre': FieldValue.delete(),
        'fieldSources.primaryGenre': FieldValue.delete(),
        updatedAt: serverTs,
      };
    } else if (metadataType === 'geo') {
      deletePayload = {
        geoMetadata: FieldValue.delete(),
        missingFlags: FieldValue.arrayUnion('geo'),
        'enrichmentStatus.geo': FieldValue.delete(),
        'fieldSources.geo': FieldValue.delete(),
        updatedAt: serverTs,
      };
    } else if (metadataType === 'temporal') {
      deletePayload = {
        temporalMetadata: FieldValue.delete(),
        missingFlags: FieldValue.arrayUnion('temporal'),
        'enrichmentStatus.temporal': FieldValue.delete(),
        'fieldSources.temporal': FieldValue.delete(),
        updatedAt: serverTs,
      };
    } else if (metadataType === 'synopsis') {
      deletePayload = {
        missingFlags: FieldValue.arrayUnion('synopsis'),
        'enrichmentStatus.synopsis': FieldValue.delete(),
        'fieldSources.synopsis': FieldValue.delete(),
        'bookDetailsMetadata.hasSynopsis': false,
        updatedAt: serverTs,
      };
      detailDeletePayload = {
        synopsis: FieldValue.delete(),
        updatedAt: serverTs,
      };
    } else if (metadataType === 'authorBio') {
      deletePayload = {
        missingFlags: FieldValue.arrayUnion('authorBio'),
        'enrichmentStatus.authorBio': FieldValue.delete(),
        'fieldSources.authorBio': FieldValue.delete(),
        'bookDetailsMetadata.hasAuthorBio': false,
        updatedAt: serverTs,
      };
      detailDeletePayload = {
        authorBio: FieldValue.delete(),
        updatedAt: serverTs,
      };
    } else if (metadataType === 'embedding') {
      deletePayload = {
        missingFlags: FieldValue.arrayUnion('embedding'),
        'enrichmentStatus.embedding': FieldValue.delete(),
        'fieldSources.embedding': FieldValue.delete(),
        'bookDetailsMetadata.hasEmbedding': false,
        'bookDetailsMetadata.hasClusterCoordinates': false,
        updatedAt: serverTs,
      };
      detailDeletePayload = {
        embedding: FieldValue.delete(),
        clusterCoordinates: FieldValue.delete(),
        updatedAt: serverTs,
      };
    } else if (metadataType === 'coverImage') {
      deletePayload = {
        coverUrl: FieldValue.delete(),
        coverUrlRaw: FieldValue.delete(),
        coverCandidates: FieldValue.delete(),
        missingFlags: FieldValue.arrayUnion('coverImage'),
        'enrichmentStatus.coverImage': FieldValue.delete(),
        'fieldSources.coverImage': FieldValue.delete(),
        'fieldSources.coverUrl': FieldValue.delete(),
        updatedAt: serverTs,
      };
    } else if (metadataType === 'series') {
      deletePayload = {
        series: FieldValue.delete(),
        missingFlags: FieldValue.arrayUnion('series'),
        'enrichmentStatus.series': FieldValue.delete(),
        'fieldSources.series': FieldValue.delete(),
        updatedAt: serverTs,
      };
    } else {
      throw new Error(`Unsupported metadata reset type: '${metadataType}'`);
    }

    validateFirestoreWritePayload(
      storedBookDocSchema.partial(),
      deletePayload,
      {
        entity: 'StoredBookDoc',
        documentPath: `/libraries/${libraryId}/books/*`,
        operation: 'update',
      },
    );
    if (detailDeletePayload) {
      bookDetailsDocConverter.toFirestoreWrite(
        'reset_details',
        detailDeletePayload,
        'update',
        `/libraries/${libraryId}/bookDetails/*`,
      );
    }

    const batchSize = 400;
    let batch = db.batch();
    let count = 0;
    let totalReset = 0;

    for (const doc of snapshot.docs) {
      const docId = doc.id || (doc.ref as {id?: string})?.id || 'reset_book';
      const rawData = doc.data?.() || {};
      const parsedBook = bookDocConverter.fromFirestore(
        docId,
        rawData,
        `/libraries/${libraryId}/books/${docId}`,
        {skipSelfHeal: true},
      );
      const hasRawLegacyGeo =
        metadataType === 'geo' && Boolean(rawData.geoMetadata);
      if (
        !hasRawLegacyGeo &&
        !doesStoredBookHaveResettableDetail(parsedBook, metadataType)
      ) {
        continue;
      }

      const skippedUpdate = computeNextSkippedProvidersForReset(
        parsedBook.skippedProviders,
        metadataType,
      );
      const bookDeletePayload = skippedUpdate.changed
        ? {...deletePayload, skippedProviders: skippedUpdate.value}
        : deletePayload;
      batch.update(doc.ref, bookDeletePayload);
      count++;
      totalReset++;

      if (detailDeletePayload) {
        const resolvedId = doc.id || (doc.ref as {id?: string})?.id;
        if (resolvedId) {
          const detailRef = libRef.collection('bookDetails').doc(resolvedId);
          batch.set(detailRef, detailDeletePayload, {merge: true});
          count++;
        }
      }

      if (count >= batchSize) {
        await batch.commit();
        batch = db.batch();
        count = 0;
      }
    }

    if (count > 0) {
      await batch.commit();
    }

    if (totalReset > 0) {
      if (typeof libRef.update === 'function') {
        await libRef.update({updatedAt: serverTs}).catch(() => {});
      }
      libraryMetadataCache.invalidate(libraryId);
      if (metadataType === 'coverImage') {
        scheduleLibraryHeroEvolution({kind: 'curate', libraryId});
      }
    }

    return {count: totalReset};
  } catch (err: unknown) {
    if (err instanceof TRPCError || err instanceof SchemaValidationError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[LibraryService] Error resetting metadata:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to reset metadata: ${errMsg}`,
    });
  }
}

export interface AuditPlaceholderCoversResult {
  scannedCount: number;
  clearedCount: number;
  clearedBookIds: string[];
}

export function isAuditableCoverUrl(url?: unknown): url is string {
  return typeof url === 'string' && isTrustedAuditableCoverHost(url);
}

/**
 * Scans books in a library whose coverUrl or coverUrlRaw points to Google Books
 * (or other verifiable CDNs), verifies each unique URL via catalogOrchestrator.verifyCoverUrl,
 * and clears coverUrl, coverUrlRaw, and enrichmentStatus.coverImage for any book
 * with a placeholder cover (such as Google Books' 9,103-byte placeholder PNG).
 */
export async function auditPlaceholderCovers(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  options?: {skipAccessCheck?: boolean; enableVisualAudit?: boolean},
): Promise<AuditPlaceholderCoversResult> {
  if (!options?.skipAccessCheck) {
    await verifyLibraryAccess(userId, userEmail, libraryId, 'editor');
  }

  try {
    const db = getAdminDb();
    const booksRef = db
      .collection('libraries')
      .doc(libraryId)
      .collection('books');
    const snapshot = await booksRef.get();

    if (snapshot.empty) {
      return {scannedCount: 0, clearedCount: 0, clearedBookIds: []};
    }

    const candidateBooks: Array<{
      doc: FirebaseFirestore.QueryDocumentSnapshot;
      title: string;
      author?: string;
      coverUrl?: string;
      coverUrlRaw?: string;
    }> = [];
    const uniqueUrls = new Set<string>();
    const urlBookContext = new Map<string, {title: string; author?: string}>();

    for (const doc of snapshot.docs) {
      const docId = doc.id || (doc.ref as {id?: string})?.id || 'audit_book';
      const parsedBook = bookDocConverter.fromFirestore(
        docId,
        doc.data() || {},
        `/libraries/${libraryId}/books/${docId}`,
      );
      const coverUrl = parsedBook.coverUrl?.trim() || undefined;
      const coverUrlRaw = parsedBook.coverUrlRaw?.trim() || undefined;

      const hasAuditableCover =
        isAuditableCoverUrl(coverUrl) || isAuditableCoverUrl(coverUrlRaw);
      if (hasAuditableCover) {
        candidateBooks.push({
          doc,
          title: parsedBook.title,
          author: parsedBook.author,
          coverUrl,
          coverUrlRaw,
        });
        if (isAuditableCoverUrl(coverUrl)) {
          uniqueUrls.add(coverUrl);
          if (!urlBookContext.has(coverUrl)) {
            urlBookContext.set(coverUrl, {
              title: parsedBook.title,
              author: parsedBook.author,
            });
          }
        }
        if (isAuditableCoverUrl(coverUrlRaw)) {
          uniqueUrls.add(coverUrlRaw);
          if (!urlBookContext.has(coverUrlRaw)) {
            urlBookContext.set(coverUrlRaw, {
              title: parsedBook.title,
              author: parsedBook.author,
            });
          }
        }
      }
    }

    if (candidateBooks.length === 0) {
      return {scannedCount: 0, clearedCount: 0, clearedBookIds: []};
    }

    // Verify unique URLs with bounded concurrency (5 concurrent requests)
    const urlList = Array.from(uniqueUrls);
    const urlValidity = new Map<string, boolean>();
    const concurrency = 5;
    let cursor = 0;

    const workers = Array.from(
      {length: Math.min(concurrency, urlList.length)},
      async () => {
        while (cursor < urlList.length) {
          const index = cursor++;
          const url = urlList[index];
          const isValid = await catalogOrchestrator.verifyCoverUrl(url);
          urlValidity.set(url, isValid);
        }
      },
    );
    await Promise.all(workers);

    if (options?.enableVisualAudit && geminiDecisionProvider.isAvailable()) {
      const passedUrls = urlList
        .filter(u => urlValidity.get(u) === true)
        .slice(0, 10);
      await Promise.all(
        passedUrls.map(async url => {
          try {
            const fetched = await safeFetchBoundedBytes(url, {
              method: 'GET',
              timeoutMs: 4000,
              maxBytes: 2_000_000,
            });
            if (
              !fetched.response.ok ||
              fetched.exceededLimit ||
              fetched.bytes.byteLength === 0
            ) {
              return;
            }
            const mimeType =
              fetched.response.headers
                .get('content-type')
                ?.split(';')[0]
                ?.trim() || 'image/jpeg';
            const imageBase64 = Buffer.from(fetched.bytes).toString('base64');
            const ctxBook = urlBookContext.get(url) ?? {title: 'Unknown Book'};
            const verdict = await verifyCoverImageWithDecisions({
              imageBase64,
              mimeType,
              title: ctxBook.title,
              author: ctxBook.author,
            });
            if (!verdict.isValidCover) {
              urlValidity.set(url, false);
            }
          } catch {
            // Non-fatal visual fetch error; preserve HTTP verification verdict
          }
        }),
      );
    }

    const batchSize = 400;
    let batch = db.batch();
    let batchCount = 0;
    const clearedBookIds: string[] = [];
    const serverTs = FieldValue.serverTimestamp();

    for (const item of candidateBooks) {
      const primaryInvalid =
        Boolean(item.coverUrl) &&
        isAuditableCoverUrl(item.coverUrl) &&
        urlValidity.get(item.coverUrl) === false;
      const rawInvalid =
        Boolean(item.coverUrlRaw) &&
        isAuditableCoverUrl(item.coverUrlRaw) &&
        urlValidity.get(item.coverUrlRaw) === false;

      const shouldClearAll = primaryInvalid || (!item.coverUrl && rawInvalid);

      if (shouldClearAll) {
        const docId = item.doc.id || (item.doc.ref as {id?: string})?.id || '';
        const clearAllPayload = {
          coverUrl: FieldValue.delete(),
          coverUrlRaw: FieldValue.delete(),
          missingFlags: FieldValue.arrayUnion('coverImage'),
          'enrichmentStatus.coverImage': FieldValue.delete(),
          updatedAt: serverTs,
        };
        validateFirestoreWritePayload(
          storedBookDocSchema.partial(),
          clearAllPayload,
          {
            entity: 'StoredBookDoc',
            documentPath: `/libraries/${libraryId}/books/${docId || 'audit_book'}`,
            operation: 'update',
          },
        );
        batch.update(item.doc.ref, clearAllPayload);
        batchCount++;
        if (docId) {
          clearedBookIds.push(docId);
        }

        if (batchCount >= batchSize) {
          await batch.commit();
          batch = db.batch();
          batchCount = 0;
        }
      } else if (rawInvalid) {
        const docId = item.doc.id || (item.doc.ref as {id?: string})?.id || '';
        const clearRawPayload = {
          coverUrlRaw: FieldValue.delete(),
          updatedAt: serverTs,
        };
        validateFirestoreWritePayload(
          storedBookDocSchema.partial(),
          clearRawPayload,
          {
            entity: 'StoredBookDoc',
            documentPath: `/libraries/${libraryId}/books/${docId || 'audit_book'}`,
            operation: 'update',
          },
        );
        batch.update(item.doc.ref, clearRawPayload);
        batchCount++;

        if (batchCount >= batchSize) {
          await batch.commit();
          batch = db.batch();
          batchCount = 0;
        }
      }
    }

    if (batchCount > 0) {
      await batch.commit();
    }

    if (clearedBookIds.length > 0) {
      scheduleLibraryHeroEvolution({
        kind: 'removed',
        libraryId,
        bookIds: clearedBookIds,
      });
    }

    return {
      scannedCount: candidateBooks.length,
      clearedCount: clearedBookIds.length,
      clearedBookIds,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError || err instanceof SchemaValidationError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[LibraryService] Error auditing placeholder covers:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to audit placeholder covers: ${errMsg}`,
    });
  }
}

/**
 * Lists allowed duplicate groups.
 */
export async function listAllowedDuplicates(
  libraryId: string,
): Promise<{allowedDuplicateGroups: string[][]}> {
  try {
    const db = getAdminDb();
    const snap = await db
      .collection('libraries')
      .doc(libraryId)
      .collection('allowedDuplicates')
      .get();

    const groups = snap.docs.map(
      d =>
        allowedDuplicateConverter.fromFirestore(
          libraryId,
          d.id || 'dup_group',
          d.data() || {},
        ).bookIds,
    );

    return {allowedDuplicateGroups: groups};
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
    return {allowedDuplicateGroups: []};
  }
}

/**
 * Records a dismissed duplicate group.
 */
export async function allowDuplicateGroup(
  libraryId: string,
  bookIds: string[],
): Promise<{success: true; id: string}> {
  const db = getAdminDb();
  const ref = db
    .collection('libraries')
    .doc(libraryId)
    .collection('allowedDuplicates')
    .doc();

  const payload = allowedDuplicateConverter.toFirestoreWrite(
    libraryId,
    ref.id || 'dup_group',
    bookIds,
  );
  await ref.set(payload);

  return {success: true, id: ref.id};
}

const ALLOWED_RASTER_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const SAFE_STORAGE_PATH_REGEX =
  /^libraries\/[a-zA-Z0-9_-]{1,128}\/[a-zA-Z0-9_./-]{1,160}$/;

/**
 * Verifies that the decoded binary buffer matches the declared raster image MIME type magic bytes
 * and does not contain embedded SVG/HTML script tags.
 */
export function hasValidRasterMagicBytes(
  buffer: Buffer,
  mimeType: string,
): boolean {
  if (buffer.length < 4) {
    return false;
  }

  // Block disguised HTML/SVG payloads
  const headAscii = buffer.subarray(0, 256).toString('utf8').toLowerCase();
  if (
    headAscii.includes('<svg') ||
    headAscii.includes('<script') ||
    headAscii.includes('<!doctype html') ||
    headAscii.includes('<html')
  ) {
    return false;
  }

  const normalizedMime = mimeType.toLowerCase();
  if (normalizedMime === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (normalizedMime === 'image/jpeg' || normalizedMime === 'image/jpg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (normalizedMime === 'image/gif') {
    return (
      buffer[0] === 0x47 &&
      buffer[1] === 0x49 &&
      buffer[2] === 0x46 &&
      buffer[3] === 0x38
    );
  }
  if (normalizedMime === 'image/webp') {
    if (buffer.length < 12) {
      return false;
    }
    return (
      buffer[0] === 0x52 &&
      buffer[1] === 0x49 &&
      buffer[2] === 0x46 &&
      buffer[3] === 0x46 &&
      buffer[8] === 0x57 &&
      buffer[9] === 0x45 &&
      buffer[10] === 0x42 &&
      buffer[11] === 0x50
    );
  }
  return false;
}

/**
 * Uploads a base64 image data URL to Firebase Cloud Storage via Admin SDK
 * after verifying editor permissions on the target library, MIME allowlist,
 * magic-byte signatures, and 5MB size cap.
 */
export async function uploadImage(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  path: string,
  base64Data: string,
  options?: {skipAccessCheck?: boolean},
): Promise<{url: string}> {
  if (!options?.skipAccessCheck) {
    await verifyLibraryAccess(userId, userEmail, libraryId, 'editor');
  }

  const expectedPrefix = `libraries/${libraryId}/`;
  if (
    !path ||
    !path.startsWith(expectedPrefix) ||
    path.includes('..') ||
    path.includes('//') ||
    path.includes('\\') ||
    !SAFE_STORAGE_PATH_REGEX.test(path)
  ) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `Invalid storage path '${path}' for library '${libraryId}'`,
    });
  }

  if (!base64Data) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Image data is required',
    });
  }

  if (!base64Data.startsWith('data:')) {
    try {
      const parsed = new URL(base64Data);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Disallowed URL protocol');
      }
      return {url: base64Data};
    } catch {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'Non-data image URL must be a valid http(s) URL',
      });
    }
  }

  const match = base64Data.match(/^data:([^;]+);base64,([a-zA-Z0-9+/=\s]+)$/);
  if (!match) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Invalid base64 image data URL format',
    });
  }

  const mimeType = match[1].trim().toLowerCase();
  if (!ALLOWED_RASTER_MIME_TYPES.has(mimeType)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `Unsupported or unsafe image MIME type '${mimeType}'. Allowed: PNG, JPEG, WebP, GIF`,
    });
  }

  const rawBase64 = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(rawBase64, 'base64');

  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `Decoded image size (${buffer.length} bytes) exceeds 5MB limit or is empty`,
    });
  }

  if (!hasValidRasterMagicBytes(buffer, mimeType)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `Image binary header does not match declared MIME type '${mimeType}'`,
    });
  }

  try {
    const app = getAdminApp();
    const resolvedProjectId =
      process.env.FIREBASE_PROJECT_ID?.trim() || firebaseConfig?.projectId;
    const bucketName =
      process.env.FIREBASE_STORAGE_BUCKET?.trim() ||
      firebaseConfig?.storageBucket ||
      (resolvedProjectId
        ? `${resolvedProjectId}.firebasestorage.app`
        : undefined);
    const bucket = getStorage(app).bucket(bucketName);
    const file = bucket.file(path);
    const downloadToken = crypto.randomUUID();

    await file.save(buffer, {
      resumable: false,
      metadata: {
        contentType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
        contentDisposition: 'inline',
        cacheControl: 'public, max-age=31536000, immutable',
        metadata: {
          firebaseStorageDownloadTokens: downloadToken,
        },
      },
    });

    const downloadUrl = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
      bucket.name,
    )}/o/${encodeURIComponent(path)}?alt=media&token=${downloadToken}`;

    return {url: downloadUrl};
  } catch (err: unknown) {
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[LibraryService] Error uploading image to Storage:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to upload image: ${errMsg}`,
    });
  }
}
