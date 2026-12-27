import type {Decisions} from '@google/genai';
import type {
  DecisionAnswerPayload,
  DecisionChoiceAnswer,
  DecisionNoulAnswer,
} from '../../schemas/decisions';
import type {
  GeoCountrySetting,
  GeoMacroRegion,
  GeoSublocation,
} from '../../schemas/readingState';
import {
  STAGE1_GEO_BUCKETS,
  WORLD_COUNTRIES,
  type Stage1GeoBucketId,
  type Stage1GeoBucketMeta,
  type WorldCountryEntry,
} from './worldCountries';
import {
  WORLD_SUBLOCATIONS,
  type SublocationAdminLevel,
  type WorldSublocationEntry,
} from './worldSublocations';

export {
  STAGE1_GEO_BUCKETS,
  WORLD_COUNTRIES,
  WORLD_SUBLOCATIONS,
  type Stage1GeoBucketId,
  type Stage1GeoBucketMeta,
  type SublocationAdminLevel,
  type WorldCountryEntry,
  type WorldSublocationEntry,
};

/**
 * Calibrated Gemini Decision 2 (`gemini-decision-2`) thresholds.
 * Decision 2 returns `noul` over the full `[0, 1]` range with sharper Brier
 * calibration (`0.138` vs `0.175`), allowing clean separation between active
 * settings, secondary co-settings, and nationwide vs. city-specific works.
 */
export const GEO_D2_THRESHOLDS = {
  NON_EARTH_NOUL: 0.6,
  BUCKET_ACTIVE_NOUL: 0.52,
  BUCKET_HIGH_CONFIDENCE_NOUL: 0.68,
  PRIMARY_COUNTRY_MIN_PROB: 0.25,
  SECONDARY_COUNTRY_MIN_PROB: 0.18,
  SECONDARY_COUNTRY_MIN_COMBINED: 0.14,
  FALLBACK_COUNTRY_MIN_COMBINED: 0.15,
  MAX_COUNTRIES_PER_BUCKET: 3,
  MAX_COUNTRIES_PER_BOOK: 5,
  SUBLOCATION_SPECIFIC_NOUL: 0.5,
  PRIMARY_SUBLOCATION_MIN_PROB: 0.2,
  SECONDARY_SUBLOCATION_MIN_PROB: 0.14,
  MAX_SUBLOCATIONS_PER_COUNTRY: 4,
} as const;

const COUNTRY_BY_CODE = new Map<string, WorldCountryEntry>(
  WORLD_COUNTRIES.map(entry => [entry.countryCode, entry]),
);

const COUNTRIES_BY_BUCKET = new Map<Stage1GeoBucketId, WorldCountryEntry[]>();
for (const bucket of STAGE1_GEO_BUCKETS) {
  COUNTRIES_BY_BUCKET.set(bucket.id, []);
}
for (const country of WORLD_COUNTRIES) {
  COUNTRIES_BY_BUCKET.get(country.bucket)?.push(country);
}

const STAGE1_BUCKET_CRITERIA = new Map<
  Stage1GeoBucketId,
  Record<string, string>
>();
for (const bucket of STAGE1_GEO_BUCKETS) {
  const countries = COUNTRIES_BY_BUCKET.get(bucket.id) ?? [];
  STAGE1_BUCKET_CRITERIA.set(
    bucket.id,
    Object.fromEntries(
      countries.map(country => [
        country.countryCode,
        `${country.name} — ${country.hint}`,
      ]),
    ),
  );
}

const SUBLOCATIONS_BY_COUNTRY = new Map<string, WorldSublocationEntry[]>();
const SUBLOCATION_BY_ID = new Map<string, WorldSublocationEntry>();
for (const sub of WORLD_SUBLOCATIONS) {
  SUBLOCATION_BY_ID.set(sub.id, sub);
  const existing = SUBLOCATIONS_BY_COUNTRY.get(sub.countryCode);
  if (existing) {
    existing.push(sub);
  } else {
    SUBLOCATIONS_BY_COUNTRY.set(sub.countryCode, [sub]);
  }
}

