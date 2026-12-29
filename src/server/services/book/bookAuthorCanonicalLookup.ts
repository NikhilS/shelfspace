import {
  computeAuthorCanonicalKey,
  scoreAuthorSpellingQuality,
} from '../../../lib/authorNormalization';
import {validateFirestoreReadPayload} from '../../../schemas/common';
import {storedAllowedDuplicateDocSchema} from '../../../schemas/library';
import {
  bookDetailsDocConverter,
  bookDocConverter,
  normalizeFirestoreTimestamp,
} from './bookPartitioner';

function isAuthorPairDismissed(
  dismissedAuthorSets: ReadonlyArray<ReadonlySet<string>>,
  authorA: string,
  authorB: string,
): boolean {
  const normA = authorA.trim().toLowerCase();
  const normB = authorB.trim().toLowerCase();
  if (!normA || !normB || normA === normB) {
    return false;
  }
  return dismissedAuthorSets.some(set => set.has(normA) && set.has(normB));
}

async function loadDismissedAuthorVariantSets(
  libraryRef: FirebaseFirestore.DocumentReference,
  libraryId: string,
): Promise<Array<Set<string>>> {
  const snap = await libraryRef.collection('allowedDuplicates').get();
  const sets: Array<Set<string>> = [];
  for (const docSnap of snap.docs) {
    const raw = (docSnap.data() || {}) as Record<string, unknown>;
    const candidate: Record<string, unknown> = {
      ...raw,
      id: docSnap.id,
      createdAt: normalizeFirestoreTimestamp(raw.createdAt),
    };
    for (const k of Object.keys(candidate)) {
      if (candidate[k] === undefined) {
        delete candidate[k];
      }
    }
    const parsed = validateFirestoreReadPayload(
      storedAllowedDuplicateDocSchema,
      candidate,
      {
        entity: 'StoredAllowedDuplicateDoc',
        documentPath: `/libraries/${libraryId}/allowedDuplicates/${docSnap.id}`,
        operation: 'read',
      },
    );
    if (
      parsed.kind === 'author' &&
      Array.isArray(parsed.authorVariants) &&
      parsed.authorVariants.length >= 2
    ) {
      sets.push(
        new Set(parsed.authorVariants.map(v => v.trim().toLowerCase())),
      );
    }
  }
  return sets;
}

/**
 * Performs an O(1) indexed lookup on `(authorKey ASC, addedAt DESC)` when inserting
 * a new book so the library's established canonical spelling (e.g. `"P. G. Wodehouse"`
 * over `"PG Wodehouse"`) is adopted automatically (unless dismissed via Keep Separate)
 * and any existing sibling `authorBio` is inherited at zero external API cost.
 */
export async function resolveEstablishedLibraryAuthorAndBio(params: {
  db: FirebaseFirestore.Firestore;
  libraryId: string;
  incomingAuthor?: string;
  hasIncomingAuthorBio: boolean;
}): Promise<{
  canonicalAuthor?: string;
  inheritedAuthorBio?: string;
}> {
  const {db, libraryId, incomingAuthor, hasIncomingAuthorBio} = params;
  const trimmed = incomingAuthor?.trim();
  if (!trimmed || !libraryId || libraryId.startsWith('virtual_')) {
    return {canonicalAuthor: incomingAuthor};
  }

  const authorKey = computeAuthorCanonicalKey(trimmed);
  if (!authorKey) {
    return {canonicalAuthor: incomingAuthor};
  }

  try {
    const libraryRef = db.collection('libraries').doc(libraryId);
    const snap = await libraryRef
      .collection('books')
      .where('authorKey', '==', authorKey)
      .orderBy('addedAt', 'desc')
      .limit(5)
      .select('id', 'title', 'author', 'authorKey', 'bookDetailsMetadata')
      .get();

    if (snap.empty) {
      return {canonicalAuthor: incomingAuthor};
    }

    const counts = new Map<string, number>();
    let bioDonorId: string | null = null;

    for (const docSnap of snap.docs) {
      const parsed = bookDocConverter.fromFirestore(
        docSnap.id,
        docSnap.data() || {},
        `/libraries/${libraryId}/books/${docSnap.id}`,
        {isPartialProjection: true},
      );
      const siblingAuthor = parsed.author.trim();
      if (siblingAuthor) {
        counts.set(siblingAuthor, (counts.get(siblingAuthor) ?? 0) + 1);
      }
      if (!bioDonorId && parsed.bookDetailsMetadata?.hasAuthorBio) {
        bioDonorId = docSnap.id;
      }
    }

    let resolvedAuthor = trimmed;
    if (counts.size > 0 && !counts.has(trimmed)) {
      let bestEstablished = '';
      let bestScore = -Infinity;
      for (const [name, count] of counts.entries()) {
        const score = scoreAuthorSpellingQuality(name, count);
        if (score > bestScore) {
          bestScore = score;
          bestEstablished = name;
        }
      }

      if (bestEstablished && bestEstablished !== trimmed) {
        const dismissedSets = await loadDismissedAuthorVariantSets(
          libraryRef,
          libraryId,
        );
        if (!isAuthorPairDismissed(dismissedSets, bestEstablished, trimmed)) {
          resolvedAuthor = bestEstablished;
        }
      }
    }

    let inheritedAuthorBio: string | undefined;
    if (!hasIncomingAuthorBio && bioDonorId) {
      const detailSnap = await libraryRef
        .collection('bookDetails')
        .doc(bioDonorId)
        .get();
      if (detailSnap.exists) {
        const detail = bookDetailsDocConverter.fromFirestore(
          bioDonorId,
          detailSnap.data() || {},
          `/libraries/${libraryId}/bookDetails/${bioDonorId}`,
        );
        if (typeof detail.authorBio === 'string' && detail.authorBio.trim()) {
          inheritedAuthorBio = detail.authorBio.trim();
        }
      }
    }

    return {
      canonicalAuthor: resolvedAuthor,
      ...(inheritedAuthorBio ? {inheritedAuthorBio} : {}),
    };
  } catch {
    return {canonicalAuthor: incomingAuthor};
  }
}
