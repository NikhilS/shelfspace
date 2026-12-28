import crypto from 'node:crypto';
import {TRPCError} from '@trpc/server';
import {FieldValue} from 'firebase-admin/firestore';
import {BUNDLED_STUDIO_POSTERS} from '../../../../constants/heroDefaults';
import {
  DEFAULT_HERO_STYLE,
  getHeroStyleDescriptor,
  hashHeroSeed,
  normalizeBundledPosterIndex,
} from '../../../../constants/heroStyles';
import {validateFirestoreWritePayload} from '../../../../schemas/common';
import {
  type HeroComposition,
  type HeroFeaturedBook,
  type HeroRenditionKey,
  type LibraryHeroConfig,
  type LibraryHeroStyle,
  storedLibraryDocSchema,
} from '../../../../schemas/library';
import {serverLogger} from '../../../logging/logger';
import {formatFirestoreAdminError, getAdminDb} from '../../firebaseAdmin';
import {
  libraryDocConverter,
  parseAndSelfHealLibrarySnapshot,
} from '../libraryCrudService';
import {libraryMetadataCache} from '../libraryMetadataCache';
import {
  collectVerifiedCovers,
  type CoverAsset,
  type CoverAssetFetcher,
  fetchCoverAsset,
  type VerifiedCandidateCover,
} from './coverAssets';
import {
  buildHeroRenditionStoragePath,
  deleteStaleHeroAssets,
  saveLibraryAsset,
} from './heroArtStorage';
import {advanceBundledPosterIndex} from './heroDefaults';
import {
  decideHeroRefresh,
  type HeroRefreshDecision,
  type HeroRefreshTask,
  registerBackgroundHeroRefreshExecutor,
} from './heroRefreshPolicy';
import {
  cropMasterToRenditions,
  generateHeroIllustration,
} from './illustrations';
import {
  type CoverBasedHeroStyle,
  isCoverBasedHeroStyle,
  renderCoverHeroStyle,
  selectHueDiverseCovers,
} from './renderers';
import {
  buildHeroPlaceholder,
  encodeRenditionWebp,
  RENDITION_SPECS,
  type RawRgbImage,
} from './renditions';
import {
  type HeroCandidate,
  sampleRepresentativeCandidates,
  summarizeHeroComposition,
  toHeroCandidateFromRaw,
} from './representativeSampler';

export const HERO_RENDER_LEASE_DURATION_MS = 120_000;

export interface RenderLibraryHeroDeps {
  coverFetcher?: CoverAssetFetcher;
  generateIllustration?: typeof generateHeroIllustration;
  saveAsset?: typeof saveLibraryAsset;
  cleanupAssets?: typeof deleteStaleHeroAssets;
  now?: () => number;
}

export interface RenderLibraryHeroOptions extends RenderLibraryHeroDeps {
  style?: LibraryHeroStyle;
  reshuffle?: boolean;
  seed?: number;
  hasAiPlan: boolean;
}

export interface RenderLibraryHeroResult {
  heroConfig: LibraryHeroConfig;
}

type FirestoreDocRef = FirebaseFirestore.DocumentReference;

async function acquireHeroRenderLease(
  libRef: FirestoreDocRef,
  nowMs: number,
): Promise<void> {
  const db = getAdminDb();
  await db.runTransaction(async tx => {
    const snap = await tx.get(libRef);
    if (!snap.exists) {
      throw new TRPCError({code: 'NOT_FOUND', message: 'Library not found'});
    }
    const rawData = (snap.data() ?? {}) as Record<string, unknown>;
    const leaseUntil = rawData.heroRenderLeaseUntilMs;
    if (typeof leaseUntil === 'number' && leaseUntil > nowMs) {
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'Cover artwork is already being composed for this library',
      });
    }
    const leasePatch = {
      heroRenderLeaseUntilMs: nowMs + HERO_RENDER_LEASE_DURATION_MS,
    };
    validateFirestoreWritePayload(
      storedLibraryDocSchema.partial(),
      leasePatch,
      {
        entity: 'StoredLibraryDoc',
        documentPath: `/libraries/${libRef.id}`,
        operation: 'update',
      },
    );
    tx.update(libRef, leasePatch);
  });
}

