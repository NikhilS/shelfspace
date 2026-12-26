import {FieldValue} from 'firebase-admin/firestore';
import {TRPCError} from '@trpc/server';
import {createSeededRng} from '../../../lib/clustering';
import {validateFirestoreWritePayload} from '../../../schemas/common';
import {
  storedLibraryDocSchema,
  type HeroShowcaseItem,
  type LibraryHeroConfig,
  type LibraryHeroStyle,
} from '../../../schemas/library';
import {BOOK_HERO_PROJECTION_FIELDS, bookDocConverter} from '../book';
import {formatFirestoreAdminError, getAdminDb} from '../firebaseAdmin';
import {
  assignSemanticClusters,
  type CandidateBookRecord,
  cosineSimilarityUnit,
  deterministicShuffle,
  fetchBookDetailsMap,
  normalizeUnitVector,
  selectStratifiedCandidateSubset,
  toHeroShowcaseItem,
} from './heroClusterSampler';
import {
  type CoverQualityVerifier,
  getTargetHeroItemCount,
  hashStringToSeed,
  isSyntacticallyPlausibleCoverUrl,
  MAX_CURATION_CANDIDATES,
  MAX_MOSAIC_CURATION_CANDIDATES,
  MAX_MOSAIC_VERIFICATION_PROBES,
  MAX_SPINE_CURATION_CANDIDATES,
  MAX_SPINE_VERIFICATION_PROBES,
  MAX_VERIFICATION_PROBES,
  SUBTLE_EVOLUTION_PROBABILITY,
  upgradeCatalogCoverUrl,
  VERIFICATION_CONCURRENCY,
  verifyHighQualityCoverUrl,
} from './heroCoverVerifier';
import {parseAndSelfHealLibrarySnapshot} from './libraryCrudService';
import {libraryMetadataCache} from './libraryMetadataCache';
import {uploadImage} from './libraryShelfCareService';
import {serverLogger} from '../../logging/logger';

export interface CurateLibraryHeroOptions {
  style?: LibraryHeroStyle;
  reshuffle?: boolean;
  seed?: number;
  coverVerifier?: CoverQualityVerifier;
}

export interface CurateLibraryHeroResult {
  heroConfig: LibraryHeroConfig | null;
  heroImageUrl: string | null;
  sampledThemes: string[];
}

export interface EvolveLibraryHeroOptions {
  rng?: () => number;
  coverVerifier?: CoverQualityVerifier;
}

export interface HealLibraryHeroOptions {
  coverVerifier?: CoverQualityVerifier;
}

export interface ScheduleHeroEvolutionOptions {
  forceInTests?: boolean;
}

export type HeroEvolutionTask =
  | {kind: 'added'; libraryId: string; bookIds: string[]}
  | {kind: 'removed'; libraryId: string; bookIds: string[]}
  | {kind: 'curate'; libraryId: string};

export interface GenerateAndSaveAiHeroOptions {
  sampledThemes?: string[];
  style?: LibraryHeroStyle;
  prefetchedLibraryData?: Record<string, unknown>;
}

export interface GenerateAndSaveAiHeroResult {
  heroImageUrl: string;
  heroConfig: LibraryHeroConfig;
}

/**
 * Collapses the 3-hop AI hero illustration waterfall (Gemini image generation ->
 * client base64 download -> client Storage upload -> library.update) into a single
 * server-side transaction with zero base64 client bounce.
 */