const STAGE2_COUNTRY_CRITERIA = new Map<string, Record<string, string>>();
for (const [countryCode, subs] of SUBLOCATIONS_BY_COUNTRY.entries()) {
  if (subs.length < 2) {
    continue;
  }
  STAGE2_COUNTRY_CRITERIA.set(
    countryCode,
    Object.fromEntries(
      subs.map(sub => [
        sub.id,
        `${sub.name} (${sub.adminLevel}) — ${sub.hint}`,
      ]),
    ),
  );
}

export function findWorldCountryByCode(
  countryCode: string,
): WorldCountryEntry | undefined {
  return COUNTRY_BY_CODE.get(countryCode.toUpperCase());
}

export function getCountriesForBucket(
  bucketId: Stage1GeoBucketId,
): readonly WorldCountryEntry[] {
  return COUNTRIES_BY_BUCKET.get(bucketId) ?? [];
}

export function getStage1BucketCriteria(
  bucketId: Stage1GeoBucketId,
): Record<string, string> {
  return STAGE1_BUCKET_CRITERIA.get(bucketId) ?? {};
}

export function getSublocationsForCountry(
  countryCode: string,
): readonly WorldSublocationEntry[] {
  return SUBLOCATIONS_BY_COUNTRY.get(countryCode.toUpperCase()) ?? [];
}

export function getStage2CountryCriteria(
  countryCode: string,
): Record<string, string> | undefined {
  return STAGE2_COUNTRY_CRITERIA.get(countryCode.toUpperCase());
}

export function findWorldSublocationById(
  id: string,
): WorldSublocationEntry | undefined {
  return SUBLOCATION_BY_ID.get(id);
}

function asNoul(
  answer: DecisionAnswerPayload | undefined,
): DecisionNoulAnswer | undefined {
  return answer?.type === 'noul' ? answer : undefined;
}

function asChoice(
  answer: DecisionAnswerPayload | undefined,
): DecisionChoiceAnswer | undefined {
  return answer?.type === 'choice' ? answer : undefined;
}

export interface Stage1MatchedCountry {
  country: WorldCountryEntry;
  weight: number;
  calibratedProb: number;
}

export interface Stage1BookGeoResolution {
  id: string;
  bookIndex: number;
  title: string;
  isNonEarth: boolean;
  matchedCountries: Stage1MatchedCountry[];
  confidence: number;
}

export interface ResolvedHierarchicalGeoBook {
  id: string;
  isNonEarth: boolean;
  countries: GeoCountrySetting[];
  confidence?: number;
}

/**
 * Appends Stage 1 Decisions 2 questions for a single book:
 * 1 `non_earth` gate + 10 balanced sub-region `(active noul, country choice)` pairs (21 Qs/book).
 */
export function appendGeoStage1Questions(
  questions: Record<string, Decisions.Question>,
  book: {title: string; author: string},
  bookIndex: number,
  prefix: string,
): void {
  questions[`${prefix}_non_earth`] = {
    type: 'noul',
    instructions: `Is Book #${bookIndex} ("${book.title}" by ${book.author}) set ENTIRELY outside real-world Earth geography (e.g., fictional fantasy realms like Middle-earth/Westeros, off-world sci-fi planets/deep space, or abstract philosophical/technical/self-help works with no geographic setting)? Never count publisher headquarters or author residence unless the book itself takes place there.`,
    criteria: {
      true_description:
        'Entirely non-Earth fictional world, deep space, or abstract non-fiction with no real-world Earth setting.',
      false_description:
        'Takes place in one or more real-world countries, historic empires mapped to modern nations, Antarctica, or Earth oceans.',
    },
  };

  for (const bucket of STAGE1_GEO_BUCKETS) {
    questions[`${prefix}_r_${bucket.id}_active`] = {
      type: 'noul',
      instructions: `Does a meaningful part of Book #${bookIndex} ("${book.title}" by ${book.author}) take place in ${bucket.label} (${bucket.description})?`,
      criteria: {
        true_description: `Core plot, historical subject, or narrative events of Book #${bookIndex} occur in ${bucket.label}.`,
        false_description: `Book #${bookIndex} does not take place in ${bucket.label}.`,
      },
    };
    questions[`${prefix}_r_${bucket.id}_country`] = {
      type: 'choice',
      instructions: `If Book #${bookIndex} ("${book.title}" by ${book.author}) has settings in ${bucket.label}, select the country (or modern equivalent for historical empires) where the book takes place.`,
      criteria: getStage1BucketCriteria(bucket.id),
    };
  }
}