async function releaseHeroRenderLease(libRef: FirestoreDocRef): Promise<void> {
  await libRef
    .update({heroRenderLeaseUntilMs: FieldValue.delete()})
    .catch(() => undefined);
}

async function loadLibraryCandidates(
  libRef: FirestoreDocRef,
): Promise<HeroCandidate[]> {
  const snap = await libRef.collection('books').get();
  const candidates: HeroCandidate[] = [];
  for (const doc of snap.docs) {
    if (!doc.id) {
      continue;
    }
    const raw = (doc.data() ?? {}) as Record<string, unknown>;
    const candidate = toHeroCandidateFromRaw(doc.id, raw);
    if (candidate) {
      candidates.push(candidate);
    }
  }
  return candidates;
}

function resolveNextSeed(
  libraryId: string,
  style: LibraryHeroStyle,
  existing: LibraryHeroConfig | null,
  options: RenderLibraryHeroOptions,
  nowMs: number,
): number {
  if (options.seed !== undefined) {
    return options.seed;
  }
  if (options.reshuffle) {
    return hashHeroSeed(
      `${libraryId}:${style}:${nowMs}:${crypto.randomUUID()}`,
    );
  }
  if (existing && existing.style === style) {
    return existing.seed;
  }
  return hashHeroSeed(`${libraryId}:${style}`);
}

export function selectCoversForHeroStyle(
  style: CoverBasedHeroStyle,
  verified: ReadonlyArray<VerifiedCandidateCover<HeroCandidate>>,
): Array<VerifiedCandidateCover<HeroCandidate>> {
  const limit = getHeroStyleDescriptor(style).compositionLimit;
  if (style === 'spectrum') {
    return selectHueDiverseCovers(verified, limit);
  }

  if (style === 'spotlight') {
    // Pick the highest-resolution cover from each distinct genre in representative order
    const byGenre = new Map<
      string,
      Array<VerifiedCandidateCover<HeroCandidate>>
    >();
    for (const entry of verified) {
      const list = byGenre.get(entry.candidate.genreKey) ?? [];
      list.push(entry);
      byGenre.set(entry.candidate.genreKey, list);
    }

    const leads: Array<VerifiedCandidateCover<HeroCandidate>> = [];
    const seenGenres = new Set<string>();
    for (const entry of verified) {
      if (seenGenres.has(entry.candidate.genreKey)) {
        continue;
      }
      seenGenres.add(entry.candidate.genreKey);
      const bestForGenre = (byGenre.get(entry.candidate.genreKey) ?? [entry])
        .slice()
        .sort(
          (a, b) =>
            b.asset.width * b.asset.height - a.asset.width * a.asset.height,
        )[0];
      leads.push(bestForGenre);
    }

    const leadSet = new Set(leads);
    const extras = verified
      .filter(entry => !leadSet.has(entry))
      .sort(
        (a, b) =>
          b.asset.width * b.asset.height - a.asset.width * a.asset.height,
      );
    return [...leads, ...extras].slice(0, limit);
  }

  return verified.slice(0, limit);
}

async function renderAllCoverRenditions(
  style: CoverBasedHeroStyle,
  covers: readonly CoverAsset[],
  seed: number,
): Promise<Record<HeroRenditionKey, RawRgbImage>> {
  const rendered = await Promise.all(
    RENDITION_SPECS.map(
      async spec =>
        [
          spec.key,
          await renderCoverHeroStyle(style, covers, spec, seed),
        ] as const,
    ),
  );
  return {
    panorama: rendered[0][1],
    standard: rendered[1][1],
    compact: rendered[2][1],
  };
}

function toFeaturedBookRecords(
  selected: ReadonlyArray<VerifiedCandidateCover<HeroCandidate>>,
): HeroFeaturedBook[] {
  return selected.slice(0, 48).map(({candidate, asset}) => ({
    bookId: candidate.bookId,
    title: candidate.title.slice(0, 300),
    ...(candidate.author ? {author: candidate.author.slice(0, 200)} : {}),
    coverUrl: asset.url,
  }));
}

async function commitHeroConfigToFirestore(
  libRef: FirestoreDocRef,
  libraryId: string,
  heroConfig: LibraryHeroConfig,
): Promise<void> {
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
}