export async function generateAndSaveAiHero(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  options?: GenerateAndSaveAiHeroOptions,
): Promise<GenerateAndSaveAiHeroResult> {
  if (libraryId.startsWith('virtual_')) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message:
        'AI hero sanctuary painting is only supported for standard libraries.',
    });
  }

  const db = getAdminDb();
  const libRef = db.collection('libraries').doc(libraryId);

  let rawLibData = options?.prefetchedLibraryData;
  if (!rawLibData) {
    const libSnap = await libRef.get();
    if (!libSnap.exists) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: `Library '${libraryId}' not found`,
      });
    }
    rawLibData = libSnap.data() ?? {};
  }

  const storedLib = parseAndSelfHealLibrarySnapshot(
    libraryId,
    rawLibData,
    userId,
  );
  const {generateLibraryHeroImage} = await import('../gemini');
  const dataUri = await generateLibraryHeroImage(
    storedLib.name || 'Personal Library',
    options?.sampledThemes,
  );
  if (!dataUri) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Failed to generate a new hero illustration.',
    });
  }

  const storagePath = `libraries/${libraryId}/hero.png`;
  const {url: storageUrl} = await uploadImage(
    userId,
    userEmail,
    libraryId,
    storagePath,
    dataUri,
    {skipAccessCheck: true},
  );

  const existingConfig = storedLib.heroConfig ?? null;
  const nextConfig: LibraryHeroConfig = {
    style: options?.style ?? 'ai_illustration',
    items: existingConfig?.items ?? [],
    ...(existingConfig?.totalClusters !== undefined
      ? {totalClusters: existingConfig.totalClusters}
      : {}),
    seed: existingConfig?.seed ?? hashStringToSeed(libraryId),
    updatedAt: new Date().toISOString(),
  };

  const writePayload = {
    heroImageUrl: storageUrl,
    heroConfig: nextConfig,
    updatedAt: FieldValue.serverTimestamp(),
  };
  validateFirestoreWritePayload(
    storedLibraryDocSchema.partial(),
    writePayload,
    {
      entity: 'StoredLibraryDoc',
      documentPath: `/libraries/${libraryId}`,
      operation: 'update',
    },
  );
  await libRef.update(writePayload);
  libraryMetadataCache.invalidate(libraryId);

  return {
    heroImageUrl: storageUrl,
    heroConfig: nextConfig,
  };
}

/**
 * Curates a semantically diverse, high-quality cover showcase for a library hero banner.
 * Uses embedding clusters (or genre strata when embeddings are absent), verifies image headers
 * and dimensions, and persists `heroConfig` onto `/libraries/{libraryId}`.
 */
