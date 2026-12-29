import {STAGING_ENRICHMENT_KINDS} from '../../../constants/enrichment';
import {
  computeBookDedupeKey,
  diceCoefficient,
  normalizeAuthorForDedupe,
  normalizeIsbnForDedupe,
  normalizeTitleForDedupe,
} from '../../../lib/catalogNormalization';
import type {BookDetails, StoredBookDoc} from '../../../schemas/book';
import {isSafeImageOrHttpUrl} from '../../../schemas/common';
import type {
  StageBookInputItem,
  StagedDuplicateMatch,
  StoredStagedBookDoc,
} from '../../../schemas/staging';
import type {EnrichableBook} from '../../../types';
import {catalogOrchestrator} from '../catalog';
import {enrichmentOrchestrator} from '../metadata';
import {computeStagedEnrichmentStatus} from './stagedBookConverter';

export interface DuplicateComparisonCandidate {
  entityType: 'live_book' | 'staged_book';
  id: string;
  title: string;
  author: string;
  cleanIsbn: string;
  dedupeKey: string;
  fullTitleNorm: string;
  coreTitleNorm: string;
  cleanAuthorNorm: string;
  coverUrl?: string;
  publishedDate?: string;
  format?: 'physical' | 'digital';
}

export function buildDuplicateComparisonCandidateFromLiveBook(
  book: StoredBookDoc,
): DuplicateComparisonCandidate {
  const cleanIsbn = book.cleanIsbn || normalizeIsbnForDedupe(book.isbn);
  return {
    entityType: 'live_book',
    id: book.id,
    title: book.title,
    author: book.author,
    cleanIsbn,
    dedupeKey: computeBookDedupeKey(book.title, book.author),
    fullTitleNorm: normalizeTitleForDedupe(book.title, false),
    coreTitleNorm: normalizeTitleForDedupe(book.title, true),
    cleanAuthorNorm: normalizeAuthorForDedupe(book.author),
    coverUrl: book.coverUrl || undefined,
    publishedDate: book.publishedDate || undefined,
    format: book.format,
  };
}

export function buildDuplicateComparisonCandidateFromStagedBook(
  staged: Pick<
    StoredStagedBookDoc,
    | 'id'
    | 'title'
    | 'author'
    | 'isbn'
    | 'cleanIsbn'
    | 'dedupeKey'
    | 'coverUrl'
    | 'publishedDate'
    | 'format'
  >,
): DuplicateComparisonCandidate {
  const cleanIsbn = staged.cleanIsbn || normalizeIsbnForDedupe(staged.isbn);
  return {
    entityType: 'staged_book',
    id: staged.id,
    title: staged.title,
    author: staged.author,
    cleanIsbn,
    dedupeKey:
      staged.dedupeKey || computeBookDedupeKey(staged.title, staged.author),
    fullTitleNorm: normalizeTitleForDedupe(staged.title, false),
    coreTitleNorm: normalizeTitleForDedupe(staged.title, true),
    cleanAuthorNorm: normalizeAuthorForDedupe(staged.author),
    coverUrl: staged.coverUrl || undefined,
    publishedDate: staged.publishedDate || undefined,
    format: staged.format,
  };
}

function toDuplicateMatch(
  candidate: DuplicateComparisonCandidate,
  matchReason: StagedDuplicateMatch['matchReason'],
): StagedDuplicateMatch {
  return {
    matchedEntityType: candidate.entityType,
    matchedBookId: candidate.id,
    matchedTitle: candidate.title,
    matchedAuthor: candidate.author,
    ...(candidate.coverUrl ? {matchedCoverUrl: candidate.coverUrl} : {}),
    ...(candidate.publishedDate
      ? {matchedPublishedDate: candidate.publishedDate}
      : {}),
    ...(candidate.format ? {matchedFormat: candidate.format} : {}),
    matchReason,
  };
}

/**
 * Matches a staged draft against existing live library books and other pending staged
 * items, preferring live shelf matches over pending drafts and exact ISBN over title/fuzzy.
 */
