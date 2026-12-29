import {
  areAuthorsCompatibleForBookDedupe,
  computeAuthorCanonicalKey,
} from '../../../lib/authorNormalization';
import {
  computeBookDedupeKey,
  diceCoefficient,
  extractIsbn9Stem,
  extractWorkVolumeSignature,
  hasConflictingVolumeOrEditionSignature,
  normalizeIsbnForDedupe,
  normalizeTitleForDedupe,
  type WorkVolumeSignature,
} from '../../../lib/catalogNormalization';
import type {
  BookDedupeCandidate,
  BookDedupeCluster,
  BookMatchReason,
  DedupeTier,
} from '../../../schemas/deduplication';
import type {
  ReadingStatusValue,
  StoredBookDoc,
  UserReadingState,
} from '../../../types';
import {isBookClusterAllowed} from './allowedDuplicatesStore';
import {hashShortSignature} from './deduplicationReportCache';

interface IndexedCatalogBook {
  book: StoredBookDoc;
  cleanIsbn: string;
  isbnStem: string;
  fullTitle: string;
  coreTitle: string;
  authorKey: string;
  dedupeKey: string;
  format: 'physical' | 'digital';
  volumeSig: WorkVolumeSignature;
  readingStatus?: ReadingStatusValue;
  userRating?: number;
}

interface BookPairEdge {
  idA: string;
  idB: string;
  confidence: number;
  tier: DedupeTier;
  reason: BookMatchReason;
  isCrossFormat: boolean;
}

const READING_STATUS_RANK: Record<string, number> = {
  finished: 4,
  reading: 3,
  abandoned: 2,
  want_to_read: 1,
  unset: 0,
};

export function getReadingStatusPrecedence(status?: string | null): number {
  if (!status) {
    return 0;
  }
  return READING_STATUS_RANK[status] ?? 0;
}

