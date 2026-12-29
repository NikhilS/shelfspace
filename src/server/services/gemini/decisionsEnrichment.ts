import {type Decisions} from '@google/genai';
import {
  GENRE_CONFIDENCE_THRESHOLD,
  GEO_CONFIDENCE_THRESHOLD,
  SERIES_STANDALONE_NOUL_THRESHOLD,
  TEMPORAL_CONFIDENCE_THRESHOLD,
} from '../../../constants/enrichment';
import {
  appendGeoStage1Questions,
  appendGeoStage2Questions,
  resolveGeoStage1Book,
  resolveGeoStage2Book,
  type Stage1BookGeoResolution,
} from '../../../constants/geo';
import {
  BOOK_TAXONOMY,
  type PrimaryGenreKey,
  sanitizeGenrePayload,
} from '../../../constants/taxonomy';
import {
  CHRONOLOGICAL_BUCKET_CRITERIA,
  HISTORICAL_ERA_CRITERIA,
  resolveTemporalFromDecisions,
} from '../../../constants/temporalCatalog';
import type {
  DecisionAnswerPayload,
  DecisionChoiceAnswer,
  DecisionNoulAnswer,
} from '../../../schemas/decisions';
import type {GeoCountrySetting} from '../../../schemas/readingState';
import type {SchedulePriority} from '../scheduler';
import {decideWithLimiter, handleGeminiError, isApiKeyError} from './client';
import {serverLogger} from '../../logging/logger';

export interface ClassifiedBookGenre {
  id: string;
  primaryGenre: string;
  subgenres?: string[];
  isCustomPrimary?: boolean;
  confidence?: number;
}

export interface GenreDecisionRubricContext {
  readonly canonicalGenres: readonly string[];
  readonly validCustomGenres: readonly string[];
  readonly primaryCriteria: Record<string, string>;
}

export {
  GENRE_CONFIDENCE_THRESHOLD,
  GEO_CONFIDENCE_THRESHOLD,
  SERIES_STANDALONE_NOUL_THRESHOLD,
  TEMPORAL_CONFIDENCE_THRESHOLD,
};

const ALL_SUBGENRE_CRITERIA: Record<string, string> = (() => {
  const criteria: Record<string, string> = {};
  for (const [genre, subs] of Object.entries(BOOK_TAXONOMY)) {
    if (genre === 'Other') {
      continue;
    }
    for (const sub of subs) {
      criteria[sub] = `Subgenre under ${genre}`;
    }
  }
  return criteria;
})();

export function formatCompactBookCatalog(
  books: Array<{id: string; title: string; author: string; synopsis?: string}>,
  maxSynopsisLength = 350,
): string {
  return books
    .map((book, idx) => {
      const synopsisLine = book.synopsis
        ? ` | Synopsis: ${book.synopsis.slice(0, maxSynopsisLength).replace(/\s+/g, ' ').trim()}`
        : '';
      return `[Book #${idx}] id="${book.id}" | Title: "${book.title}" | Author: "${book.author}"${synopsisLine}`;
    })
    .join('\n');
}

export function buildGenreDecisionRubricContext(
  customGenres?: string[],
): GenreDecisionRubricContext {
  const canonicalGenres = Object.keys(BOOK_TAXONOMY).filter(k => k !== 'Other');
  const validCustomGenres = Array.from(
    new Set(
      (customGenres || [])
        .map(g => g.trim())
        .filter(g => Boolean(g) && g.length <= 120)
        .slice(0, 50),
    ),
  );

  const primaryCriteria: Record<string, string> = {};
  for (const genre of canonicalGenres) {
    const subs = BOOK_TAXONOMY[genre as PrimaryGenreKey];
    primaryCriteria[genre] =
      `Canonical primary genre (subgenres: ${subs.join(', ')})`;
  }
  for (const custom of validCustomGenres) {
    if (!(custom in primaryCriteria) && custom !== 'Other') {
      primaryCriteria[custom] =
        'Custom user-defined library genre (select when the work specifically fits this category)';
    }
  }
  primaryCriteria.Other =
    'Fallback only when the work genuinely defies all canonical and custom genres above';

  return {
    canonicalGenres,
    validCustomGenres,
    primaryCriteria,
  };
}