/**
 * Resolves Stage 1 Decisions 2 answers for a single book into either `isNonEarth`
 * or 1..5 ranked countries ready for Stage 2 sublocation refinement.
 */
export function resolveGeoStage1Book(
  bookId: string,
  bookIndex: number,
  bookTitle: string,
  answers: Record<string, DecisionAnswerPayload>,
  prefix: string,
): Stage1BookGeoResolution {
  const nonEarth = asNoul(answers[`${prefix}_non_earth`]);
  if (nonEarth && nonEarth.noul >= GEO_D2_THRESHOLDS.NON_EARTH_NOUL) {
    return {
      id: bookId,
      bookIndex,
      title: bookTitle,
      isNonEarth: true,
      matchedCountries: [],
      confidence: Math.min(1, Math.max(0, nonEarth.noul)),
    };
  }

  const matchedByCode = new Map<string, Stage1MatchedCountry>();
  let highestFallback: Stage1MatchedCountry | null = null;

  for (const bucket of STAGE1_GEO_BUCKETS) {
    const activeAns = asNoul(answers[`${prefix}_r_${bucket.id}_active`]);
    const countryAns = asChoice(answers[`${prefix}_r_${bucket.id}_country`]);
    if (!countryAns) {
      continue;
    }

    const bucketProb = activeAns ? activeAns.noul : 0.4;
    const winningCountry = findWorldCountryByCode(countryAns.choice);
    const winningProb =
      countryAns.probabilities[countryAns.choice] ??
      countryAns.confidence ??
      0.5;
    const winningCalibrated = Math.min(
      1,
      Math.max(
        0,
        bucketProb * Math.max(winningProb, countryAns.confidence ?? 0),
      ),
    );

    if (winningCountry) {
      const combined = bucketProb * Math.max(winningProb, 0.25);
      if (!highestFallback || combined > highestFallback.weight) {
        highestFallback = {
          country: winningCountry,
          weight: combined,
          calibratedProb: winningCalibrated,
        };
      }

      if (
        bucketProb >= GEO_D2_THRESHOLDS.BUCKET_ACTIVE_NOUL &&
        (winningProb >= GEO_D2_THRESHOLDS.PRIMARY_COUNTRY_MIN_PROB ||
          bucketProb >= GEO_D2_THRESHOLDS.BUCKET_HIGH_CONFIDENCE_NOUL)
      ) {
        matchedByCode.set(winningCountry.countryCode, {
          country: winningCountry,
          weight: combined + 0.05,
          calibratedProb: winningCalibrated,
        });
      }
    }

    if (bucketProb >= GEO_D2_THRESHOLDS.BUCKET_ACTIVE_NOUL) {
      const secondaryInBucket = Object.entries(countryAns.probabilities)
        .filter(([code, prob]) => {
          if (code === countryAns.choice) {
            return false;
          }
          return (
            prob >= GEO_D2_THRESHOLDS.SECONDARY_COUNTRY_MIN_PROB &&
            bucketProb * prob >=
              GEO_D2_THRESHOLDS.SECONDARY_COUNTRY_MIN_COMBINED
          );
        })
        .sort((a, b) => b[1] - a[1])
        .slice(0, GEO_D2_THRESHOLDS.MAX_COUNTRIES_PER_BUCKET - 1);

      for (const [code, prob] of secondaryInBucket) {
        const matched = findWorldCountryByCode(code);
        if (!matched) {
          continue;
        }
        const weight = bucketProb * prob;
        const existing = matchedByCode.get(matched.countryCode);
        if (!existing || weight > existing.weight) {
          matchedByCode.set(matched.countryCode, {
            country: matched,
            weight,
            calibratedProb: Math.min(1, Math.max(0, weight)),
          });
        }
      }
    }
  }

  if (
    matchedByCode.size === 0 &&
    highestFallback &&
    highestFallback.weight >= GEO_D2_THRESHOLDS.FALLBACK_COUNTRY_MIN_COMBINED
  ) {
    matchedByCode.set(highestFallback.country.countryCode, highestFallback);
  }

  const rankedCountries = Array.from(matchedByCode.values())
    .sort((a, b) => b.weight - a.weight)
    .slice(0, GEO_D2_THRESHOLDS.MAX_COUNTRIES_PER_BOOK);

  if (rankedCountries.length === 0) {
    return {
      id: bookId,
      bookIndex,
      title: bookTitle,
      isNonEarth: true,
      matchedCountries: [],
      confidence: Math.min(0.45, Math.max(0.15, nonEarth?.noul ?? 0.2)),
    };
  }

  return {
    id: bookId,
    bookIndex,
    title: bookTitle,
    isNonEarth: false,
    matchedCountries: rankedCountries,
    confidence: rankedCountries[0]?.calibratedProb ?? 0.5,
  };
}