export function cosineSimilarity(
  vecA?: readonly number[] | null,
  vecB?: readonly number[] | null,
): number | null {
  if (!vecA || !vecB || vecA.length === 0 || vecA.length !== vecB.length) {
    return null;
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
    return null;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function buildBookFuzzyBlockingKeys(item: IndexedCatalogBook): string[] {
  const keys = new Set<string>();
  if (item.authorKey) {
    keys.add(`ak:${item.authorKey}`);
    const authorWords = item.authorKey.split(/\s+/).filter(w => w.length >= 3);
    for (const w of authorWords.slice(-2)) {
      keys.add(`aw:${w.slice(0, 5)}`);
    }
  }
  const titleCompact = item.coreTitle.replace(/\s+/g, '');
  if (titleCompact.length >= 4) {
    keys.add(`tp:${titleCompact.slice(0, 5)}`);
  }
  const titleWords = item.coreTitle
    .split(/\s+/)
    .filter(w => w.length >= 4)
    .slice(0, 3);
  for (const w of titleWords) {
    keys.add(`tw:${w.slice(0, 5)}`);
  }
  return Array.from(keys);
}

function evaluateBookPair(
  a: IndexedCatalogBook,
  b: IndexedCatalogBook,
  embeddingsByBookId?: ReadonlyMap<string, readonly number[]>,
): Omit<BookPairEdge, 'idA' | 'idB'> | null {
  const isCrossFormat = a.format !== b.format;

  // 1. Exact ISBN-10/13 or 9-digit ISBN stem match
  const exactIsbn =
    a.cleanIsbn.length >= 10 &&
    b.cleanIsbn.length >= 10 &&
    a.cleanIsbn === b.cleanIsbn;
  const exactIsbnStem =
    !exactIsbn &&
    a.isbnStem.length === 9 &&
    b.isbnStem.length === 9 &&
    a.isbnStem === b.isbnStem;

  if (exactIsbn || exactIsbnStem) {
    if (isCrossFormat) {
      return {
        confidence: exactIsbn ? 97 : 95,
        tier: 2,
        reason: 'Cross-Format Edition',
        isCrossFormat: true,
      };
    }
    return {
      confidence: exactIsbn ? 100 : 99,
      tier: 1,
      reason: 'Exact ISBN',
      isCrossFormat: false,
    };
  }

  // 2. Hard Veto: Conflicting volume numbers ("Jeeves Omnibus #2" vs "#3"), single vs box set, or companion study guide
  if (hasConflictingVolumeOrEditionSignature(a.volumeSig, b.volumeSig)) {
    return null;
  }

  // 3. Author compatibility check (shared with the Author Deduplication Engine!)
  const authorCheck = areAuthorsCompatibleForBookDedupe(
    a.book.author,
    b.book.author,
  );
  if (!authorCheck.compatible) {
    return null;
  }

  if (!a.coreTitle || !b.coreTitle) {
    return null;
  }

  // 4. Exact Title & Author (including across author initial/punctuation variants like "PG Wodehouse" & "P. G. Wodehouse")
  const exactFullTitle = a.fullTitle.length > 0 && a.fullTitle === b.fullTitle;
  const exactCoreTitle =
    a.coreTitle.length >= 3 &&
    a.coreTitle === b.coreTitle &&
    !authorCheck.isUnknownBoth;

  if ((exactFullTitle || exactCoreTitle) && authorCheck.confidence >= 95) {
    if (isCrossFormat) {
      return {
        confidence: exactFullTitle ? 95 : 93,
        tier: 2,
        reason: 'Cross-Format Edition',
        isCrossFormat: true,
      };
    }
    return {
      confidence: exactFullTitle ? 98 : 96,
      tier: 1,
      reason: 'Exact Title & Author',
      isCrossFormat: false,
    };
  }

  // 5. Fuzzy Title / Subtitle variation (only when authors are compatible)
  if (authorCheck.isUnknownBoth && !exactFullTitle) {
    return null;
  }

  const coreSim = diceCoefficient(a.coreTitle, b.coreTitle);
  const fullSim = diceCoefficient(a.fullTitle, b.fullTitle);
  const [shorterFull, longerFull] =
    a.fullTitle.length <= b.fullTitle.length
      ? [a.fullTitle, b.fullTitle]
      : [b.fullTitle, a.fullTitle];
  const isCleanSubtitlePrefix =
    shorterFull.length >= 5 && longerFull.startsWith(`${shorterFull} `);

  const titleScore = Math.max(
    coreSim,
    fullSim,
    isCleanSubtitlePrefix ? 0.92 : 0,
  );

  if (titleScore < 0.87) {
    return null;
  }

  // Optional server-only vector embedding check on borderline fuzzy pairs
  const vecA = embeddingsByBookId?.get(a.book.id);
  const vecB = embeddingsByBookId?.get(b.book.id);
  const embCosine = cosineSimilarity(vecA, vecB);
  if (embCosine !== null && embCosine < 0.72) {
    return null;
  }

  const rawConf = Math.round(
    titleScore * 65 +
      (authorCheck.confidence / 100) * 28 +
      (embCosine !== null && embCosine >= 0.92 ? 4 : 0),
  );
  const confidence = Math.min(94, Math.max(85, rawConf));

  return {
    confidence,
    tier: 3,
    reason: 'Fuzzy Title/Subtitle Match',
    isCrossFormat,
  };
}

function scoreBookSurvivorRichness(item: IndexedCatalogBook): number {
  const {book} = item;
  let score = 0;

  score += getReadingStatusPrecedence(item.readingStatus) * 18;
  if (typeof item.userRating === 'number' && item.userRating > 0) {
    score += 12;
  }
  if (item.cleanIsbn.length === 13) {
    score += 16;
  } else if (item.cleanIsbn.length === 10) {
    score += 12;
  }
  if (book.coverUrl) {
    score += 15;
  }
  if (
    book.bookDetailsMetadata?.hasSynopsis ||
    book.enrichmentStatus?.synopsis === 'completed'
  ) {
    score += 12;
  }
  if (
    book.bookDetailsMetadata?.hasAuthorBio ||
    book.enrichmentStatus?.authorBio === 'completed'
  ) {
    score += 8;
  }
  if (book.geoMetadata) {
    score += 8;
  }
  if (book.temporalMetadata) {
    score += 6;
  }
  if (book.primaryGenre) {
    score += 6;
  }
  if (book.series) {
    score += 5;
  }
  if (typeof book.pageCount === 'number' && book.pageCount > 0) {
    score += 4;
  }
  if (book.publishedDate) {
    score += 3;
  }
  return score;
}

function computeBookRescueSummary(
  winner: IndexedCatalogBook,
  others: readonly IndexedCatalogBook[],
): string[] {
  const rescuedFields: string[] = [];

  if (!winner.cleanIsbn && others.some(o => o.cleanIsbn.length >= 10)) {
    rescuedFields.push('ISBN');
  }
  if (!winner.book.coverUrl && others.some(o => Boolean(o.book.coverUrl))) {
    rescuedFields.push('Cover Art');
  }
  const winnerHasSynopsis = Boolean(
    winner.book.bookDetailsMetadata?.hasSynopsis ||
    winner.book.enrichmentStatus?.synopsis === 'completed',
  );
  if (
    !winnerHasSynopsis &&
    others.some(o =>
      Boolean(
        o.book.bookDetailsMetadata?.hasSynopsis ||
        o.book.enrichmentStatus?.synopsis === 'completed',
      ),
    )
  ) {
    rescuedFields.push('Summary');
  }
  if (
    !winner.book.pageCount &&
    others.some(
      o => typeof o.book.pageCount === 'number' && o.book.pageCount > 0,
    )
  ) {
    rescuedFields.push('Page Count');
  }
  if (
    !winner.book.geoMetadata &&
    others.some(o => Boolean(o.book.geoMetadata))
  ) {
    rescuedFields.push('Story Map');
  }
  if (
    !winner.book.temporalMetadata &&
    others.some(o => Boolean(o.book.temporalMetadata))
  ) {
    rescuedFields.push('Timeline');
  }
  if (!winner.book.series && others.some(o => Boolean(o.book.series))) {
    rescuedFields.push('Series');
  }

  const summaries: string[] = [];
  if (rescuedFields.length > 0) {
    summaries.push(`Rescues ${rescuedFields.slice(0, 3).join(', ')}`);
  }

  const anyReadingProgress = [winner, ...others].some(
    c =>
      getReadingStatusPrecedence(c.readingStatus) > 0 ||
      typeof c.userRating === 'number',
  );
  if (anyReadingProgress) {
    summaries.push('Preserves reading history & reviews');
  }

  return summaries;
}

export interface DetectedBookClustersOutput {
  deterministicClusters: BookDedupeCluster[];
  ambiguousClustersForAi: BookDedupeCluster[];
}

/**
 * Detects duplicate book clusters across a library catalog using shared canonical author
 * equivalence, volume/omnibus hard vetoes, cross-format tagging, and complete-linkage clustering.
 */
export function detectBookClusters(params: {
  books: readonly StoredBookDoc[];
  allowedBookSets: ReadonlyArray<ReadonlySet<string>>;
  readingStatesByBookId?: ReadonlyMap<string, Partial<UserReadingState>>;
  embeddingsByBookId?: ReadonlyMap<string, readonly number[]>;
}): DetectedBookClustersOutput {
  const {books, allowedBookSets, readingStatesByBookId, embeddingsByBookId} =
    params;

  if (books.length < 2) {
    return {deterministicClusters: [], ambiguousClustersForAi: []};
  }

  const indexed: IndexedCatalogBook[] = books.map(book => {
    const cleanIsbn = book.cleanIsbn || normalizeIsbnForDedupe(book.isbn || '');
    const state = readingStatesByBookId?.get(book.id);
    return {
      book,
      cleanIsbn,
      isbnStem: extractIsbn9Stem(cleanIsbn),
      fullTitle: normalizeTitleForDedupe(book.title, false),
      coreTitle: normalizeTitleForDedupe(book.title, true),
      authorKey: book.authorKey || computeAuthorCanonicalKey(book.author),
      dedupeKey:
        book.dedupeKey || computeBookDedupeKey(book.title, book.author),
      format: book.format === 'digital' ? 'digital' : 'physical',
      volumeSig: extractWorkVolumeSignature(
        book.title,
        book.series ?? undefined,
      ),
      readingStatus:
        state?.status && state.status !== 'unset' ? state.status : undefined,
      userRating: typeof state?.rating === 'number' ? state.rating : undefined,
    };
  });

  const byId = new Map<string, IndexedCatalogBook>(
    indexed.map(item => [item.book.id, item]),
  );

  // Blocking buckets: ISBN, ISBN-9 stem, dedupeKey, and bounded fuzzy tokens
  const buckets = new Map<string, IndexedCatalogBook[]>();
  const addBucket = (key: string, item: IndexedCatalogBook, cap = 80) => {
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    if (list.length < cap) {
      list.push(item);
    }
  };

  for (const item of indexed) {
    if (item.cleanIsbn.length >= 10) {
      addBucket(`isbn:${item.cleanIsbn}`, item, 200);
    }
    if (item.isbnStem.length === 9) {
      addBucket(`stem:${item.isbnStem}`, item, 200);
    }
    if (item.dedupeKey) {
      addBucket(`dk:${item.dedupeKey}`, item, 200);
    }
    for (const fk of buildBookFuzzyBlockingKeys(item)) {
      addBucket(`fz:${fk}`, item, 75);
    }
  }

  const pairKey = (a: string, b: string) =>
    a < b ? `${a}\0${b}` : `${b}\0${a}`;
  const evaluated = new Map<string, Omit<BookPairEdge, 'idA' | 'idB'> | null>();
  const validEdges: BookPairEdge[] = [];

  for (const bucket of buckets.values()) {
    if (bucket.length < 2) {
      continue;
    }
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        const a = bucket[i];
        const b = bucket[j];
        if (a.book.id === b.book.id) {
          continue;
        }
        const pk = pairKey(a.book.id, b.book.id);
        if (evaluated.has(pk)) {
          continue;
        }
        const res = evaluateBookPair(a, b, embeddingsByBookId);
        evaluated.set(pk, res);
        if (res) {
          validEdges.push({
            idA: a.book.id,
            idB: b.book.id,
            ...res,
          });
        }
      }
    }
  }

  validEdges.sort(
    (e1, e2) =>
      e2.confidence - e1.confidence ||
      e1.tier - e2.tier ||
      e1.idA.localeCompare(e2.idA),
  );

  const edgeLookup = new Map<string, Omit<BookPairEdge, 'idA' | 'idB'>>();
  for (const e of validEdges) {
    edgeLookup.set(pairKey(e.idA, e.idB), e);
  }

  // Complete-linkage clustering prevents transitive A~B~C~D snowballs
  const clusterByBookId = new Map<string, Set<string>>();

  for (const edge of validEdges) {
    const cA = clusterByBookId.get(edge.idA);
    const cB = clusterByBookId.get(edge.idB);

    if (!cA && !cB) {
      const fresh = new Set<string>([edge.idA, edge.idB]);
      clusterByBookId.set(edge.idA, fresh);
      clusterByBookId.set(edge.idB, fresh);
      continue;
    }
    if (cA && cA === cB) {
      continue;
    }

    const membersA = cA ? Array.from(cA) : [edge.idA];
    const membersB = cB ? Array.from(cB) : [edge.idB];

    if (membersA.length + membersB.length > 20) {
      continue;
    }

    let allCompatible = true;
    for (const idA of membersA) {
      for (const idB of membersB) {
        const pk = pairKey(idA, idB);
        let match = edgeLookup.get(pk);
        if (!match && !evaluated.has(pk)) {
          const itemA = byId.get(idA);
          const itemB = byId.get(idB);
          const computed =
            itemA && itemB
              ? evaluateBookPair(itemA, itemB, embeddingsByBookId)
              : null;
          evaluated.set(pk, computed);
          if (computed) {
            edgeLookup.set(pk, computed);
            match = computed;
          }
        }
        if (!match) {
          allCompatible = false;
          break;
        }
      }
      if (!allCompatible) {
        break;
      }
    }

    if (!allCompatible) {
      continue;
    }

    const merged = new Set<string>([...membersA, ...membersB]);
    for (const id of merged) {
      clusterByBookId.set(id, merged);
    }
  }

  const uniqueSets = new Set<Set<string>>(clusterByBookId.values());
  const deterministicClusters: BookDedupeCluster[] = [];
  const ambiguousClustersForAi: BookDedupeCluster[] = [];

  for (const memberSet of uniqueSets) {
    const memberIds = Array.from(memberSet);
    if (memberIds.length < 2) {
      continue;
    }

    if (isBookClusterAllowed(memberIds, allowedBookSets)) {
      continue;
    }

    let minConfidence = 100;
    let maxTier: DedupeTier = 1;
    let dominantReason: BookMatchReason = 'Exact ISBN';
    let hasCrossFormat = false;

    for (let i = 0; i < memberIds.length; i++) {
      for (let j = i + 1; j < memberIds.length; j++) {
        const m = edgeLookup.get(pairKey(memberIds[i], memberIds[j]));
        if (!m) {
          continue;
        }
        if (m.isCrossFormat) {
          hasCrossFormat = true;
        }
        if (m.tier > maxTier) {
          maxTier = m.tier;
          dominantReason = m.reason;
        } else if (m.tier === maxTier && m.confidence <= minConfidence) {
          dominantReason = m.reason;
        }
        if (m.confidence < minConfidence) {
          minConfidence = m.confidence;
        }
      }
    }

    const memberItems = memberIds
      .map(id => byId.get(id))
      .filter((x): x is IndexedCatalogBook => Boolean(x))
      .sort(
        (a, b) =>
          scoreBookSurvivorRichness(b) - scoreBookSurvivorRichness(a) ||
          a.book.id.localeCompare(b.book.id),
      );

    if (memberItems.length < 2) {
      continue;
    }

    const winner = memberItems[0];
    const others = memberItems.slice(1);
    const rescueSummary = computeBookRescueSummary(winner, others);

    const candidates: BookDedupeCandidate[] = memberItems.map((item, idx) => ({
      id: item.book.id,
      title: item.book.title,
      author: item.book.author,
      ...(item.book.isbn ? {isbn: item.book.isbn} : {}),
      ...(item.book.publishedDate
        ? {publishedDate: item.book.publishedDate}
        : {}),
      ...(typeof item.book.pageCount === 'number' && item.book.pageCount > 0
        ? {pageCount: item.book.pageCount}
        : {}),
      format: item.format,
      ...(item.book.series ? {series: item.book.series} : {}),
      ...(item.book.primaryGenre ? {primaryGenre: item.book.primaryGenre} : {}),
      ...(item.book.subgenres && item.book.subgenres.length > 0
        ? {subgenres: item.book.subgenres}
        : {}),
      ...(item.book.coverUrl ? {coverUrl: item.book.coverUrl} : {}),
      ...(item.book.addedAt ? {addedAt: item.book.addedAt} : {}),
      ...(item.readingStatus ? {readingStatus: item.readingStatus} : {}),
      ...(typeof item.userRating === 'number'
        ? {userRating: item.userRating}
        : {}),
      hasCover: Boolean(item.book.coverUrl),
      hasSynopsis: Boolean(
        item.book.bookDetailsMetadata?.hasSynopsis ||
        item.book.enrichmentStatus?.synopsis === 'completed',
      ),
      hasAuthorBio: Boolean(
        item.book.bookDetailsMetadata?.hasAuthorBio ||
        item.book.enrichmentStatus?.authorBio === 'completed',
      ),
      hasGeo: Boolean(item.book.geoMetadata),
      hasTemporal: Boolean(item.book.temporalMetadata),
      isRecommended: idx === 0,
    }));

    const sigParts = memberItems
      .map(
        i =>
          `${i.book.id}:${i.cleanIsbn}:${i.fullTitle}:${i.authorKey}:${i.format}`,
      )
      .sort();
    const sigHash = hashShortSignature(`book:${sigParts.join('|')}`);

    const cluster: BookDedupeCluster = {
      id: `book:${sigHash}`,
      kind: 'book',
      clusterSignature: `book:${sigHash}`,
      confidence: minConfidence,
      tier: maxTier,
      reason: dominantReason,
      isCrossFormat: hasCrossFormat,
      recommendedWinnerId: winner.book.id,
      isAutoResolvable: !hasCrossFormat && maxTier === 1 && minConfidence >= 98,
      rescueSummary,
      candidates,
    };

    if (maxTier === 3 || dominantReason === 'Fuzzy Title/Subtitle Match') {
      ambiguousClustersForAi.push(cluster);
    } else {
      deterministicClusters.push(cluster);
    }
  }

  deterministicClusters.sort(
    (a, b) =>
      b.confidence - a.confidence ||
      b.candidates.length - a.candidates.length ||
      a.candidates[0].title.localeCompare(b.candidates[0].title),
  );
  ambiguousClustersForAi.sort(
    (a, b) =>
      b.confidence - a.confidence || b.candidates.length - a.candidates.length,
  );

  return {deterministicClusters, ambiguousClustersForAi};
}