export function appendGenreDecisionQuestions(
  questions: Record<string, Decisions.Question>,
  book: {title: string; author: string},
  bookIndex: number,
  prefix: string,
  rubricContext: GenreDecisionRubricContext,
): void {
  questions[`${prefix}_primary`] = {
    type: 'choice',
    instructions: `Select the single best-fitting Primary Genre for Book #${bookIndex} ("${book.title}" by ${book.author}).`,
    criteria: rubricContext.primaryCriteria,
  };
  questions[`${prefix}_has_sub`] = {
    type: 'noul',
    instructions: `Does Book #${bookIndex} ("${book.title}" by ${book.author}) clearly belong to one or more specific canonical subgenres within its primary genre?`,
    criteria: {
      true_description:
        'The book clearly matches at least one canonical subgenre of its primary genre.',
      false_description:
        'The book fits a custom genre, Other, or only the broad primary genre.',
    },
  };
  questions[`${prefix}_sub`] = {
    type: 'choice',
    instructions: `Rank the canonical subgenres that best characterize Book #${bookIndex} ("${book.title}" by ${book.author}).`,
    criteria: ALL_SUBGENRE_CRITERIA,
  };
}

export function resolveGenreDecisionFromAnswers(
  bookId: string,
  answers: Record<string, DecisionAnswerPayload>,
  prefix: string,
  rubricContext: GenreDecisionRubricContext,
  options?: {includeConfidence?: boolean},
): ClassifiedBookGenre {
  const primaryAns = answers[`${prefix}_primary`] as
    DecisionChoiceAnswer | undefined;
  const hasSubAns = answers[`${prefix}_has_sub`] as
    DecisionNoulAnswer | undefined;
  const subAns = answers[`${prefix}_sub`] as DecisionChoiceAnswer | undefined;

  const rawPrimary =
    primaryAns?.type === 'choice' ? primaryAns.choice.trim() : 'Other';
  const rawConfidence =
    primaryAns?.type === 'choice'
      ? (primaryAns.probabilities[primaryAns.choice] ??
        primaryAns.confidence ??
        0.5)
      : 0.2;
  const calibratedConfidence =
    rawPrimary === 'Other'
      ? Math.min(rawConfidence, 0.4)
      : Math.min(1, Math.max(0, rawConfidence));

  if (
    rubricContext.validCustomGenres.includes(rawPrimary) &&
    !rubricContext.canonicalGenres.includes(rawPrimary)
  ) {
    return {
      id: bookId,
      primaryGenre: rawPrimary,
      subgenres: [],
      isCustomPrimary: true,
      ...(options?.includeConfidence ? {confidence: calibratedConfidence} : {}),
    };
  }

  const allowedSubs: readonly string[] =
    rawPrimary in BOOK_TAXONOMY
      ? BOOK_TAXONOMY[rawPrimary as PrimaryGenreKey]
      : [];

  const candidateSubgenres: string[] = [];
  const shouldIncludeSubgenres =
    allowedSubs.length > 0 &&
    (!hasSubAns || hasSubAns.type !== 'noul' || hasSubAns.noul >= 0.35);

  if (shouldIncludeSubgenres && subAns?.type === 'choice') {
    const scoredAllowed = allowedSubs
      .map(sub => ({
        sub,
        prob:
          subAns.probabilities[sub] ??
          (subAns.choice === sub ? Math.max(subAns.confidence, 0.25) : 0),
      }))
      .filter(entry => entry.prob >= 0.1)
      .sort((a, b) => b.prob - a.prob)
      .slice(0, 3);

    for (const entry of scoredAllowed) {
      candidateSubgenres.push(entry.sub);
    }
  }

  const sanitized = sanitizeGenrePayload({
    primaryGenre: rawPrimary,
    subgenres: candidateSubgenres,
  });

  const finalConfidence =
    sanitized.primaryGenre === 'Other'
      ? Math.min(calibratedConfidence, 0.4)
      : calibratedConfidence;

  return {
    id: bookId,
    primaryGenre: sanitized.primaryGenre,
    subgenres: sanitized.subgenres,
    isCustomPrimary: sanitized.isCustomPrimary,
    ...(options?.includeConfidence ? {confidence: finalConfidence} : {}),
  };
}