export async function curateLibraryHero(
  libraryId: string,
  options?: CurateLibraryHeroOptions,
): Promise<CurateLibraryHeroResult> {
  if (libraryId.startsWith('virtual_')) {
    return {heroConfig: null, heroImageUrl: null, sampledThemes: []};
  }

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(libraryId);
    const libSnap = await libRef.get();

    if (!libSnap.exists) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: `Library '${libraryId}' not found`,
      });
    }

    const storedLib = parseAndSelfHealLibrarySnapshot(
      libraryId,
      libSnap.data() ?? {},
    );

    const existingConfig = storedLib.heroConfig ?? null;
    const targetStyle: LibraryHeroStyle =
      options?.style ?? existingConfig?.style ?? 'vitsoe_rail';
    const targetItemCount = getTargetHeroItemCount(targetStyle);
    const maxCandidates =
      targetStyle === 'cover_mosaic'
        ? MAX_MOSAIC_CURATION_CANDIDATES
        : targetStyle === 'collector_spines'
          ? MAX_SPINE_CURATION_CANDIDATES
          : MAX_CURATION_CANDIDATES;
    const maxProbes =
      targetStyle === 'cover_mosaic'
        ? MAX_MOSAIC_VERIFICATION_PROBES
        : targetStyle === 'collector_spines'
          ? MAX_SPINE_VERIFICATION_PROBES
          : MAX_VERIFICATION_PROBES;

    const baseSeed = existingConfig?.seed ?? hashStringToSeed(libraryId);
    const seed =
      options?.seed !== undefined
        ? options.seed
        : options?.reshuffle
          ? targetStyle === 'archival_illustration'
            ? (baseSeed + 1) % 2147483647 || 1
            : (baseSeed + 7919 + (Date.now() % 99991)) % 2147483647 || 1
          : baseSeed;

    // Fast path for Studio Line Illustration: preserves existing curated items while
    // switching style / advancing the panoramic scene seed with zero external cover probes.
    if (targetStyle === 'archival_illustration') {
      const nowIso = new Date().toISOString();
      const heroConfig: LibraryHeroConfig = {
        style: 'archival_illustration',
        items: existingConfig?.items ?? [],
        ...(existingConfig?.totalClusters !== undefined
          ? {totalClusters: existingConfig.totalClusters}
          : {}),
        seed,
        updatedAt: nowIso,
      };

      const writePayload = {
        heroConfig,
        updatedAt: FieldValue.serverTimestamp(),
      };
      validateFirestoreWritePayload(
        storedLibraryDocSchema.partial(),
        writePayload,
        {
          entity: 'StoredLibraryDoc',
          documentPath: `/libraries/${libraryId}`,
          operation: 'update',
        },
      );
      await libRef.update(writePayload);
      libraryMetadataCache.invalidate(libraryId);

      return {
        heroConfig,
        heroImageUrl: storedLib.heroImageUrl ?? null,
        sampledThemes: [],
      };
    }

    // Zero-probe style-switch fast path: when switching between cover-based styles
    // without reshuffling and existing curated items already satisfy the target count
    // (or the previous style already curated an equal-or-larger target pool), swap
    // the style cleanly in 1 write with 0 outbound cover probes.
    const existingStyleTargetCount = existingConfig
      ? getTargetHeroItemCount(existingConfig.style)
      : 0;
    const hasSufficientExistingPool = Boolean(
      existingConfig &&
      existingConfig.items.length > 0 &&
      (existingConfig.items.length >= targetItemCount ||
        existingStyleTargetCount >= targetItemCount ||
        (typeof storedLib.bookCount === 'number' &&
          existingConfig.items.length >= storedLib.bookCount)),
    );
    const canFastSwitchCoverStyle =
      !options?.reshuffle &&
      options?.seed === undefined &&
      existingConfig !== null &&
      existingConfig.style !== targetStyle &&
      hasSufficientExistingPool &&
      existingConfig.items.every(item => Boolean(item.coverUrl?.trim())) &&
      (targetStyle !== 'collector_spines' ||
        existingConfig.items.every(
          item =>
            typeof item.pageCount === 'number' ||
            Boolean(item.spineImageUrl?.trim()),
        ));

    if (canFastSwitchCoverStyle && existingConfig) {
      const nowIso = new Date().toISOString();
      const heroConfig: LibraryHeroConfig = {
        style: targetStyle,
        items: existingConfig.items.slice(0, targetItemCount),
        ...(existingConfig.totalClusters !== undefined
          ? {totalClusters: existingConfig.totalClusters}
          : {}),
        seed,
        updatedAt: nowIso,
      };
      const writePayload = {
        heroConfig,
        updatedAt: FieldValue.serverTimestamp(),
      };
      validateFirestoreWritePayload(
        storedLibraryDocSchema.partial(),
        writePayload,
        {
          entity: 'StoredLibraryDoc',
          documentPath: `/libraries/${libraryId}`,
          operation: 'update',
        },
      );
      await libRef.update(writePayload);
      libraryMetadataCache.invalidate(libraryId);
      return {
        heroConfig,
        heroImageUrl: storedLib.heroImageUrl ?? null,
        sampledThemes: [],
      };
    }

    const previouslyVerifiedUrls = new Set<string>();
    for (const item of existingConfig?.items ?? []) {
      const cleanCover = item.coverUrl?.trim();
      if (cleanCover) {
        previouslyVerifiedUrls.add(cleanCover);
      }
      const cleanSpine = item.spineImageUrl?.trim();
      if (cleanSpine) {
        previouslyVerifiedUrls.add(cleanSpine);
      }
    }

    const booksSnap = await libRef
      .collection('books')
      .select(...BOOK_HERO_PROJECTION_FIELDS)
      .get();
    const rawCandidates: CandidateBookRecord[] = [];

    for (const doc of booksSnap.docs) {
      const docId = doc.id || (doc.ref as {id?: string})?.id;
      if (!docId) {
        continue;
      }
      const parsedBook = bookDocConverter.fromFirestore(
        docId,
        doc.data() ?? {},
        `/libraries/${libraryId}/books/${docId}`,
        {skipSelfHeal: true, isPartialProjection: true},
      );
      const rawUrl =
        parsedBook.coverUrl?.trim() || parsedBook.coverUrlRaw?.trim() || '';
      const rawSpineUrl = parsedBook.spineImageUrl?.trim() || '';

      let upgradedCoverUrl = '';
      if (isSyntacticallyPlausibleCoverUrl(rawUrl)) {
        const candidateUrl = upgradeCatalogCoverUrl(rawUrl);
        if (isSyntacticallyPlausibleCoverUrl(candidateUrl)) {
          upgradedCoverUrl = candidateUrl;
        }
      }

      if (
        !upgradedCoverUrl &&
        targetStyle === 'collector_spines' &&
        (rawSpineUrl.startsWith('data:image/') ||
          isSyntacticallyPlausibleCoverUrl(rawSpineUrl))
      ) {
        upgradedCoverUrl = rawSpineUrl;
      }

      if (!upgradedCoverUrl) {
        continue;
      }

      rawCandidates.push({
        id: docId,
        book: parsedBook,
        upgradedCoverUrl,
      });
    }

    const candidatePool = selectStratifiedCandidateSubset(
      rawCandidates,
      seed,
      maxCandidates,
    );
    const detailsMap = await fetchBookDetailsMap(
      libRef,
      candidatePool.map(c => c.id),
      libraryId,
    );
    for (const candidate of candidatePool) {
      candidate.details = detailsMap.get(candidate.id);
    }

    const {clusterByBookId, totalClusters} = assignSemanticClusters(
      candidatePool,
      seed,
    );

    const rng = createSeededRng(seed);
    const previousBookIds = new Set(
      (existingConfig?.items ?? []).map(item => item.bookId),
    );

    // Build per-cluster queues with deterministic shuffle; when reshuffling, prioritize fresh books first
    const clusterBuckets = new Map<number, CandidateBookRecord[]>();
    for (const candidate of candidatePool) {
      const cid = clusterByBookId.get(candidate.id) ?? 0;
      let list = clusterBuckets.get(cid);
      if (!list) {
        list = [];
        clusterBuckets.set(cid, list);
      }
      list.push(candidate);
    }

    const orderedClusters = deterministicShuffle(
      Array.from(clusterBuckets.entries()),
      rng,
    ).sort((a, b) => b[1].length - a[1].length);

    const shuffledQueues = orderedClusters.map(([cid, members]) => {
      const shuffled = deterministicShuffle(members, rng);
      if (options?.reshuffle && candidatePool.length > targetItemCount) {
        const fresh = shuffled.filter(m => !previousBookIds.has(m.id));
        const seen = shuffled.filter(m => previousBookIds.has(m.id));
        return {cid, members: [...fresh, ...seen]};
      }
      return {cid, members: shuffled};
    });

    // Interleave candidates round-robin across clusters (pass 0: distinct authors; pass 1: remaining)
    const primaryOrder: CandidateBookRecord[] = [];
    const secondaryOrder: CandidateBookRecord[] = [];
    const seenAuthorsPass0 = new Set<string>();

    let maxQueueLen = 0;
    for (const q of shuffledQueues) {
      if (q.members.length > maxQueueLen) {
        maxQueueLen = q.members.length;
      }
    }

    for (let depth = 0; depth < maxQueueLen; depth++) {
      for (const q of shuffledQueues) {
        if (depth >= q.members.length) {
          continue;
        }
        const candidate = q.members[depth];
        const authorKey = candidate.book.author?.trim().toLowerCase() || '';
        if (!authorKey || !seenAuthorsPass0.has(authorKey)) {
          if (authorKey) {
            seenAuthorsPass0.add(authorKey);
          }
          primaryOrder.push(candidate);
        } else {
          secondaryOrder.push(candidate);
        }
      }
    }

    const interleavedCandidates = [...primaryOrder, ...secondaryOrder].slice(
      0,
      maxProbes,
    );
    const verifyFn: CoverQualityVerifier =
      options?.coverVerifier ?? (url => verifyHighQualityCoverUrl(url));

    const selectedItems: HeroShowcaseItem[] = [];
    const seenUrls = new Set<string>();
    for (
      let offset = 0;
      offset < interleavedCandidates.length &&
      selectedItems.length < targetItemCount;
      offset += VERIFICATION_CONCURRENCY
    ) {
      const batch = interleavedCandidates.slice(
        offset,
        offset + VERIFICATION_CONCURRENCY,
      );
      const verdicts = await Promise.all(
        batch.map(c =>
          c.upgradedCoverUrl.startsWith('data:image/') ||
          previouslyVerifiedUrls.has(c.upgradedCoverUrl)
            ? Promise.resolve(true)
            : verifyFn(c.upgradedCoverUrl),
        ),
      );

      for (let i = 0; i < batch.length; i++) {
        if (selectedItems.length >= targetItemCount) {
          break;
        }
        if (!verdicts[i]) {
          continue;
        }
        const winner = batch[i];
        if (seenUrls.has(winner.upgradedCoverUrl)) {
          continue;
        }
        seenUrls.add(winner.upgradedCoverUrl);
        selectedItems.push(
          toHeroShowcaseItem(winner, clusterByBookId.get(winner.id)),
        );
      }
    }

    const sampledThemes = Array.from(
      new Set(
        candidatePool
          .map(
            c =>
              c.details?.clusterCoordinates?.clusterName?.trim() ||
              c.book.primaryGenre?.trim() ||
              '',
          )
          .filter(Boolean),
      ),
    ).slice(0, 6);

    const nowIso = new Date().toISOString();
    const heroConfig: LibraryHeroConfig = {
      style: targetStyle,
      items: selectedItems,
      totalClusters,
      seed,
      updatedAt: nowIso,
    };

    const writePayload = {
      heroConfig,
      updatedAt: FieldValue.serverTimestamp(),
    };
    validateFirestoreWritePayload(
      storedLibraryDocSchema.partial(),
      writePayload,
      {
        entity: 'StoredLibraryDoc',
        documentPath: `/libraries/${libraryId}`,
        operation: 'update',
      },
    );
    await libRef.update(writePayload);
    libraryMetadataCache.invalidate(libraryId);

    return {
      heroConfig,
      heroImageUrl: storedLib.heroImageUrl ?? null,
      sampledThemes,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[LibraryHeroCurator] Error curating library hero:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to curate library hero: ${errMsg}`,
    });
  }
}

/**
 * Evolves a library's living hero showcase when new books are added or covers arrive:
 * - Preserves `archival_illustration` without probing covers or rewriting Firestore.
 * - Open slots (`items.length < targetItemCount`): 100% immediate inclusion of verified high-quality covers.
 * - Unrepresented semantic cluster: 100% swap into the most redundantly represented cluster.
 * - Existing cluster: subtle ~15% (`SUBTLE_EVOLUTION_PROBABILITY`) swap chance.
 */
export async function evolveLibraryHeroOnBooksAdded(
  libraryId: string,
  addedBookIds: string[],
  options?: EvolveLibraryHeroOptions,
): Promise<{updated: boolean; heroConfig: LibraryHeroConfig | null}> {
  if (libraryId.startsWith('virtual_') || addedBookIds.length === 0) {
    return {updated: false, heroConfig: null};
  }

  const uniqueAddedIds = Array.from(new Set(addedBookIds.filter(Boolean)));
  if (uniqueAddedIds.length === 0) {
    return {updated: false, heroConfig: null};
  }

  const db = getAdminDb();
  const libRef = db.collection('libraries').doc(libraryId);
  const libSnap = await libRef.get();
  if (!libSnap.exists) {
    return {updated: false, heroConfig: null};
  }

  const storedLib = parseAndSelfHealLibrarySnapshot(
    libraryId,
    libSnap.data() ?? {},
  );

  // Preserve Studio Line Illustration without external cover probes or needless writes
  if (storedLib.heroConfig?.style === 'archival_illustration') {
    return {updated: false, heroConfig: storedLib.heroConfig};
  }

  if (!storedLib.heroConfig || storedLib.heroConfig.items.length === 0) {
    const curated = await curateLibraryHero(libraryId, {
      coverVerifier: options?.coverVerifier,
    });
    return {
      updated: Boolean(
        curated.heroConfig && curated.heroConfig.items.length > 0,
      ),
      heroConfig: curated.heroConfig,
    };
  }

  const currentConfig = storedLib.heroConfig;
  const targetItemCount = getTargetHeroItemCount(currentConfig.style);
  const existingBookIds = new Set(currentConfig.items.map(i => i.bookId));
  const candidateIds = uniqueAddedIds.filter(id => !existingBookIds.has(id));
  if (candidateIds.length === 0) {
    return {updated: false, heroConfig: currentConfig};
  }

  const booksCol = libRef.collection('books');
  const bookSnaps = await db.getAll(
    ...candidateIds.slice(0, 30).map(id => booksCol.doc(id)),
    {fieldMask: [...BOOK_HERO_PROJECTION_FIELDS]},
  );
  const addedCandidates: CandidateBookRecord[] = [];

  for (const snap of bookSnaps) {
    if (!snap.exists) {
      continue;
    }
    const parsedBook = bookDocConverter.fromFirestore(
      snap.id,
      snap.data() ?? {},
      `/libraries/${libraryId}/books/${snap.id}`,
      {skipSelfHeal: true, isPartialProjection: true},
    );
    const rawUrl =
      parsedBook.coverUrl?.trim() || parsedBook.coverUrlRaw?.trim() || '';
    const rawSpineUrl = parsedBook.spineImageUrl?.trim() || '';

    let upgradedCoverUrl = '';
    if (isSyntacticallyPlausibleCoverUrl(rawUrl)) {
      const candidateUrl = upgradeCatalogCoverUrl(rawUrl);
      if (isSyntacticallyPlausibleCoverUrl(candidateUrl)) {
        upgradedCoverUrl = candidateUrl;
      }
    }
    if (
      !upgradedCoverUrl &&
      currentConfig.style === 'collector_spines' &&
      (rawSpineUrl.startsWith('data:image/') ||
        isSyntacticallyPlausibleCoverUrl(rawSpineUrl))
    ) {
      upgradedCoverUrl = rawSpineUrl;
    }
    if (!upgradedCoverUrl) {
      continue;
    }

    addedCandidates.push({
      id: snap.id,
      book: parsedBook,
      upgradedCoverUrl,
    });
  }

  if (addedCandidates.length === 0) {
    return {updated: false, heroConfig: currentConfig};
  }

  const verifyFn: CoverQualityVerifier =
    options?.coverVerifier ?? (url => verifyHighQualityCoverUrl(url));
  const verdicts = await Promise.all(
    addedCandidates.map(c =>
      c.upgradedCoverUrl.startsWith('data:image/')
        ? Promise.resolve(true)
        : verifyFn(c.upgradedCoverUrl),
    ),
  );
  const verifiedAdded = addedCandidates.filter((_, idx) => verdicts[idx]);
  if (verifiedAdded.length === 0) {
    return {updated: false, heroConfig: currentConfig};
  }

  // Fetch details for showcased items + verified added books to evaluate semantic novelty
  const detailLookupIds = [
    ...currentConfig.items.map(i => i.bookId),
    ...verifiedAdded.map(c => c.id),
  ];
  const detailsMap = await fetchBookDetailsMap(
    libRef,
    detailLookupIds,
    libraryId,
  );
  for (const candidate of verifiedAdded) {
    candidate.details = detailsMap.get(candidate.id);
  }

  // Also fetch existing showcased book docs for genre comparison when embeddings are absent
  const existingBookSnaps = await db.getAll(
    ...currentConfig.items.map(i => booksCol.doc(i.bookId)),
    {fieldMask: ['primaryGenreLower']},
  );
  const representedGenres = new Set<string>();
  const existingUnitEmbeddings: Array<{
    bookId: string;
    clusterId: number;
    vec: number[];
  }> = [];

  for (const snap of existingBookSnaps) {
    if (!snap.exists) {
      continue;
    }
    const parsed = bookDocConverter.fromFirestore(
      snap.id,
      snap.data() ?? {},
      `/libraries/${libraryId}/books/${snap.id}`,
      {skipSelfHeal: true, isPartialProjection: true},
    );
    if (parsed.primaryGenreLower) {
      representedGenres.add(parsed.primaryGenreLower.trim());
    }
  }

  for (const item of currentConfig.items) {
    const det = detailsMap.get(item.bookId);
    if (Array.isArray(det?.embedding) && det.embedding.length >= 2) {
      existingUnitEmbeddings.push({
        bookId: item.bookId,
        clusterId: item.clusterId ?? 0,
        vec: normalizeUnitVector(det.embedding),
      });
    }
  }

  const rng = options?.rng ?? Math.random;
  const nextItems = currentConfig.items.slice();
  const representedClusters = new Set<number>(
    nextItems.map((item, idx) => item.clusterId ?? idx),
  );
  let nextTotalClusters = Math.max(
    currentConfig.totalClusters ?? representedClusters.size,
    representedClusters.size,
  );
  let didMutate = false;

  for (const candidate of verifiedAdded) {
    if (nextItems.some(item => item.bookId === candidate.id)) {
      continue;
    }

    // Determine candidate's semantic cluster & whether it represents a brand-new cluster
    let candidateClusterId: number | undefined =
      candidate.details?.clusterCoordinates?.clusterId;
    let isNewCluster = false;

    if (
      typeof candidateClusterId === 'number' &&
      candidateClusterId >= 0 &&
      !representedClusters.has(candidateClusterId)
    ) {
      isNewCluster = true;
    } else if (
      candidateClusterId === undefined &&
      Array.isArray(candidate.details?.embedding) &&
      candidate.details.embedding.length >= 2 &&
      existingUnitEmbeddings.length > 0
    ) {
      const candidateVec = normalizeUnitVector(candidate.details.embedding);
      let bestSim = -1;
      let nearestCluster = 0;
      for (const existingEmb of existingUnitEmbeddings) {
        if (existingEmb.vec.length !== candidateVec.length) {
          continue;
        }
        const sim = cosineSimilarityUnit(candidateVec, existingEmb.vec);
        if (sim > bestSim) {
          bestSim = sim;
          nearestCluster = existingEmb.clusterId;
        }
      }
      if (bestSim >= 0 && bestSim < 0.58) {
        isNewCluster = true;
        candidateClusterId = nextTotalClusters;
      } else {
        candidateClusterId = nearestCluster;
      }
    } else if (candidateClusterId === undefined) {
      const genreKey = candidate.book.primaryGenreLower?.trim() || '';
      if (genreKey && !representedGenres.has(genreKey)) {
        isNewCluster = true;
        candidateClusterId = nextTotalClusters;
      } else {
        candidateClusterId =
          hashStringToSeed(genreKey || 'general') %
          Math.max(1, nextTotalClusters);
      }
    }

    if (nextItems.length < targetItemCount) {
      const showcaseItem = toHeroShowcaseItem(candidate, candidateClusterId);
      nextItems.push(showcaseItem);
      if (candidateClusterId !== undefined) {
        representedClusters.add(candidateClusterId);
      }
      if (isNewCluster) {
        nextTotalClusters++;
      }
      if (candidate.book.primaryGenreLower) {
        representedGenres.add(candidate.book.primaryGenreLower.trim());
      }
      didMutate = true;
      continue;
    }

    const shouldSwap = isNewCluster || rng() < SUBTLE_EVOLUTION_PROBABILITY;
    if (!shouldSwap) {
      continue;
    }

    // Evict from the most redundantly represented cluster so cluster diversity never degrades
    const clusterCounts = new Map<number, number[]>();
    for (let idx = 0; idx < nextItems.length; idx++) {
      const cid = nextItems[idx].clusterId ?? idx;
      let indices = clusterCounts.get(cid);
      if (!indices) {
        indices = [];
        clusterCounts.set(cid, indices);
      }
      indices.push(idx);
    }

    let targetClusterIndices: number[] = [];
    for (const indices of clusterCounts.values()) {
      if (indices.length > targetClusterIndices.length) {
        targetClusterIndices = indices;
      }
    }
    if (targetClusterIndices.length === 0) {
      targetClusterIndices = nextItems.map((_, idx) => idx);
    }

    const evictPosition =
      targetClusterIndices[Math.floor(rng() * targetClusterIndices.length)];
    nextItems[evictPosition] = toHeroShowcaseItem(
      candidate,
      candidateClusterId,
    );
    if (candidateClusterId !== undefined) {
      representedClusters.add(candidateClusterId);
    }
    if (isNewCluster) {
      nextTotalClusters++;
    }
    if (candidate.book.primaryGenreLower) {
      representedGenres.add(candidate.book.primaryGenreLower.trim());
    }
    didMutate = true;
  }

  if (!didMutate) {
    return {updated: false, heroConfig: currentConfig};
  }

  const nextConfig: LibraryHeroConfig = {
    style: currentConfig.style,
    items: nextItems,
    totalClusters: nextTotalClusters,
    seed: currentConfig.seed,
    updatedAt: new Date().toISOString(),
  };

  const writePayload = {
    heroConfig: nextConfig,
    updatedAt: FieldValue.serverTimestamp(),
  };
  validateFirestoreWritePayload(
    storedLibraryDocSchema.partial(),
    writePayload,
    {
      entity: 'StoredLibraryDoc',
      documentPath: `/libraries/${libraryId}`,
      operation: 'update',
    },
  );
  await libRef.update(writePayload);
  libraryMetadataCache.invalidate(libraryId);

  return {updated: true, heroConfig: nextConfig};
}

/**
 * Self-heals `heroConfig` if any showcased book was deleted, merged away, or had its cover cleared.
 */
export async function healLibraryHeroOnBooksRemoved(
  libraryId: string,
  removedBookIds: string[],
  options?: HealLibraryHeroOptions,
): Promise<{healed: boolean; heroConfig: LibraryHeroConfig | null}> {
  if (libraryId.startsWith('virtual_') || removedBookIds.length === 0) {
    return {healed: false, heroConfig: null};
  }

  const removedSet = new Set(removedBookIds);
  const db = getAdminDb();
  const snap = await db.collection('libraries').doc(libraryId).get();
  if (!snap.exists) {
    return {healed: false, heroConfig: null};
  }
  const storedLib = parseAndSelfHealLibrarySnapshot(
    libraryId,
    snap.data() ?? {},
  );
  const currentConfig: LibraryHeroConfig | null = storedLib.heroConfig ?? null;

  if (!currentConfig || currentConfig.items.length === 0) {
    return {healed: false, heroConfig: currentConfig ?? null};
  }

  const intersects = currentConfig.items.some(item =>
    removedSet.has(item.bookId),
  );
  if (!intersects) {
    return {healed: false, heroConfig: currentConfig};
  }

  const curated = await curateLibraryHero(libraryId, {
    style: currentConfig.style,
    seed: currentConfig.seed,
    coverVerifier: options?.coverVerifier,
  });
  return {healed: true, heroConfig: curated.heroConfig};
}

/**
 * Schedules non-blocking background hero showcase evolution or healing on book mutations.
 * Skipped automatically under unit-test runners (`process.env.VITEST`) unless explicitly forced,
 * keeping unrelated service unit tests deterministic and side-effect-free.
 */
export function scheduleLibraryHeroEvolution(
  task: HeroEvolutionTask,
  options?: ScheduleHeroEvolutionOptions,
): void {
  if (process.env.VITEST && !options?.forceInTests) {
    return;
  }
  if (task.libraryId.startsWith('virtual_')) {
    return;
  }

  const run = async (): Promise<void> => {
    try {
      if (task.kind === 'added') {
        await evolveLibraryHeroOnBooksAdded(task.libraryId, task.bookIds);
      } else if (task.kind === 'removed') {
        await healLibraryHeroOnBooksRemoved(task.libraryId, task.bookIds);
      } else {
        await curateLibraryHero(task.libraryId);
      }
    } catch (err) {
      serverLogger.warn(
        {err: formatFirestoreAdminError(err)},
        `[LibraryHeroCurator] Background hero ${task.kind} skipped for ${task.libraryId}:`,
      );
    }
  };

  void run();
}
