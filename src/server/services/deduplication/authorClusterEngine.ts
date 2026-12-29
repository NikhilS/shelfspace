import {
  compareAuthorCredits,
  parseAuthorCredits,
  scoreAuthorSpellingQuality,
  selectRecommendedCanonicalAuthor,
  type AuthorMatchReason,
  type AuthorPairMatch,
} from '../../../lib/authorNormalization';
import type {
  AuthorDedupeCandidate,
  AuthorDedupeCluster,
  DedupeTier,
} from '../../../schemas/deduplication';
import type {StoredBookDoc} from '../../../types';
import {isAuthorClusterAllowed} from './allowedDuplicatesStore';
import {hashShortSignature} from './deduplicationReportCache';

interface AuthorVariantAccumulator {
  rawName: string;
  canonicalKey: string;
  primarySurnames: string[];
  bookIds: string[];
  hasAuthorBio: boolean;
  bioBookCount: number;
  sampleBooks: Array<{
    id: string;
    title: string;
    coverUrl?: string;
    primaryGenre?: string;
  }>;
}

interface AuthorVariantEdge {
  nameA: string;
  nameB: string;
  match: AuthorPairMatch;
}

function buildAuthorBlockingKeys(acc: AuthorVariantAccumulator): string[] {
  const keys = new Set<string>();
  if (acc.canonicalKey) {
    keys.add(`ck:${acc.canonicalKey}`);
  }
  for (const surname of acc.primarySurnames) {
    if (!surname) {
      continue;
    }
    keys.add(`sn:${surname}`);
    if (surname.length >= 4) {
      keys.add(`sp:${surname.slice(0, 4)}`);
      keys.add(`ss:${surname.slice(-4)}`);
    }
  }
  // Two-token swap bucket ("Liu Cixin" <-> "Cixin Liu")
  const parsed = parseAuthorCredits(acc.rawName);
  if (
    parsed.people.length === 1 &&
    parsed.people[0].givenTokens.length === 1 &&
    parsed.people[0].surnameTokens.length === 1
  ) {
    const pair = [
      parsed.people[0].givenTokens[0],
      parsed.people[0].surnameTokens[0],
    ].sort();
    keys.add(`sw:${pair.join('|')}`);
  }
  return Array.from(keys);
}

export interface DetectedAuthorClustersOutput {
  uniqueAuthors: number;
  deterministicClusters: AuthorDedupeCluster[];
  ambiguousClustersForAi: AuthorDedupeCluster[];
}

/**
 * Detects duplicate author spelling clusters across a library catalog using
 * multi-tier structural parsing, anti-false-positive vetoes, and complete-linkage clustering.
 */