export function appendSeriesGateDecisionQuestions(
  questions: Record<string, Decisions.Question>,
  book: {title: string; author: string},
  bookIndex: number,
  prefix: string,
): void {
  questions[`${prefix}_is_series`] = {
    type: 'noul',
    instructions: `Is Book #${bookIndex} ("${book.title}" by ${book.author}) genuinely an installment in a named multi-book literary series, trilogy, or numbered narrative cycle (NOT a standalone novel, anthology, or publisher classics imprint)?`,
    criteria: {
      true_description:
        'Part of a named multi-volume book series, trilogy, quartet, or recurring-protagonist sequence.',
      false_description:
        'Standalone novel, standalone non-fiction work, essay collection, or generic publisher edition.',
    },
  };
}

export function resolveSeriesGateDecisionFromAnswers(
  answers: Record<string, DecisionAnswerPayload>,
  prefix: string,
  threshold = SERIES_STANDALONE_NOUL_THRESHOLD,
): {isSeriesCandidate: boolean; noul: number} {
  const ans = answers[`${prefix}_is_series`] as DecisionNoulAnswer | undefined;
  const noul = ans?.type === 'noul' ? ans.noul : 0;
  return {
    isSeriesCandidate: ans?.type === 'noul' && noul >= threshold,
    noul,
  };
}

export async function classifyBooks(
  batch: Array<{id: string; title: string; author: string; synopsis?: string}>,
  options?: {
    priority?: SchedulePriority;
    tenantKey?: string;
    signal?: AbortSignal;
    customGenres?: string[];
    includeConfidence?: boolean;
  },
): Promise<ClassifiedBookGenre[]> {
  try {
    if (!batch || batch.length === 0) {
      return [];
    }

    const rubricContext = buildGenreDecisionRubricContext(
      options?.customGenres,
    );

    const questions: Record<string, Decisions.Question> = {};
    batch.forEach((book, idx) => {
      appendGenreDecisionQuestions(
        questions,
        book,
        idx,
        `b${idx}`,
        rubricContext,
      );
    });

    const sharedInput = `You are an expert library cataloger classifying books into a standardized literary taxonomy.\n\nBooks to classify:\n${formatCompactBookCatalog(batch, 300)}`;

    const answers = await decideWithLimiter(
      {
        input: sharedInput,
        questions,
        operation: 'gemini.classifyBooks',
      },
      {
        priority: options?.priority ?? 'BATCH',
        tenantKey: options?.tenantKey,
        signal: options?.signal,
      },
    );

    return batch.map((book, idx) =>
      resolveGenreDecisionFromAnswers(
        book.id,
        answers,
        `b${idx}`,
        rubricContext,
        {
          includeConfidence: options?.includeConfidence,
        },
      ),
    );
  } catch (error) {
    if (isApiKeyError(error)) {
      serverLogger.info(
        'Book classification is pending valid GEMINI_API_KEY configuration.',
      );
      throw error;
    }
    handleGeminiError(error);
  }
}

export interface BatchExtractedGeoBookResult {
  id: string;
  isNonEarth: boolean;
  countries: GeoCountrySetting[];
  confidence?: number;
}

export interface BatchExtractedGeoResponse {
  enrichment: BatchExtractedGeoBookResult[];
}

/**
 * Extracts hierarchical Earth settings (`Country -> Sublocations`) in two calibrated
 * `gemini-decision-2` passes:
 * - Stage 1: Evaluates `non_earth` and 10 balanced world sub-regions to identify 1..5 countries per book.
 * - Stage 2: For matched countries that define sublocations, evaluates whether the work is specific
 *   to cities/states/regions (vs. nationwide) and resolves 1..4 sublocations strictly within each country.
 */