export function matchStagedCandidateDuplicate(
  subject: {
    excludeStagedId?: string;
    title: string;
    author: string;
    isbn?: string;
    cleanIsbn?: string;
    dedupeKey?: string;
  },
  pool: readonly DuplicateComparisonCandidate[],
): StagedDuplicateMatch | null {
  if (pool.length === 0) {
    return null;
  }

  const cleanIsbn = subject.cleanIsbn || normalizeIsbnForDedupe(subject.isbn);
  const dedupeKey =
    subject.dedupeKey || computeBookDedupeKey(subject.title, subject.author);
  const fullTitleNorm = normalizeTitleForDedupe(subject.title, false);
  const coreTitleNorm = normalizeTitleForDedupe(subject.title, true);
  const cleanAuthorNorm = normalizeAuthorForDedupe(subject.author);

  const eligiblePool = subject.excludeStagedId
    ? pool.filter(
        c =>
          !(c.entityType === 'staged_book' && c.id === subject.excludeStagedId),
      )
    : pool;

  if (eligiblePool.length === 0) {
    return null;
  }

  // Order pool so live_book matches always take precedence over staged_book matches
  const orderedPool = [...eligiblePool].sort((a, b) => {
    if (a.entityType === b.entityType) {
      return 0;
    }
    return a.entityType === 'live_book' ? -1 : 1;
  });

  // 1. Exact normalized ISBN match
  if (cleanIsbn.length >= 10) {
    const isbnHit = orderedPool.find(c => c.cleanIsbn === cleanIsbn);
    if (isbnHit) {
      return toDuplicateMatch(isbnHit, 'isbn');
    }
  }

  // 2. Exact normalized title + author dedupeKey match
  if (
    dedupeKey &&
    coreTitleNorm.length > 0 &&
    cleanAuthorNorm.length > 0 &&
    cleanAuthorNorm !== 'unknown author'
  ) {
    const exactHit = orderedPool.find(c => c.dedupeKey === dedupeKey);
    if (exactHit) {
      return toDuplicateMatch(exactHit, 'title_author');
    }
  }

  // 3. High-confidence fuzzy title + author Dice match
  if (
    coreTitleNorm.length >= 3 &&
    cleanAuthorNorm.length >= 3 &&
    cleanAuthorNorm !== 'unknown author'
  ) {
    let bestFuzzyCandidate: DuplicateComparisonCandidate | null = null;
    let bestCombined = 0;

    for (const candidate of orderedPool) {
      if (
        !candidate.coreTitleNorm ||
        !candidate.cleanAuthorNorm ||
        candidate.cleanAuthorNorm === 'unknown author'
      ) {
        continue;
      }
      const authorSim = diceCoefficient(
        cleanAuthorNorm,
        candidate.cleanAuthorNorm,
      );
      if (authorSim < 0.84) {
        continue;
      }
      const coreSim = diceCoefficient(coreTitleNorm, candidate.coreTitleNorm);
      const fullSim = diceCoefficient(fullTitleNorm, candidate.fullTitleNorm);
      const bestTitleSim = Math.max(coreSim, fullSim);
      if (bestTitleSim < 0.88) {
        continue;
      }
      const combined = bestTitleSim * 0.65 + authorSim * 0.35;
      if (combined >= 0.9 && combined > bestCombined) {
        bestCombined = combined;
        bestFuzzyCandidate = candidate;
      }
    }

    if (bestFuzzyCandidate) {
      return toDuplicateMatch(bestFuzzyCandidate, 'fuzzy_title');
    }
  }

  return null;
}

export interface EnrichedStagedDraftFields {
  title: string;
  author: string;
  isbn?: string;
  cleanIsbn?: string;
  dedupeKey?: string;
  coverUrl?: string;
  coverUrlRaw?: string;
  spineImageUrl?: string;
  pageCount?: number;
  publishedDate?: string;
  primaryGenre?: string | null;
  subgenres?: string[];
  isCustomPrimary?: boolean;
  series?: string | null;
  format?: 'physical' | 'digital';
  synopsis?: string | null;
  authorBio?: string | null;
  geoMetadata?: StoredStagedBookDoc['geoMetadata'];
  temporalMetadata?: StoredStagedBookDoc['temporalMetadata'];
  coverCandidates?: StoredStagedBookDoc['coverCandidates'];
  sources?: string[];
  fieldSources?: Record<string, string>;
  skippedProviders?: string[];
  targetReadingStatus?: StoredStagedBookDoc['targetReadingStatus'];
  sourceLabel?: string;
  enrichmentStatus: StoredStagedBookDoc['enrichmentStatus'];
}