/**
 * Renders a library's hero cover art once on the server into 3 full-bleed static
 * WebP renditions (`panorama`, `standard`, `compact`) + inline blurred LQIP,
 * uploads immutable assets to Cloud Storage, and commits `heroConfig` to Firestore.
 */
export async function renderLibraryHero(
  libraryId: string,
  options: RenderLibraryHeroOptions,
): Promise<RenderLibraryHeroResult> {
  if (libraryId.startsWith('virtual_')) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Virtual libraries do not support cover art',
    });
  }

  const nowMs = (options.now ?? Date.now)();
  const db = getAdminDb();
  const libRef = db.collection('libraries').doc(libraryId);
  const libSnap = await libRef.get();
  if (!libSnap.exists) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: `Library '${libraryId}' not found`,
    });
  }

  // Uses libraryDocConverter via parseAndSelfHealLibrarySnapshot
  void libraryDocConverter;
  const rawLibData = (libSnap.data() ?? {}) as Record<string, unknown>;
  const storedLib = parseAndSelfHealLibrarySnapshot(libraryId, rawLibData);
  const existing = storedLib.heroConfig ?? null;
  const targetStyle: LibraryHeroStyle =
    options.style ?? existing?.style ?? DEFAULT_HERO_STYLE;
  const descriptor = getHeroStyleDescriptor(targetStyle);

  if (descriptor.requiresAiPlan && !options.hasAiPlan) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: `${descriptor.label} requires an active AI plan`,
    });
  }

  const seed = resolveNextSeed(
    libraryId,
    targetStyle,
    existing,
    options,
    nowMs,
  );

  // Zero-cost bundled Studio Poster path when caller does not have an AI plan
  if (targetStyle === 'studio_poster' && !options.hasAiPlan) {
    const wasBundled = existing?.source === 'bundled';
    const bundledIndex = !wasBundled
      ? normalizeBundledPosterIndex(seed)
      : options.reshuffle
        ? advanceBundledPosterIndex(existing.bundledIndex)
        : normalizeBundledPosterIndex(existing.bundledIndex ?? 0);
    const posterMeta = BUNDLED_STUDIO_POSTERS[bundledIndex];

    const bundledConfig: LibraryHeroConfig = {
      style: 'studio_poster',
      seed,
      source: 'bundled',
      bundledIndex,
      ...(posterMeta ? {placeholder: posterMeta.placeholder} : {}),
      featured: [],
      renderedAt: new Date(nowMs).toISOString(),
    };
    await commitHeroConfigToFirestore(libRef, libraryId, bundledConfig);
    return {heroConfig: bundledConfig};
  }

  await acquireHeroRenderLease(libRef, nowMs);
  try {
    const candidates = await loadLibraryCandidates(libRef);
    let renditions: Record<HeroRenditionKey, RawRgbImage>;
    let featured: HeroFeaturedBook[] = [];
    let composition: HeroComposition | undefined;

    if (isCoverBasedHeroStyle(targetStyle)) {
      if (candidates.length < descriptor.minCovers) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: `${descriptor.label} needs at least ${descriptor.minCovers} books with covers (found ${candidates.length})`,
        });
      }

      const overfetchCount = Math.ceil(descriptor.sampleTarget * 1.4);
      const sampled = sampleRepresentativeCandidates(candidates, {
        count: overfetchCount,
        seed,
        avoidBookIds: options.reshuffle
          ? new Set((existing?.featured ?? []).map(item => item.bookId))
          : undefined,
      });

      const verified = await collectVerifiedCovers(
        sampled.ordered,
        descriptor.sampleTarget,
        options.coverFetcher ?? fetchCoverAsset,
      );
      if (verified.length < descriptor.minCovers) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: `${descriptor.label} needs at least ${descriptor.minCovers} books with high-resolution covers (verified ${verified.length})`,
        });
      }

      const selected = selectCoversForHeroStyle(targetStyle, verified);
      renditions = await renderAllCoverRenditions(
        targetStyle,
        selected.map(item => item.asset),
        seed,
      );
      featured = toFeaturedBookRecords(selected);
      composition = summarizeHeroComposition(
        selected.map(item => item.candidate),
      );
    } else {
      const themeSample = sampleRepresentativeCandidates(candidates, {
        count: 40,
        seed,
      });
      composition = summarizeHeroComposition(
        themeSample.ordered.slice(0, themeSample.primaryCount),
      );

      const generate = options.generateIllustration ?? generateHeroIllustration;
      const masterBuffer = await generate(targetStyle, {
        libraryName: storedLib.name,
        genres: composition.genres,
        regions: composition.regions,
      });
      if (!masterBuffer) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Failed to generate hero illustration artwork',
        });
      }
      renditions = await cropMasterToRenditions(masterBuffer);
    }

    const renderId = `r${nowMs.toString(36)}_${crypto
      .randomUUID()
      .replace(/-/g, '')
      .slice(0, 10)}`;
    const saveAsset = options.saveAsset ?? saveLibraryAsset;

    const [placeholder, panoramaUrl, standardUrl, compactUrl] =
      await Promise.all([
        buildHeroPlaceholder(renditions.standard),
        encodeRenditionWebp(renditions.panorama).then(buf =>
          saveAsset(
            buildHeroRenditionStoragePath(libraryId, renderId, 'panorama'),
            buf,
            'image/webp',
          ),
        ),
        encodeRenditionWebp(renditions.standard).then(buf =>
          saveAsset(
            buildHeroRenditionStoragePath(libraryId, renderId, 'standard'),
            buf,
            'image/webp',
          ),
        ),
        encodeRenditionWebp(renditions.compact).then(buf =>
          saveAsset(
            buildHeroRenditionStoragePath(libraryId, renderId, 'compact'),
            buf,
            'image/webp',
          ),
        ),
      ]);

    const hasComposition =
      composition &&
      (composition.genres.length > 0 || composition.regions.length > 0);

    const heroConfig: LibraryHeroConfig = {
      style: targetStyle,
      seed,
      source: 'rendered',
      renderId,
      renditions: {
        panorama: panoramaUrl,
        standard: standardUrl,
        compact: compactUrl,
      },
      placeholder,
      featured,
      ...(hasComposition ? {composition} : {}),
      renderedBookCount: storedLib.bookCount ?? candidates.length,
      renderedAt: new Date(nowMs).toISOString(),
    };

    await commitHeroConfigToFirestore(libRef, libraryId, heroConfig);

    const cleanup = options.cleanupAssets ?? deleteStaleHeroAssets;
    void cleanup(libraryId, renderId).catch(() => undefined);

    return {heroConfig};
  } catch (err) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg, libraryId},
      '[HeroArt] Failed rendering library hero:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to render library cover art: ${errMsg}`,
    });
  } finally {
    await releaseHeroRenderLease(libRef);
  }
}

