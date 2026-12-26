import {safeIdSchema} from '../../../schemas/common';
import {bookDetailsDocConverter} from '../book/bookPartitioner';
import {getAdminDb} from '../firebaseAdmin';

const DETAILS_BATCH_CHUNK_SIZE = 250;
const MAX_EMBEDDING_FETCH_TARGETS = 260;

export interface WeightedEmbeddingAnchor {
  title: string;
  embedding: readonly number[];
  weight: number;
  isRecentMomentum: boolean;
}

export interface SemanticEmbeddingMatch {
  blendedSimilarity: number;
  centroidSimilarity: number;
  bestAnchorSimilarity: number;
  bestAnchorTitle?: string;
}

/**
 * Computes L2-normalized cosine similarity between two equal-length vectors.
 */
export function cosineSimilarity(
  vecA: readonly number[],
  vecB: readonly number[],
): number {
  if (vecA.length === 0 || vecB.length === 0 || vecA.length !== vecB.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    const a = vecA[i];
    const b = vecB[i];
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  if (normA <= 0 || normB <= 0) {
    return 0;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Computes an L2-normalized weighted centroid vector across positive taste anchors.
 */
export function buildWeightedTasteCentroid(
  anchors: readonly WeightedEmbeddingAnchor[],
): number[] | null {
  if (anchors.length === 0) {
    return null;
  }
  const dimension = anchors[0].embedding.length;
  if (dimension === 0) {
    return null;
  }

  const sum = Array.from({length: dimension}, () => 0);
  let totalWeight = 0;

  for (const anchor of anchors) {
    if (anchor.embedding.length !== dimension || anchor.weight <= 0) {
      continue;
    }
    let norm = 0;
    for (let i = 0; i < dimension; i++) {
      norm += anchor.embedding[i] * anchor.embedding[i];
    }
    if (norm <= 0) {
      continue;
    }
    const invNorm = 1 / Math.sqrt(norm);
    for (let i = 0; i < dimension; i++) {
      sum[i] += anchor.embedding[i] * invNorm * anchor.weight;
    }
    totalWeight += anchor.weight;
  }

  if (totalWeight <= 0) {
    return null;
  }

  let centroidNorm = 0;
  for (let i = 0; i < dimension; i++) {
    centroidNorm += sum[i] * sum[i];
  }
  if (centroidNorm <= 0) {
    return null;
  }
  const invCentroidNorm = 1 / Math.sqrt(centroidNorm);
  for (let i = 0; i < dimension; i++) {
    sum[i] *= invCentroidNorm;
  }
  return sum;
}

/**
 * Scores a candidate book's embedding against the reader's weighted taste centroid
 * and individual anchor books to identify both overall vibe alignment and closest
 * kindred anchor title.
 */
export function scoreCandidateEmbedding(
  candidateEmbedding: readonly number[],
  centroid: readonly number[] | null,
  anchors: readonly WeightedEmbeddingAnchor[],
): SemanticEmbeddingMatch {
  const centroidSimilarity = centroid
    ? Math.max(0, cosineSimilarity(candidateEmbedding, centroid))
    : 0;

  let bestAnchorSimilarity = 0;
  let bestAnchorWeightedScore = 0;
  let bestAnchorTitle: string | undefined;

  for (const anchor of anchors) {
    const sim = cosineSimilarity(candidateEmbedding, anchor.embedding);
    if (sim <= 0) {
      continue;
    }
    const recencyTieBoost = anchor.isRecentMomentum ? 1.06 : 1.0;
    const weighted = sim * recencyTieBoost;
    if (weighted > bestAnchorWeightedScore) {
      bestAnchorWeightedScore = weighted;
      bestAnchorSimilarity = sim;
      bestAnchorTitle = anchor.title;
    }
  }

  const blendedSimilarity =
    centroidSimilarity > 0 && bestAnchorSimilarity > 0
      ? 0.55 * centroidSimilarity + 0.45 * bestAnchorSimilarity
      : Math.max(centroidSimilarity, bestAnchorSimilarity);

  return {
    blendedSimilarity,
    centroidSimilarity,
    bestAnchorSimilarity,
    ...(bestAnchorTitle ? {bestAnchorTitle} : {}),
  };
}

/**
 * Batch-fetches `bookDetails.embedding` vectors from Firestore via `db.getAll`
 * and strict `bookDetailsDocConverter` read validation. Returns a map keyed by
 * `${libraryId}::${bookId}`. Gracefully returns an empty map if unavailable.
 */
export async function fetchBookEmbeddingsMap(
  targets: ReadonlyArray<{libraryId: string; bookId: string}>,
): Promise<Map<string, number[]>> {
  const result = new Map<string, number[]>();
  if (targets.length === 0) {
    return result;
  }

  let db: ReturnType<typeof getAdminDb>;
  try {
    db = getAdminDb();
  } catch {
    return result;
  }

  const uniqueTargets: Array<{
    key: string;
    libraryId: string;
    bookId: string;
    ref: FirebaseFirestore.DocumentReference;
  }> = [];
  const seenKeys = new Set<string>();

  for (const target of targets) {
    if (uniqueTargets.length >= MAX_EMBEDDING_FETCH_TARGETS) {
      break;
    }
    if (
      !target.libraryId ||
      !target.bookId ||
      target.libraryId.startsWith('virtual_') ||
      !safeIdSchema.safeParse(target.libraryId).success ||
      !safeIdSchema.safeParse(target.bookId).success
    ) {
      continue;
    }
    const key = `${target.libraryId}::${target.bookId}`;
    if (seenKeys.has(key)) {
      continue;
    }
    seenKeys.add(key);
    uniqueTargets.push({
      key,
      libraryId: target.libraryId,
      bookId: target.bookId,
      ref: db
        .collection('libraries')
        .doc(target.libraryId)
        .collection('bookDetails')
        .doc(target.bookId),
    });
  }

  if (uniqueTargets.length === 0) {
    return result;
  }

  try {
    const slices: Array<typeof uniqueTargets> = [];
    for (let i = 0; i < uniqueTargets.length; i += DETAILS_BATCH_CHUNK_SIZE) {
      slices.push(uniqueTargets.slice(i, i + DETAILS_BATCH_CHUNK_SIZE));
    }
    const snapBatches = await Promise.all(
      slices.map(slice =>
        db.getAll(...slice.map(entry => entry.ref), {
          fieldMask: ['embedding'],
        }),
      ),
    );
    for (let batchIdx = 0; batchIdx < slices.length; batchIdx++) {
      const slice = slices[batchIdx];
      const snaps = snapBatches[batchIdx];
      for (let idx = 0; idx < snaps.length; idx++) {
        const snap = snaps[idx];
        const entry = slice[idx];
        if (!snap?.exists) {
          continue;
        }
        const parsed = bookDetailsDocConverter.fromFirestore(
          snap.id || entry.bookId,
          snap.data() || {},
          `/libraries/${entry.libraryId}/bookDetails/${entry.bookId}`,
        );
        if (Array.isArray(parsed.embedding) && parsed.embedding.length > 0) {
          result.set(entry.key, parsed.embedding);
        }
      }
    }
  } catch {
    // Non-fatal: semantic embeddings are an additive boost on top of metadata scoring
  }

  return result;
}
