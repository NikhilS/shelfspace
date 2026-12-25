import {createSeededRng, kmeans} from '../../../lib/clustering';
import type {HeroShowcaseItem} from '../../../schemas/libraryApi';
import type {StoredBookDetailsDoc, StoredBookDoc} from '../../../types';
import {bookDetailsDocConverter} from '../book/bookPartitioner';
import {getAdminDb} from '../firebaseAdmin';
import {
  deriveBookAccentHex,
  MAX_CURATION_CANDIDATES,
} from './heroCoverVerifier';

export interface CandidateBookRecord {
  id: string;
  book: StoredBookDoc;
  details?: StoredBookDetailsDoc;
  upgradedCoverUrl: string;
}

export function normalizeUnitVector(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm <= 1e-12) {
    return vec.slice();
  }
  const out = new Array<number>(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] / norm;
  }
  return out;
}

export function cosineSimilarityUnit(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

export interface SemanticClusterAssignment {
  clusterByBookId: Map<string, number>;
  totalClusters: number;
  unitEmbeddingByBookId: Map<string, number[]>;
}

/**
 * Partitions candidate books into semantic clusters using persisted constellation clusterIds,
 * live K-Means++ over L2-normalized synopsis embeddings, or genre/author strata as fallback.
 */
export function assignSemanticClusters(
  candidates: CandidateBookRecord[],
  seed: number,
): SemanticClusterAssignment {
  const clusterByBookId = new Map<string, number>();
  const unitEmbeddingByBookId = new Map<string, number[]>();

  if (candidates.length === 0) {
    return {clusterByBookId, totalClusters: 0, unitEmbeddingByBookId};
  }

  // Record normalized embeddings for any book that has one
  const dimensionCounts = new Map<number, number>();
  for (const item of candidates) {
    const emb = item.details?.embedding;
    if (Array.isArray(emb) && emb.length >= 2) {
      dimensionCounts.set(
        emb.length,
        (dimensionCounts.get(emb.length) || 0) + 1,
      );
    }
  }
  let dominantDim = 0;
  let dominantDimCount = 0;
  for (const [dim, count] of dimensionCounts.entries()) {
    if (count > dominantDimCount) {
      dominantDim = dim;
      dominantDimCount = count;
    }
  }
  if (dominantDim > 0) {
    for (const item of candidates) {
      const emb = item.details?.embedding;
      if (Array.isArray(emb) && emb.length === dominantDim) {
        unitEmbeddingByBookId.set(item.id, normalizeUnitVector(emb));
      }
    }
  }

  // Strategy 1: Persisted constellation clusterCoordinates.clusterId (>= 50% coverage)
  const withPersistedCluster = candidates.filter(
    c =>
      typeof c.details?.clusterCoordinates?.clusterId === 'number' &&
      c.details.clusterCoordinates.clusterId >= 0,
  );
  if (
    withPersistedCluster.length >= 2 &&
    withPersistedCluster.length >= Math.ceil(candidates.length * 0.5)
  ) {
    const rawToContiguous = new Map<number, number>();
    const genreToCluster = new Map<string, number>();

    for (const item of withPersistedCluster) {
      const rawId = item.details?.clusterCoordinates?.clusterId;
      if (typeof rawId !== 'number' || rawId < 0) {
        continue;
      }
      let mapped = rawToContiguous.get(rawId);
      if (mapped === undefined) {
        mapped = rawToContiguous.size;
        rawToContiguous.set(rawId, mapped);
      }
      clusterByBookId.set(item.id, mapped);
      const genreKey = item.book.primaryGenreLower?.trim();
      if (genreKey && !genreToCluster.has(genreKey)) {
        genreToCluster.set(genreKey, mapped);
      }
    }

    let nextClusterId = rawToContiguous.size;
    for (const item of candidates) {
      if (clusterByBookId.has(item.id)) {
        continue;
      }
      const genreKey = item.book.primaryGenreLower?.trim();
      const existingCluster = genreKey
        ? genreToCluster.get(genreKey)
        : undefined;
      if (existingCluster !== undefined) {
        clusterByBookId.set(item.id, existingCluster);
      } else {
        const assigned = nextClusterId;
        if (genreKey) {
          genreToCluster.set(genreKey, assigned);
        }
        clusterByBookId.set(item.id, assigned);
        nextClusterId = Math.min(nextClusterId + 1, 16);
      }
    }

    const distinctClusters = new Set(clusterByBookId.values()).size;
    return {
      clusterByBookId,
      totalClusters: distinctClusters,
      unitEmbeddingByBookId,
    };
  }

  // Strategy 2: Live K-Means++ over L2-normalized vector embeddings (>= 4 embedded books)
  const embeddedCandidates: CandidateBookRecord[] = [];
  const vectors: number[][] = [];
  for (const candidate of candidates) {
    const vector = unitEmbeddingByBookId.get(candidate.id);
    if (vector) {
      embeddedCandidates.push(candidate);
      vectors.push(vector);
    }
  }
  if (embeddedCandidates.length >= 4) {
    const targetK = Math.min(
      10,
      Math.max(2, Math.round(Math.sqrt(embeddedCandidates.length))),
    );
    const assignments = kmeans(vectors, targetK, 80, seed);
    const genreToCluster = new Map<string, number>();

    for (let i = 0; i < embeddedCandidates.length; i++) {
      const item = embeddedCandidates[i];
      const cid = assignments[i] ?? 0;
      clusterByBookId.set(item.id, cid);
      const genreKey = item.book.primaryGenreLower?.trim();
      if (genreKey && !genreToCluster.has(genreKey)) {
        genreToCluster.set(genreKey, cid);
      }
    }

    let fallbackCluster = targetK;
    for (const item of candidates) {
      if (clusterByBookId.has(item.id)) {
        continue;
      }
      const genreKey = item.book.primaryGenreLower?.trim();
      const existingCluster = genreKey
        ? genreToCluster.get(genreKey)
        : undefined;
      if (existingCluster !== undefined) {
        clusterByBookId.set(item.id, existingCluster);
      } else {
        const cid = fallbackCluster % Math.max(targetK + 2, 12);
        if (genreKey) {
          genreToCluster.set(genreKey, cid);
        }
        clusterByBookId.set(item.id, cid);
        fallbackCluster++;
      }
    }

    const distinctClusters = new Set(clusterByBookId.values()).size;
    return {
      clusterByBookId,
      totalClusters: distinctClusters,
      unitEmbeddingByBookId,
    };
  }

  // Strategy 3: Genre & Author taxonomic stratification
  const stratumMap = new Map<string, number>();
  for (const item of candidates) {
    const key =
      item.book.primaryGenreLower?.trim() ||
      item.book.primaryGenre?.trim().toLowerCase() ||
      item.book.author?.trim().toLowerCase() ||
      'general';
    let cid = stratumMap.get(key);
    if (cid === undefined) {
      cid = stratumMap.size;
      stratumMap.set(key, cid);
    }
    clusterByBookId.set(item.id, cid);
  }

  return {
    clusterByBookId,
    totalClusters: stratumMap.size,
    unitEmbeddingByBookId,
  };
}

export function deterministicShuffle<Item>(
  items: readonly Item[],
  rng: () => number,
): Item[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function toHeroShowcaseItem(
  candidate: CandidateBookRecord,
  clusterId?: number,
): HeroShowcaseItem {
  const author = candidate.book.author?.trim();
  const publishedDate = candidate.book.publishedDate?.trim();
  const spineImageUrl = candidate.book.spineImageUrl?.trim();
  const pageCount = candidate.book.pageCount;
  const item: HeroShowcaseItem = {
    bookId: candidate.id,
    title: (candidate.book.title || 'Untitled').trim().slice(0, 300),
    coverUrl: candidate.upgradedCoverUrl,
    ...(spineImageUrl ? {spineImageUrl} : {}),
    ...(typeof pageCount === 'number' &&
    Number.isInteger(pageCount) &&
    pageCount >= 1
      ? {pageCount}
      : {}),
    accentHex: deriveBookAccentHex(
      `${candidate.book.title || ''}:${author || ''}`,
      candidate.book.primaryGenre ?? undefined,
    ),
  };
  if (author) {
    item.author = author.slice(0, 200);
  }
  if (publishedDate) {
    item.publishedDate = publishedDate.slice(0, 40);
  }
  if (clusterId !== undefined && clusterId >= 0) {
    item.clusterId = clusterId;
  }
  return item;
}

export async function fetchBookDetailsMap(
  libRef: FirebaseFirestore.DocumentReference,
  bookIds: string[],
  libraryId: string,
): Promise<Map<string, StoredBookDetailsDoc>> {
  const detailsMap = new Map<string, StoredBookDetailsDoc>();
  if (bookIds.length === 0) {
    return detailsMap;
  }

  const db = getAdminDb();
  const detailsCol = libRef.collection('bookDetails');
  const chunkSize = 100;

  const slices: string[][] = [];
  for (let start = 0; start < bookIds.length; start += chunkSize) {
    slices.push(bookIds.slice(start, start + chunkSize));
  }
  const snapBatches = await Promise.all(
    slices.map(slice =>
      db.getAll(...slice.map(id => detailsCol.doc(id)), {
        fieldMask: ['clusterCoordinates', 'embedding'],
      }),
    ),
  );
  for (const snaps of snapBatches) {
    for (const snap of snaps) {
      if (!snap.exists) {
        continue;
      }
      const raw = (snap.data() || {}) as Record<string, unknown>;
      const parsed = bookDetailsDocConverter.fromFirestore(
        snap.id,
        raw,
        `/libraries/${libraryId}/bookDetails/${snap.id}`,
      );
      detailsMap.set(snap.id, parsed);
    }
  }

  return detailsMap;
}

export function selectStratifiedCandidateSubset(
  allCandidates: CandidateBookRecord[],
  seed: number,
  maxCandidates = MAX_CURATION_CANDIDATES,
): CandidateBookRecord[] {
  if (allCandidates.length <= maxCandidates) {
    return allCandidates;
  }
  const rng = createSeededRng(seed);
  const byGenre = new Map<string, CandidateBookRecord[]>();
  for (const candidate of allCandidates) {
    const key = candidate.book.primaryGenreLower?.trim() || 'general';
    let list = byGenre.get(key);
    if (!list) {
      list = [];
      byGenre.set(key, list);
    }
    list.push(candidate);
  }

  const buckets = Array.from(byGenre.values()).map(list =>
    deterministicShuffle(list, rng),
  );
  const subset: CandidateBookRecord[] = [];
  let depth = 0;
  while (subset.length < maxCandidates) {
    let addedAny = false;
    for (const bucket of buckets) {
      if (depth < bucket.length) {
        subset.push(bucket[depth]);
        addedAny = true;
        if (subset.length >= maxCandidates) {
          break;
        }
      }
    }
    if (!addedAny) {
      break;
    }
    depth++;
  }
  return subset;
}