/**
 * Evaluates and executes a background hero refresh for cover-based styles.
 */
export async function executeBackgroundHeroRefresh(
  libraryId: string,
  kinds: ReadonlySet<HeroRefreshTask['kind']>,
  removedBookIds: readonly string[],
  deps?: RenderLibraryHeroDeps,
): Promise<HeroRefreshDecision> {
  const db = getAdminDb();
  const libRef = db.collection('libraries').doc(libraryId);
  const snap = await libRef.get();
  if (!snap.exists) {
    return 'skip';
  }

  const rawLibData = (snap.data() ?? {}) as Record<string, unknown>;
  const storedLib = parseAndSelfHealLibrarySnapshot(libraryId, rawLibData);
  const config = storedLib.heroConfig ?? null;
  const currentBookCount = storedLib.bookCount ?? 0;

  const priorityOrder: ReadonlyArray<HeroRefreshTask['kind']> = [
    'removed',
    'curate',
    'added',
  ];
  const shouldRender = priorityOrder.some(
    kind =>
      kinds.has(kind) &&
      decideHeroRefresh({
        config,
        kind,
        removedBookIds,
        currentBookCount,
      }) === 'render',
  );

  if (!shouldRender || !config) {
    return 'skip';
  }

  await renderLibraryHero(libraryId, {
    ...deps,
    style: config.style,
    seed: config.seed,
    hasAiPlan: false,
  });
  return 'render';
}

registerBackgroundHeroRefreshExecutor((libraryId, kinds, removedBookIds) =>
  executeBackgroundHeroRefresh(libraryId, kinds, removedBookIds),
);