function cleanOptionalText(val: string | null | undefined): string | undefined {
  if (typeof val !== 'string') {
    return undefined;
  }
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isValidCatalogCoverUrl(val: string | undefined): val is string {
  if (!val) {
    return false;
  }
  const trimmed = val.trim();
  return trimmed.length > 0 && isSafeImageOrHttpUrl(trimmed);
}

const CATALOG_ENRICH_CONCURRENCY = 5;
const STAGE_ENRICH_TIMEOUT_MS = 4500;

/**
 * Enriches a batch of incoming staged book inputs with catalog details (resolving
 * ISBN-only submissions, cover art, synopses, publication year, page count, series)
 * and fast-tier genre classification when missing.
 */
export async function enrichStagedBookInputs(
  items: readonly StageBookInputItem[],
  options: {
    autoEnrich: boolean;
    allowAiFallback?: boolean;
    defaultSourceLabel?: string;
  },
): Promise<EnrichedStagedDraftFields[]> {
  const working: EnrichedStagedDraftFields[] = items.map(item => {
    const rawIsbn = cleanOptionalText(item.isbn);
    const cleanIsbn = normalizeIsbnForDedupe(rawIsbn) || undefined;
    const rawTitle = cleanOptionalText(item.title);
    const rawAuthor = cleanOptionalText(item.author);

    const fallbackTitle =
      rawTitle || (rawIsbn ? `ISBN ${rawIsbn}` : 'Untitled Book');
    const fallbackAuthor = rawAuthor || 'Unknown Author';
    const coverUrl = isValidCatalogCoverUrl(cleanOptionalText(item.coverUrl))
      ? cleanOptionalText(item.coverUrl)
      : undefined;
    const coverUrlRaw = isValidCatalogCoverUrl(
      cleanOptionalText(item.coverUrlRaw),
    )
      ? cleanOptionalText(item.coverUrlRaw)
      : undefined;
    const spineImageUrl = isValidCatalogCoverUrl(
      cleanOptionalText(item.spineImageUrl),
    )
      ? cleanOptionalText(item.spineImageUrl)
      : undefined;
    const pageCount =
      typeof item.pageCount === 'number' &&
      Number.isFinite(item.pageCount) &&
      item.pageCount >= 1
        ? Math.floor(item.pageCount)
        : undefined;
    const publishedDate = cleanOptionalText(item.publishedDate);
    const primaryGenre =
      item.primaryGenre === null ? null : cleanOptionalText(item.primaryGenre);
    const subgenres = Array.isArray(item.subgenres)
      ? item.subgenres.map(s => s.trim()).filter(Boolean)
      : undefined;
    const series = item.series === null ? null : cleanOptionalText(item.series);
    const synopsis =
      item.synopsis === null ? null : cleanOptionalText(item.synopsis);
    const authorBio =
      item.authorBio === null ? null : cleanOptionalText(item.authorBio);
    const targetReadingStatus =
      item.targetReadingStatus ?? item.readingStatus ?? undefined;
    const sourceLabel =
      item.sourceLabel === null
        ? undefined
        : (cleanOptionalText(item.sourceLabel) ??
          cleanOptionalText(options.defaultSourceLabel));

    const draft: EnrichedStagedDraftFields = {
      title: fallbackTitle,
      author: fallbackAuthor,
      ...(rawIsbn ? {isbn: rawIsbn} : {}),
      ...(cleanIsbn ? {cleanIsbn} : {}),
      dedupeKey:
        computeBookDedupeKey(fallbackTitle, fallbackAuthor) || undefined,
      ...(coverUrl ? {coverUrl} : {}),
      ...(coverUrlRaw ? {coverUrlRaw} : {}),
      ...(spineImageUrl ? {spineImageUrl} : {}),
      ...(pageCount ? {pageCount} : {}),
      ...(publishedDate ? {publishedDate} : {}),
      ...(primaryGenre !== undefined ? {primaryGenre} : {}),
      ...(subgenres && subgenres.length > 0 ? {subgenres} : {}),
      ...(item.isCustomPrimary !== undefined
        ? {isCustomPrimary: item.isCustomPrimary}
        : {}),
      ...(series !== undefined ? {series} : {}),
      ...(item.format ? {format: item.format} : {}),
      ...(synopsis !== undefined ? {synopsis} : {}),
      ...(authorBio !== undefined ? {authorBio} : {}),
      ...(item.geoMetadata !== undefined
        ? {geoMetadata: item.geoMetadata}
        : {}),
      ...(item.temporalMetadata !== undefined
        ? {temporalMetadata: item.temporalMetadata}
        : {}),
      ...(item.coverCandidates && item.coverCandidates.length > 0
        ? {coverCandidates: item.coverCandidates}
        : {}),
      ...(item.sources && item.sources.length > 0
        ? {sources: item.sources}
        : {}),
      ...(item.fieldSources ? {fieldSources: item.fieldSources} : {}),
      ...(item.skippedProviders && item.skippedProviders.length > 0
        ? {skippedProviders: item.skippedProviders}
        : {}),
      ...(targetReadingStatus ? {targetReadingStatus} : {}),
      ...(sourceLabel ? {sourceLabel} : {}),
      enrichmentStatus: 'minimal',
    };
    draft.enrichmentStatus = computeStagedEnrichmentStatus(draft);
    return draft;
  });

  if (!options.autoEnrich || working.length === 0) {
    return working;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    STAGE_ENRICH_TIMEOUT_MS,
  );

  try {
    const priority = working.length <= 10 ? 'INTERACTIVE' : 'BATCH';

    // Step 1: Resolve real title/author for ISBN-only stubs before running DAG providers.
    const isbnStubIndices: number[] = [];
    for (let i = 0; i < working.length; i++) {
      const original = items[i];
      const draft = working[i];
      const missingOriginalTitle = !cleanOptionalText(original.title);
      const missingOriginalAuthor = !cleanOptionalText(original.author);
      if (
        (missingOriginalTitle || missingOriginalAuthor) &&
        Boolean(draft.cleanIsbn || draft.isbn)
      ) {
        isbnStubIndices.push(i);
      }
    }

    for (
      let start = 0;
      start < isbnStubIndices.length;
      start += CATALOG_ENRICH_CONCURRENCY
    ) {
      if (controller.signal.aborted) {
        break;
      }
      const chunk = isbnStubIndices.slice(
        start,
        start + CATALOG_ENRICH_CONCURRENCY,
      );
      await Promise.all(
        chunk.map(async idx => {
          const original = items[idx];
          const draft = working[idx];
          const missingOriginalTitle = !cleanOptionalText(original.title);
          const missingOriginalAuthor = !cleanOptionalText(original.author);
          const lookupIsbn = draft.cleanIsbn || draft.isbn;
          if (!lookupIsbn) {
            return;
          }
          try {
            const match: BookDetails | null =
              await catalogOrchestrator.searchByIsbn(lookupIsbn, {
                priority,
                verifyCovers: !draft.coverUrl,
                signal: controller.signal,
              });
            if (!match) {
              return;
            }
            if (missingOriginalTitle && cleanOptionalText(match.title)) {
              draft.title = match.title.trim();
            }
            if (missingOriginalAuthor && cleanOptionalText(match.author)) {
              draft.author = match.author.trim();
            }
            if (
              !draft.coverUrl &&
              isValidCatalogCoverUrl(cleanOptionalText(match.coverUrl))
            ) {
              draft.coverUrl = match.coverUrl.trim();
            }
            if (
              !draft.publishedDate &&
              cleanOptionalText(match.publishedDate)
            ) {
              draft.publishedDate = match.publishedDate.trim().slice(0, 100);
            }
            if (
              !draft.pageCount &&
              typeof match.pageCount === 'number' &&
              Number.isFinite(match.pageCount) &&
              match.pageCount >= 1
            ) {
              draft.pageCount = Math.floor(match.pageCount);
            }
            const matchedSynopsis = cleanOptionalText(match.synopsis);
            if (draft.synopsis === undefined && matchedSynopsis) {
              draft.synopsis = matchedSynopsis.slice(0, 50000);
            }
            const matchedSeries = cleanOptionalText(match.series);
            if (draft.series === undefined && matchedSeries) {
              draft.series = matchedSeries.slice(0, 300);
            }
            if (
              !draft.coverCandidates &&
              Array.isArray(match.coverCandidates) &&
              match.coverCandidates.length > 0
            ) {
              draft.coverCandidates = match.coverCandidates.slice(0, 50);
            }
            if (
              !draft.sources &&
              Array.isArray(match.sources) &&
              match.sources.length > 0
            ) {
              draft.sources = match.sources.slice(0, 30);
            }
          } catch {
            // Non-fatal: retain ISBN stub title/author when catalog lookup fails
          }
        }),
      );
    }

    // Step 2: Run the unified DAG orchestrator over STAGING_ENRICHMENT_KINDS in memory.
    if (!controller.signal.aborted) {
      const enrichableDrafts: Array<{idx: number; book: EnrichableBook}> = [];
      for (let idx = 0; idx < working.length; idx++) {
        const draft = working[idx];
        if (!draft.title || draft.title.startsWith('ISBN ')) {
          continue;
        }
        enrichableDrafts.push({
          idx,
          book: {
            id: `stage_${idx}`,
            title: draft.title,
            author: draft.author,
            ...(draft.isbn ? {isbn: draft.isbn} : {}),
            ...(draft.cleanIsbn ? {cleanIsbn: draft.cleanIsbn} : {}),
            ...(draft.coverUrl ? {coverUrl: draft.coverUrl} : {}),
            ...(draft.coverUrlRaw ? {coverUrlRaw: draft.coverUrlRaw} : {}),
            ...(draft.publishedDate
              ? {publishedDate: draft.publishedDate}
              : {}),
            ...(draft.pageCount ? {pageCount: draft.pageCount} : {}),
            ...(typeof draft.primaryGenre === 'string'
              ? {primaryGenre: draft.primaryGenre}
              : {}),
            ...(draft.subgenres ? {subgenres: draft.subgenres} : {}),
            ...(draft.isCustomPrimary !== undefined
              ? {isCustomPrimary: draft.isCustomPrimary}
              : {}),
            ...(typeof draft.series === 'string' ? {series: draft.series} : {}),
            ...(typeof draft.synopsis === 'string'
              ? {synopsis: draft.synopsis}
              : {}),
            enrichmentStatus: {
              ...(draft.series === null ? {series: 'unsupported'} : {}),
              ...(draft.synopsis === null ? {synopsis: 'unsupported'} : {}),
              ...(draft.primaryGenre === null ? {genre: 'unsupported'} : {}),
            },
          },
        });
      }

      if (enrichableDrafts.length > 0) {
        try {
          const summary = await enrichmentOrchestrator.runForDrafts({
            drafts: enrichableDrafts.map(entry => entry.book),
            requestedKinds: STAGING_ENRICHMENT_KINDS,
            priority,
            allowAiFallback: options.allowAiFallback,
            signal: controller.signal,
          });
          const enrichedById = new Map(
            summary.books.map(book => [book.id, book]),
          );

          for (const {idx, book} of enrichableDrafts) {
            const draft = working[idx];
            const enriched = enrichedById.get(book.id);
            if (!enriched) {
              continue;
            }
            const enrichedCover = cleanOptionalText(enriched.coverUrl);
            if (!draft.coverUrl && isValidCatalogCoverUrl(enrichedCover)) {
              draft.coverUrl = enrichedCover;
            }
            const enrichedIsbn = cleanOptionalText(enriched.isbn);
            if (!draft.isbn && enrichedIsbn) {
              draft.isbn = enrichedIsbn.slice(0, 64);
              draft.cleanIsbn = normalizeIsbnForDedupe(draft.isbn) || undefined;
            }
            const enrichedPubDate = cleanOptionalText(enriched.publishedDate);
            if (!draft.publishedDate && enrichedPubDate) {
              draft.publishedDate = enrichedPubDate.slice(0, 100);
            }
            if (
              !draft.pageCount &&
              typeof enriched.pageCount === 'number' &&
              enriched.pageCount >= 1
            ) {
              draft.pageCount = Math.floor(enriched.pageCount);
            }
            const enrichedSynopsis = cleanOptionalText(enriched.synopsis);
            if (draft.synopsis === undefined && enrichedSynopsis) {
              draft.synopsis = enrichedSynopsis.slice(0, 50000);
            }
            const enrichedSeries = cleanOptionalText(enriched.series);
            if (draft.series === undefined && enrichedSeries) {
              draft.series = enrichedSeries.slice(0, 300);
            }
            const enrichedGenre = cleanOptionalText(enriched.primaryGenre);
            if (draft.primaryGenre === undefined && enrichedGenre) {
              draft.primaryGenre = enrichedGenre.slice(0, 200);
              if (
                (!draft.subgenres || draft.subgenres.length === 0) &&
                Array.isArray(enriched.subgenres) &&
                enriched.subgenres.length > 0
              ) {
                draft.subgenres = enriched.subgenres.slice(0, 50);
              }
              if (enriched.isCustomPrimary !== undefined) {
                draft.isCustomPrimary = enriched.isCustomPrimary;
              }
            }

            const newSources = summary.sourcesByBookId.get(book.id);
            if (newSources && newSources.length > 0) {
              draft.sources = Array.from(
                new Set([...(draft.sources ?? []), ...newSources]),
              ).slice(0, 30);
            }
            const fieldSources = summary.fieldSourcesByBookId.get(book.id);
            if (fieldSources && Object.keys(fieldSources).length > 0) {
              draft.fieldSources = {
                ...fieldSources,
                ...(draft.fieldSources ?? {}),
              };
            }
          }
        } catch {
          // Non-fatal: retain caller-supplied draft metadata on timeout or error
        }
      }
    }
  } finally {
    clearTimeout(timeoutId);
  }

  for (const draft of working) {
    draft.dedupeKey =
      computeBookDedupeKey(draft.title, draft.author) || undefined;
    draft.enrichmentStatus = computeStagedEnrichmentStatus(draft);
  }

  return working;
}