export async function extractBookGeoMetadataBatch(
  books: Array<{id: string; title: string; author: string; synopsis?: string}>,
  options?: {
    priority?: SchedulePriority;
    tenantKey?: string;
    signal?: AbortSignal;
    includeConfidence?: boolean;
  },
): Promise<BatchExtractedGeoResponse | null> {
  if (!books || books.length === 0) {
    return {enrichment: []};
  }

  try {
    const stage1Questions: Record<string, Decisions.Question> = {};
    books.forEach((book, idx) => {
      appendGeoStage1Questions(stage1Questions, book, idx, `b${idx}`);
    });

    const catalogBlock = formatCompactBookCatalog(books, 400);
    const stage1Input = `You are an authoritative literary geographer determining the real-world Earth countries (or modern national equivalents for historical empires) where each book's story or subject takes place. Never count publisher headquarters or author residences unless the book itself takes place there.\n\nBooks to analyze:\n${catalogBlock}`;

    const stage1Answers = await decideWithLimiter(
      {
        input: stage1Input,
        questions: stage1Questions,
        operation: 'gemini.extractBookGeoMetadataBatch.stage1',
      },
      {
        priority: options?.priority ?? 'BATCH',
        tenantKey: options?.tenantKey,
        signal: options?.signal,
      },
    );

    const stage1Resolutions: Stage1BookGeoResolution[] = books.map(
      (book, idx) =>
        resolveGeoStage1Book(
          book.id,
          idx,
          book.title,
          stage1Answers,
          `b${idx}`,
        ),
    );

    const stage2Questions: Record<string, Decisions.Question> = {};
    let stage2PairCount = 0;
    stage1Resolutions.forEach((res, idx) => {
      if (res.isNonEarth || res.matchedCountries.length === 0) {
        return;
      }
      stage2PairCount += appendGeoStage2Questions(
        stage2Questions,
        books[idx],
        idx,
        `b${idx}`,
        res.matchedCountries,
      );
    });

    let stage2Answers: Record<string, DecisionAnswerPayload> = {};
    if (stage2PairCount > 0 && !options?.signal?.aborted) {
      const stage2Input = `You are an authoritative literary geographer refining each book's narrative settings within its already-identified countries. Distinguish works set broadly nationwide from works anchored in specific cities, states, provinces, or regions.\n\nBooks to analyze:\n${catalogBlock}`;

      stage2Answers = await decideWithLimiter(
        {
          input: stage2Input,
          questions: stage2Questions,
          operation: 'gemini.extractBookGeoMetadataBatch.stage2',
        },
        {
          priority: options?.priority ?? 'BATCH',
          signal: options?.signal,
        },
      );
    }

    const enrichment: BatchExtractedGeoBookResult[] = stage1Resolutions.map(
      (res, idx) =>
        resolveGeoStage2Book(res, stage2Answers, `b${idx}`, {
          includeConfidence: options?.includeConfidence,
        }),
    );

    return {enrichment};
  } catch (err) {
    if (isApiKeyError(err)) {
      serverLogger.info(
        'Geo metadata Decisions extraction is pending valid GEMINI_API_KEY configuration.',
      );
      return null;
    }
    handleGeminiError(err);
  }
}

export interface TemporalBookResult {
  id: string;
  isNonHistorical: boolean;
  startYear?: number;
  endYear?: number;
  eraName?: string;
  rationale?: string;
  confidence?: number;
}

export interface BatchTemporalResponse {
  enrichment: TemporalBookResult[];
}