export function detectAuthorClusters(params: {
  books: readonly StoredBookDoc[];
  allowedAuthorSets: ReadonlyArray<ReadonlySet<string>>;
}): DetectedAuthorClustersOutput {
  const {books, allowedAuthorSets} = params;
  const byRawName = new Map<string, AuthorVariantAccumulator>();

  for (const book of books) {
    const rawName = (book.author || '').trim();
    if (!rawName) {
      continue;
    }
    const parsed = parseAuthorCredits(rawName);
    if (parsed.isUnknown || !parsed.canonicalKey) {
      continue;
    }

    const bookHasBio = Boolean(
      book.bookDetailsMetadata?.hasAuthorBio ||
      book.enrichmentStatus?.authorBio === 'completed',
    );

    let acc = byRawName.get(rawName);
    if (!acc) {
      acc = {
        rawName,
        canonicalKey: parsed.canonicalKey,
        primarySurnames: parsed.people.map(p => p.primarySurname),
        bookIds: [],
        hasAuthorBio: false,
        bioBookCount: 0,
        sampleBooks: [],
      };
      byRawName.set(rawName, acc);
    }

    acc.bookIds.push(book.id);
    if (bookHasBio) {
      acc.hasAuthorBio = true;
      acc.bioBookCount++;
    }
    if (acc.sampleBooks.length < 4) {
      acc.sampleBooks.push({
        id: book.id,
        title: book.title,
        ...(book.coverUrl ? {coverUrl: book.coverUrl} : {}),
        ...(book.primaryGenre ? {primaryGenre: book.primaryGenre} : {}),
      });
    }
  }

  const variants = Array.from(byRawName.values());
  if (variants.length < 2) {
    return {
      uniqueAuthors: variants.length,
      deterministicClusters: [],
      ambiguousClustersForAi: [],
    };
  }

  // Blocking buckets keep candidate pair evaluation sub-10ms even on 5,000-book shelves
  const buckets = new Map<string, AuthorVariantAccumulator[]>();
  for (const acc of variants) {
    for (const bKey of buildAuthorBlockingKeys(acc)) {
      let bucket = buckets.get(bKey);
      if (!bucket) {
        bucket = [];
        buckets.set(bKey, bucket);
      }
      if (bucket.length < 80) {
        bucket.push(acc);
      }
    }
  }

  const pairKey = (a: string, b: string) =>
    a < b ? `${a}\0${b}` : `${b}\0${a}`;
  const evaluatedPairs = new Map<string, AuthorPairMatch | null>();
  const validEdges: AuthorVariantEdge[] = [];

  for (const bucket of buckets.values()) {
    if (bucket.length < 2) {
      continue;
    }
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        const a = bucket[i].rawName;
        const b = bucket[j].rawName;
        const pk = pairKey(a, b);
        if (evaluatedPairs.has(pk)) {
          continue;
        }
        const match = compareAuthorCredits(a, b);
        evaluatedPairs.set(pk, match);
        if (match) {
          validEdges.push({nameA: a, nameB: b, match});
        }
      }
    }
  }

  // Sort edges highest-confidence first for complete-linkage agglomerative clustering
  validEdges.sort(
    (e1, e2) =>
      e2.match.confidence - e1.match.confidence ||
      e1.match.tier - e2.match.tier ||
      e1.nameA.localeCompare(e2.nameA),
  );

  const edgeLookup = new Map<string, AuthorPairMatch>();
  for (const edge of validEdges) {
    edgeLookup.set(pairKey(edge.nameA, edge.nameB), edge.match);
  }

  const clusterByMember = new Map<string, Set<string>>();

  for (const edge of validEdges) {
    const cA = clusterByMember.get(edge.nameA);
    const cB = clusterByMember.get(edge.nameB);

    if (!cA && !cB) {
      const fresh = new Set<string>([edge.nameA, edge.nameB]);
      clusterByMember.set(edge.nameA, fresh);
      clusterByMember.set(edge.nameB, fresh);
      continue;
    }

    if (cA && cA === cB) {
      continue;
    }

    const membersA = cA ? Array.from(cA) : [edge.nameA];
    const membersB = cB ? Array.from(cB) : [edge.nameB];

    if (membersA.length + membersB.length > 25) {
      continue;
    }

    // Complete-linkage invariant: every pair across A x B must have a valid positive match!
    let allCompatible = true;
    for (const mA of membersA) {
      for (const mB of membersB) {
        const pk = pairKey(mA, mB);
        let match = edgeLookup.get(pk);
        if (!match && !evaluatedPairs.has(pk)) {
          const computed = compareAuthorCredits(mA, mB) ?? undefined;
          evaluatedPairs.set(pk, computed ?? null);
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
    for (const member of merged) {
      clusterByMember.set(member, merged);
    }
  }

  const uniqueClusterSets = new Set<Set<string>>(clusterByMember.values());
  const deterministicClusters: AuthorDedupeCluster[] = [];
  const ambiguousClustersForAi: AuthorDedupeCluster[] = [];

  for (const memberSet of uniqueClusterSets) {
    const memberNames = Array.from(memberSet);
    if (memberNames.length < 2) {
      continue;
    }

    if (isAuthorClusterAllowed(memberNames, allowedAuthorSets)) {
      continue;
    }

    let minConfidence = 99;
    let maxTier: DedupeTier = 1;
    let dominantReason: AuthorMatchReason = 'Initials & Punctuation';

    for (let i = 0; i < memberNames.length; i++) {
      for (let j = i + 1; j < memberNames.length; j++) {
        const m = edgeLookup.get(pairKey(memberNames[i], memberNames[j]));
        if (!m) {
          continue;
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

    const memberAccs = memberNames
      .map(n => byRawName.get(n))
      .filter((a): a is AuthorVariantAccumulator => Boolean(a))
      .sort(
        (a, b) =>
          scoreAuthorSpellingQuality(b.rawName, b.bookIds.length) -
            scoreAuthorSpellingQuality(a.rawName, a.bookIds.length) ||
          b.bookIds.length - a.bookIds.length ||
          a.rawName.localeCompare(b.rawName),
      );

    if (memberAccs.length < 2) {
      continue;
    }

    const {recommended, isSynthesized} = selectRecommendedCanonicalAuthor(
      memberAccs.map(a => ({
        rawName: a.rawName,
        bookCount: a.bookIds.length,
      })),
    );

    const totalBooks = memberAccs.reduce((sum, a) => sum + a.bookIds.length, 0);
    const alreadyCanonicalBooks =
      memberAccs.find(a => a.rawName === recommended)?.bookIds.length ?? 0;
    const booksToUpdateCount = totalBooks - alreadyCanonicalBooks;

    const anyHasBio = memberAccs.some(a => a.hasAuthorBio);
    const totalBooksWithBio = memberAccs.reduce(
      (sum, a) => sum + a.bioBookCount,
      0,
    );
    const bioRecipientCount = anyHasBio
      ? Math.max(0, totalBooks - totalBooksWithBio)
      : 0;
    const willPropagateAuthorBio = anyHasBio && bioRecipientCount > 0;

    const rescueSummary: string[] = [];
    if (willPropagateAuthorBio) {
      rescueSummary.push(
        `Shares Author Bio to ${bioRecipientCount} ${bioRecipientCount === 1 ? 'book' : 'books'}`,
      );
    }

    const candidates: AuthorDedupeCandidate[] = [];
    if (isSynthesized) {
      candidates.push({
        id: recommended,
        rawName: recommended,
        bookCount: 0,
        bookIds: [],
        hasAuthorBio: anyHasBio,
        isRecommended: true,
        isSynthesized: true,
        sampleBooks: memberAccs[0].sampleBooks.slice(0, 3),
      });
    }

    for (const acc of memberAccs) {
      candidates.push({
        id: acc.rawName,
        rawName: acc.rawName,
        bookCount: acc.bookIds.length,
        bookIds: acc.bookIds,
        hasAuthorBio: acc.hasAuthorBio,
        isRecommended: !isSynthesized && acc.rawName === recommended,
        isSynthesized: false,
        sampleBooks: acc.sampleBooks,
      });
    }

    const sortedSignatureParts = memberAccs
      .map(a => `${a.rawName}:${a.bookIds.length}`)
      .sort();
    const sigHash = hashShortSignature(
      `author:${sortedSignatureParts.join('|')}`,
    );
    const canonicalKey = memberAccs[0].canonicalKey;

    const cluster: AuthorDedupeCluster = {
      id: `author:${sigHash}`,
      kind: 'author',
      clusterSignature: `author:${sigHash}`,
      canonicalKey,
      confidence: minConfidence,
      tier: maxTier,
      reason: dominantReason,
      recommendedWinnerId: recommended,
      recommendedCanonical: recommended,
      isSynthesizedRecommendation: isSynthesized,
      isAutoResolvable: maxTier === 1 && minConfidence >= 98,
      totalBooks,
      booksToUpdateCount,
      willPropagateAuthorBio,
      bioRecipientCount,
      rescueSummary,
      candidates,
    };

    if (maxTier === 3 || minConfidence < 93) {
      ambiguousClustersForAi.push(cluster);
    } else {
      deterministicClusters.push(cluster);
    }
  }

  deterministicClusters.sort(
    (a, b) =>
      b.confidence - a.confidence ||
      b.totalBooks - a.totalBooks ||
      a.recommendedCanonical.localeCompare(b.recommendedCanonical),
  );
  ambiguousClustersForAi.sort(
    (a, b) => b.confidence - a.confidence || b.totalBooks - a.totalBooks,
  );

  return {
    uniqueAuthors: variants.length,
    deterministicClusters,
    ambiguousClustersForAi,
  };
}