/**
 * Appends Stage 2 Decisions 2 questions for each matched country that defines >= 2 sublocations.
 * Asks a `specific` noul gate (distinguishing city/state settings from nationwide works)
 * paired with a country-scoped `choice` question over that country's sublocations.
 */
export function appendGeoStage2Questions(
  questions: Record<string, Decisions.Question>,
  book: {title: string; author: string},
  bookIndex: number,
  prefix: string,
  matchedCountries: readonly Stage1MatchedCountry[],
): number {
  let addedPairs = 0;

  for (const matched of matchedCountries) {
    const {countryCode, name: countryName} = matched.country;
    const criteria = getStage2CountryCriteria(countryCode);
    if (!criteria) {
      continue;
    }

    questions[`${prefix}_c_${countryCode}_specific`] = {
      type: 'noul',
      instructions: `Within ${countryName}, does Book #${bookIndex} ("${book.title}" by ${book.author}) take place in one or more specific cities, states, provinces, or named regions (as opposed to being set broadly nationwide / across all of ${countryName} without a specific city or region)?`,
      criteria: {
        true_description: `The story or subject focuses on one or more identifiable cities, states, provinces, or sub-regions inside ${countryName}.`,
        false_description: `The book spans ${countryName} broadly / nationwide as a whole, or no specific city/state inside ${countryName} is central.`,
      },
    };

    questions[`${prefix}_c_${countryCode}_place`] = {
      type: 'choice',
      instructions: `If Book #${bookIndex} ("${book.title}" by ${book.author}) takes place in a specific part of ${countryName}, select the matching city, state, province, or region (prefer specific cities over states/regions when central to the book).`,
      criteria,
    };

    addedPairs += 1;
  }

  return addedPairs;
}

/**
 * Combines Stage 1 countries and Stage 2 per-country sublocations into the canonical
 * hierarchical `ResolvedHierarchicalGeoBook` structure.
 */