export async function extractBookTemporalMetadataBatch(
  books: Array<{id: string; title: string; author: string; synopsis?: string}>,
  options?: {
    priority?: SchedulePriority;
    tenantKey?: string;
    signal?: AbortSignal;
    includeConfidence?: boolean;
  },
): Promise<BatchTemporalResponse | null> {
  if (!books || books.length === 0) {
    return {enrichment: []};
  }

  try {
    const questions: Record<string, Decisions.Question> = {};
    books.forEach((book, idx) => {
      const prefix = `b${idx}`;
      questions[`${prefix}_non_hist`] = {
        type: 'noul',
        instructions: `Is Book #${idx} ("${book.title}" by ${book.author}) devoid of a real-world Earth historical or chronological era (e.g., secondary-world fantasy, far-future deep-space sci-fi after 2100 CE, or timeless technical/reference/philosophical guidebooks)?`,
        criteria: {
          true_description:
            'Secondary-world fantasy, far-future sci-fi, or abstract reference/philosophy/self-help without a chronological narrative era.',
          false_description:
            'Possesses a real-world historical or contemporary Earth timeline between 10,000 BCE and 2099 CE.',
        },
      };
      questions[`${prefix}_era`] = {
        type: 'choice',
        instructions: `Select the primary historical or literary era in which Book #${idx} ("${book.title}" by ${book.author}) takes place (based on story events, NOT publication date unless contemporary).`,
        criteria: HISTORICAL_ERA_CRITERIA,
      };
      questions[`${prefix}_start`] = {
        type: 'choice',
        instructions: `Select the chronological period or decade when the core events of Book #${idx} ("${book.title}" by ${book.author}) BEGIN.`,
        criteria: CHRONOLOGICAL_BUCKET_CRITERIA,
      };
      questions[`${prefix}_end`] = {
        type: 'choice',
        instructions: `Select the chronological period or decade when the core events of Book #${idx} ("${book.title}" by ${book.author}) CONCLUDE (within 100 years of the start).`,
        criteria: CHRONOLOGICAL_BUCKET_CRITERIA,
      };
    });

    const sharedInput = `You are an academic literary historian determining the chronological Earth timeline and historical era of each book's events.\n\nBooks to analyze:\n${formatCompactBookCatalog(books, 400)}`;

    const answers = await decideWithLimiter(
      {
        input: sharedInput,
        questions,
        operation: 'gemini.extractBookTemporalMetadataBatch',
      },
      {
        priority: options?.priority ?? 'BATCH',
        tenantKey: options?.tenantKey,
        signal: options?.signal,
      },
    );

    const enrichment: TemporalBookResult[] = books.map((book, idx) =>
      resolveTemporalFromDecisions(book.id, answers, `b${idx}`, {
        includeConfidence: options?.includeConfidence,
      }),
    );

    return {enrichment};
  } catch (err) {
    if (isApiKeyError(err)) {
      serverLogger.info(
        'Temporal metadata Decisions extraction is pending valid GEMINI_API_KEY configuration.',
      );
      return null;
    }
    handleGeminiError(err);
  }
}

export async function gateSeriesCandidatesWithDecisions(
  books: Array<{id: string; title: string; author: string; synopsis?: string}>,
  options?: {
    priority?: SchedulePriority;
    tenantKey?: string;
    signal?: AbortSignal;
  },
): Promise<Set<string>> {
  if (!books || books.length === 0) {
    return new Set();
  }

  const questions: Record<string, Decisions.Question> = {};
  books.forEach((book, idx) => {
    appendSeriesGateDecisionQuestions(questions, book, idx, `b${idx}`);
  });

  const sharedInput = `You are a meticulous bibliographer identifying which books belong to a named multi-volume series.\n\nBooks to inspect:\n${formatCompactBookCatalog(books, 280)}`;

  const answers = await decideWithLimiter(
    {
      input: sharedInput,
      questions,
      operation: 'gemini.gateSeriesCandidates',
    },
    {
      priority: options?.priority ?? 'BATCH',
      signal: options?.signal,
    },
  );

  const passedIds = new Set<string>();
  books.forEach((book, idx) => {
    const resolved = resolveSeriesGateDecisionFromAnswers(answers, `b${idx}`);
    if (resolved.isSeriesCandidate) {
      passedIds.add(book.id);
    }
  });

  return passedIds;
}

export interface AuthorAdjudicationVariantInput {
  rawName: string;
  bookCount: number;
  sampleTitles: string[];
}

export interface BookAdjudicationCandidateInput {
  id: string;
  title: string;
  author?: string;
  isbn?: string;
  series?: string;
  publishedDate?: string;
  pageCount?: number;
  hasCover?: boolean;
  hasSynopsis?: boolean;
}