export function resolveGeoStage2Book(
  stage1: Stage1BookGeoResolution,
  answers: Record<string, DecisionAnswerPayload>,
  prefix: string,
  options?: {includeConfidence?: boolean},
): ResolvedHierarchicalGeoBook {
  if (stage1.isNonEarth || stage1.matchedCountries.length === 0) {
    return {
      id: stage1.id,
      isNonEarth: true,
      countries: [],
      ...(options?.includeConfidence ? {confidence: stage1.confidence} : {}),
    };
  }

  const cleanTitle = stage1.title.trim() || 'the work';
  const countries: GeoCountrySetting[] = stage1.matchedCountries.map(
    ({country}) => {
      const specificAns = asNoul(
        answers[`${prefix}_c_${country.countryCode}_specific`],
      );
      const placeAns = asChoice(
        answers[`${prefix}_c_${country.countryCode}_place`],
      );

      const sublocations: GeoSublocation[] = [];

      if (
        placeAns &&
        (!specificAns ||
          specificAns.noul >= GEO_D2_THRESHOLDS.SUBLOCATION_SPECIFIC_NOUL)
      ) {
        const picked = new Map<
          string,
          {entry: WorldSublocationEntry; prob: number}
        >();

        const winner = findWorldSublocationById(placeAns.choice);
        const winnerProb =
          placeAns.probabilities[placeAns.choice] ?? placeAns.confidence ?? 0;

        if (
          winner &&
          winner.countryCode === country.countryCode &&
          winnerProb >= GEO_D2_THRESHOLDS.PRIMARY_SUBLOCATION_MIN_PROB
        ) {
          picked.set(winner.id, {entry: winner, prob: winnerProb});
        }

        for (const [subId, prob] of Object.entries(placeAns.probabilities)) {
          if (prob < GEO_D2_THRESHOLDS.SECONDARY_SUBLOCATION_MIN_PROB) {
            continue;
          }
          const matched = findWorldSublocationById(subId);
          if (!matched || matched.countryCode !== country.countryCode) {
            continue;
          }
          const existing = picked.get(matched.id);
          if (!existing || prob > existing.prob) {
            picked.set(matched.id, {entry: matched, prob});
          }
        }

        const rankedSubs = Array.from(picked.values())
          .sort((a, b) => b.prob - a.prob)
          .slice(0, GEO_D2_THRESHOLDS.MAX_SUBLOCATIONS_PER_COUNTRY);

        for (const {entry} of rankedSubs) {
          sublocations.push({
            name: entry.name,
            adminLevel: entry.adminLevel,
            coordinates: {
              lat: entry.coordinates.lat,
              lng: entry.coordinates.lng,
            },
            rationale: `${entry.name} (${entry.adminLevel}) setting in ${country.name} for ${cleanTitle.slice(0, 48)}.`,
          });
        }
      }

      const countryRationale =
        sublocations.length > 0
          ? `Set in ${sublocations.map(s => s.name).join(', ')} (${country.name}) for ${cleanTitle.slice(0, 48)}.`
          : `Nationwide setting in ${country.name} for ${cleanTitle.slice(0, 48)}.`;

      return {
        countryCode: country.countryCode,
        name: country.name,
        macroRegion: country.macroRegion,
        coordinates: {
          lat: country.coordinates.lat,
          lng: country.coordinates.lng,
        },
        rationale: countryRationale,
        sublocations,
      };
    },
  );

  return {
    id: stage1.id,
    isNonEarth: false,
    countries,
    ...(options?.includeConfidence ? {confidence: stage1.confidence} : {}),
  };
}

export function isValidGeoMacroRegion(value: string): value is GeoMacroRegion {
  return (
    value === 'North America' ||
    value === 'Latin America & Caribbean' ||
    value === 'Europe' ||
    value === 'Middle East & North Africa' ||
    value === 'Sub-Saharan Africa' ||
    value === 'South & Central Asia' ||
    value === 'East & Southeast Asia' ||
    value === 'Oceania' ||
    value === 'Polar & High Seas'
  );
}