export type DedupeAdjudicationClusterInput =
  | {
      clusterSignature: string;
      kind: 'author';
      variants: AuthorAdjudicationVariantInput[];
    }
  | {
      clusterSignature: string;
      kind: 'book';
      books: BookAdjudicationCandidateInput[];
    };

export interface AdjudicatedDedupeClusterResult {
  clusterSignature: string;
  isDuplicate: boolean;
  calibratedConfidence: number;
  preferredWinner?: string;
}

const ADJUDICATION_SUB_BATCH_SIZE = 12;

async function adjudicateSubBatch(
  batch: DedupeAdjudicationClusterInput[],
  options?: {
    priority?: SchedulePriority;
    signal?: AbortSignal;
  },
): Promise<AdjudicatedDedupeClusterResult[]> {
  const questions: Record<string, Decisions.Question> = {};
  const clusterDescriptions = batch.map((cluster, idx) => {
    const prefix = `c${idx}`;

    if (cluster.kind === 'author') {
      const winnerCriteria: Record<string, string> = {};
      const lines = cluster.variants.slice(0, 10).map(v => {
        const samples =
          v.sampleTitles.length > 0
            ? `Sample books: ${v.sampleTitles.map(t => `"${t}"`).join(', ')}`
            : 'No sample titles';
        const desc = `"${v.rawName}" (${v.bookCount} ${v.bookCount === 1 ? 'book' : 'books'}) | ${samples}`;
        winnerCriteria[v.rawName] = desc;
        return `  - [${v.rawName}] ${desc}`;
      });

      questions[`${prefix}_same`] = {
        type: 'noul',
        instructions: `In Author Candidate Cluster #${idx}, do ALL listed author name spellings refer to the EXACT SAME real-world author (or identical co-author team), taking their sample book titles into account, rather than distinct people (e.g., relatives sharing a surname, unrelated writers, or intentionally separate literary personas)?`,
        criteria: {
          true_description:
            'All listed spellings refer to the exact same real-world author or co-author team (initial formatting, transliteration, middle name omission, or minor spelling variation).',
          false_description:
            'Distinct real-world people (e.g., father and son, siblings, unrelated authors sharing a surname) or distinct co-author memberships.',
        },
      };

      questions[`${prefix}_winner`] = {
        type: 'choice',
        instructions: `If Author Candidate Cluster #${idx} represents the same author, select the cleanest standard published bibliographic spelling.`,
        criteria: winnerCriteria,
      };

      return `Author Candidate Cluster #${idx} (sig="${cluster.clusterSignature}"):\n${lines.join('\n')}`;
    }

    const survivorCriteria: Record<string, string> = {};
    const lines = cluster.books.slice(0, 12).map(book => {
      const metaParts = [
        `Title: "${book.title}"`,
        `Author: "${book.author || 'Unknown'}"`,
        book.isbn ? `ISBN: ${book.isbn}` : 'No ISBN',
        book.series ? `Series: ${book.series}` : '',
        book.publishedDate ? `Published: ${book.publishedDate}` : '',
        book.pageCount ? `Pages: ${book.pageCount}` : '',
        book.hasCover ? 'Has Cover' : 'Missing Cover',
        book.hasSynopsis ? 'Has Synopsis' : 'Missing Synopsis',
      ].filter(Boolean);
      const summary = metaParts.join(' | ');
      survivorCriteria[book.id] = summary;
      return `  - [${book.id}] ${summary}`;
    });

    questions[`${prefix}_same`] = {
      type: 'noul',
      instructions: `In Book Candidate Cluster #${idx}, are ALL listed records editions or duplicate entries of the EXACT SAME underlying book/literary work (as opposed to distinct sequels like Volume 1 vs Volume 2, a companion study guide, a box set vs single volume, or different works by the same author)?`,
      criteria: {
        true_description:
          'Same underlying literary work (e.g., hardcover vs paperback, subtitle variation, or re-imported duplicate record).',
        false_description:
          'Distinct works—such as different numbered volumes in a series, companion books, omnibus vs single volume, or unrelated books.',
      },
    };

    questions[`${prefix}_winner`] = {
      type: 'choice',
      instructions: `If Book Candidate Cluster #${idx} represents duplicate records of the same book, select the single cleanest, most complete canonical edition record ID to keep as the primary survivor.`,
      criteria: survivorCriteria,
    };

    return `Book Candidate Cluster #${idx} (sig="${cluster.clusterSignature}"):\n${lines.join('\n')}`;
  });

  const sharedInput = `You are a precision library catalog deduplication adjudicator for both author names and book editions.\n\n${clusterDescriptions.join('\n\n')}`;

  const answers = await decideWithLimiter(
    {
      input: sharedInput,
      questions,
      operation: 'gemini.adjudicateDeduplicationClusters',
    },
    {
      priority: options?.priority ?? 'INTERACTIVE',
      signal: options?.signal,
    },
  );

  return batch.map((cluster, idx) => {
    const prefix = `c${idx}`;
    const sameAns = answers[`${prefix}_same`] as DecisionNoulAnswer | undefined;
    const winnerAns = answers[`${prefix}_winner`] as
      DecisionChoiceAnswer | undefined;

    const sameProb = sameAns?.type === 'noul' ? sameAns.noul : 0.88;
    const isDuplicate = sameProb >= 0.5;
    const calibratedConfidence = Math.min(
      99,
      Math.max(1, Math.round(sameProb * 100)),
    );

    const validChoices = new Set(
      cluster.kind === 'author'
        ? cluster.variants.map(v => v.rawName)
        : cluster.books.map(b => b.id),
    );
    const defaultWinner =
      cluster.kind === 'author'
        ? cluster.variants[0]?.rawName
        : cluster.books[0]?.id;
    const preferredWinner =
      winnerAns?.type === 'choice' && validChoices.has(winnerAns.choice)
        ? winnerAns.choice
        : defaultWinner;

    return {
      clusterSignature: cluster.clusterSignature,
      isDuplicate,
      calibratedConfidence,
      preferredWinner,
    };
  });
}

export async function adjudicateDeduplicationClusters(
  clusters: DedupeAdjudicationClusterInput[],
  options?: {
    priority?: SchedulePriority;
    signal?: AbortSignal;
    onSubBatchProgress?: (progress: {
      verifiedCount: number;
      totalCount: number;
      batchResults: AdjudicatedDedupeClusterResult[];
    }) => void;
  },
): Promise<AdjudicatedDedupeClusterResult[]> {
  if (!clusters || clusters.length === 0) {
    return [];
  }

  const validClusters = clusters
    .filter(c =>
      c.kind === 'author'
        ? Array.isArray(c.variants) && c.variants.length >= 2
        : Array.isArray(c.books) && c.books.length >= 2,
    )
    .slice(0, 60);

  if (validClusters.length === 0) {
    return [];
  }

  const allResults: AdjudicatedDedupeClusterResult[] = [];

  try {
    for (
      let i = 0;
      i < validClusters.length;
      i += ADJUDICATION_SUB_BATCH_SIZE
    ) {
      if (options?.signal?.aborted) {
        break;
      }
      const slice = validClusters.slice(i, i + ADJUDICATION_SUB_BATCH_SIZE);
      const batchResults = await adjudicateSubBatch(slice, {
        priority: options?.priority,
        signal: options?.signal,
      });
      allResults.push(...batchResults);
      options?.onSubBatchProgress?.({
        verifiedCount: allResults.length,
        totalCount: validClusters.length,
        batchResults,
      });
    }
    return allResults;
  } catch (err) {
    if (isApiKeyError(err)) {
      serverLogger.info(
        'Deduplication adjudication is pending valid GEMINI_API_KEY configuration.',
      );
      return validClusters.map(c => ({
        clusterSignature: c.clusterSignature,
        isDuplicate: true,
        calibratedConfidence: 88,
        preferredWinner:
          c.kind === 'author' ? c.variants[0]?.rawName : c.books[0]?.id,
      }));
    }
    handleGeminiError(err);
  }
}
