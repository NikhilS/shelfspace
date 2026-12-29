import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import {
  CHRONOLOGICAL_BUCKETS,
  HISTORICAL_ERAS,
  resolveTemporalFromDecisions,
} from '../../../constants/temporalCatalog';
import {
  STAGE1_GEO_BUCKETS,
  WORLD_COUNTRIES,
  WORLD_SUBLOCATIONS,
  findWorldCountryByCode,
  getCountriesForBucket,
  getStage1BucketCriteria,
  getStage2CountryCriteria,
  getSublocationsForCountry,
} from '../../../constants/geo';
import {storedBookDocSchema} from '../../../schemas/book';
import {SchemaValidationError} from '../../../schemas/common';
import type {BookRecommendationItem} from '../../../schemas/recommendation';
import {GeoMetadataProvider} from '../metadata';
import * as geolocationMod from '../geolocation';
import * as clientMod from './client';
import {verifyCoverImageWithDecisions} from './covers';
import {
  adjudicateDeduplicationClusters,
  classifyBooks,
  extractBookSeriesBatch,
  extractBookTemporalMetadataBatch,
} from './enrichment';
import {
  rerankCandidatesWithDecisions,
  type TasteRerankProfileInput,
} from './recommendations';
import {
  BookshelfPrescreenError,
  extractBooksFromImage,
  prescreenBookshelfImage,
} from './vision';

describe('Gemini Decisions API (gemini-decision-2) parity & invariant suite', () => {
  const originalKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.GEMINI_API_KEY = 'test-gemini-decision-key';
  });

  afterEach(() => {
    process.env.GEMINI_API_KEY = originalKey;
  });

  describe('Catalog & Rubric Invariants (2..255 option bounds & coordinates)', () => {
    it('keeps every Stage 1 bucket and Stage 2 country catalog in the 2-tier world gazetteer within 2..255 options with valid coordinates', () => {
      expect(WORLD_COUNTRIES.length).toBeGreaterThanOrEqual(190);
      expect(WORLD_SUBLOCATIONS.length).toBeGreaterThanOrEqual(250);

      const seenCountryCodes = new Set<string>();
      for (const country of WORLD_COUNTRIES) {
        expect(country.countryCode).toMatch(/^[A-Z]{2}$/);
        expect(seenCountryCodes.has(country.countryCode)).toBe(false);
        seenCountryCodes.add(country.countryCode);
        expect(country.coordinates.lat).toBeGreaterThanOrEqual(-90);
        expect(country.coordinates.lat).toBeLessThanOrEqual(90);
        expect(country.coordinates.lng).toBeGreaterThanOrEqual(-180);
        expect(country.coordinates.lng).toBeLessThanOrEqual(180);
      }

      for (const bucket of STAGE1_GEO_BUCKETS) {
        const bucketCountries = getCountriesForBucket(bucket.id);
        const criteria = getStage1BucketCriteria(bucket.id);
        expect(bucketCountries.length).toBeGreaterThanOrEqual(
          clientMod.MIN_DECISION_OPTIONS,
        );
        expect(bucketCountries.length).toBeLessThanOrEqual(
          clientMod.MAX_DECISION_OPTIONS,
        );
        expect(Object.keys(criteria)).toHaveLength(bucketCountries.length);
      }

      const seenSubIds = new Set<string>();
      for (const sub of WORLD_SUBLOCATIONS) {
        expect(seenSubIds.has(sub.id)).toBe(false);
        seenSubIds.add(sub.id);
        expect(findWorldCountryByCode(sub.countryCode)).toBeDefined();
        expect(sub.coordinates.lat).toBeGreaterThanOrEqual(-90);
        expect(sub.coordinates.lat).toBeLessThanOrEqual(90);
        expect(sub.coordinates.lng).toBeGreaterThanOrEqual(-180);
        expect(sub.coordinates.lng).toBeLessThanOrEqual(180);
      }

      for (const country of WORLD_COUNTRIES) {
        const subs = getSublocationsForCountry(country.countryCode);
        const criteria = getStage2CountryCriteria(country.countryCode);
        if (subs.length >= 2) {
          expect(criteria).toBeDefined();
          expect(Object.keys(criteria!)).toHaveLength(subs.length);
          expect(subs.length).toBeLessThanOrEqual(
            clientMod.MAX_DECISION_OPTIONS,
          );
        } else {
          expect(criteria).toBeUndefined();
        }
      }

      expect(findWorldCountryByCode('IN')?.name).toBe('India');
      expect(findWorldCountryByCode('US')?.macroRegion).toBe('North America');
      expect(
        getSublocationsForCountry('IN').some(s => s.name === 'Delhi'),
      ).toBe(true);
    });

    it('keeps HISTORICAL_ERAS and CHRONOLOGICAL_BUCKETS within 2..255 options with monotonic year bounds', () => {
      expect(HISTORICAL_ERAS.length).toBeGreaterThanOrEqual(
        clientMod.MIN_DECISION_OPTIONS,
      );
      expect(HISTORICAL_ERAS.length).toBeLessThanOrEqual(
        clientMod.MAX_DECISION_OPTIONS,
      );

      expect(CHRONOLOGICAL_BUCKETS.length).toBeGreaterThanOrEqual(
        clientMod.MIN_DECISION_OPTIONS,
      );
      expect(CHRONOLOGICAL_BUCKETS.length).toBeLessThanOrEqual(
        clientMod.MAX_DECISION_OPTIONS,
      );

      for (const bucket of CHRONOLOGICAL_BUCKETS) {
        expect(bucket.startYear).toBeLessThanOrEqual(bucket.endYear);
        expect(bucket.startYear).toBeGreaterThanOrEqual(-10000);
        expect(bucket.endYear).toBeLessThanOrEqual(2100);
      }
    });
  });

  describe('GeminiDecisionProvider guards & runtime Zod validation', () => {
    it('enforces question count (1..1000) and criteria option bounds (2..255)', () => {
      expect(() => clientMod.assertValidDecisionQuestions({})).toThrow(
        /between 1 and 1000 questions/,
      );

      expect(() =>
        clientMod.assertValidDecisionQuestions({
          bad_choice: {
            type: 'choice',
            instructions: 'Pick one',
            criteria: {only_one: 'Not enough options'},
          },
        }),
      ).toThrow(/between 2 and 255 options/);

      expect(() =>
        clientMod.assertValidDecisionQuestions({
          bad_score: {
            type: 'score',
            instructions: 'Score it',
            criteria: ['Only level 0'],
          },
        }),
      ).toThrow(/between 2 and 255 rubric levels/);
    });

    it('routes through v1beta, attaches User-Agent header, and validates incoming answers via Zod', async () => {
      const createMock = vi.fn().mockResolvedValueOnce({
        answers: {
          q1: {
            type: 'noul',
            noul: 0.87,
            confidence: 0.87,
          },
        },
      });

      const fakeClient = {
        decisions: {
          create: createMock,
        },
      } as unknown as ReturnType<typeof clientMod.getGeminiDecisionClient>;

      const clientSpy = vi
        .spyOn(clientMod.geminiDecisionProvider, 'createClient')
        .mockReturnValue(fakeClient);

      const answers = await clientMod.geminiDecisionProvider.decide(
        {
          input: 'Test book context',
          questions: {
            q1: {
              type: 'noul',
              instructions: 'Is this valid?',
              criteria: {
                true_description: 'Yes',
                false_description: 'No',
              },
            },
          },
          operation: 'test.decide',
        },
        {priority: 'INTERACTIVE'},
      );

      expect(clientSpy).toHaveBeenCalledTimes(1);
      expect(createMock).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gemini-decision-2',
          api_version: 'v1beta',
        }),
        undefined,
      );
      expect(answers).toEqual({
        q1: {type: 'noul', noul: 0.87, confidence: 0.87},
      });

      // Malformed probability > 1 must trigger SchemaValidationError
      createMock.mockResolvedValueOnce({
        answers: {
          q1: {
            type: 'noul',
            noul: 1.5,
          },
        },
      });

      await expect(
        clientMod.geminiDecisionProvider.decide({
          input: 'Test malformed response',
          questions: {
            q1: {
              type: 'noul',
              instructions: 'Is this valid?',
            },
          },
        }),
      ).rejects.toBeInstanceOf(SchemaValidationError);
    });
  });

  describe('Golden Parity across all 7 Gemini Decisions workflows', () => {
    it('1. classifyBooks enforces canonical subgenres, supports custom genres, and satisfies storedBookDocSchema', async () => {
      vi.spyOn(
        clientMod.geminiDecisionProvider,
        'decide',
      ).mockResolvedValueOnce({
        b0_primary: {
          type: 'choice',
          choice: 'Mystery & Crime',
          confidence: 0.91,
          probabilities: {'Mystery & Crime': 0.91},
        },
        b0_has_sub: {type: 'noul', noul: 0.88},
        b0_sub: {
          type: 'choice',
          choice: 'Hardboiled & Noir',
          confidence: 0.72,
          probabilities: {
            'Hardboiled & Noir': 0.72,
            'Whodunit & Detective': 0.34,
            // Invalid subgenre for Mystery & Crime (belongs to Science Fiction)
            'Space Opera': 0.85,
          },
        },
        b1_primary: {
          type: 'choice',
          choice: 'Weird Campus Gothic',
          confidence: 0.83,
          probabilities: {'Weird Campus Gothic': 0.83},
        },
        b1_has_sub: {type: 'noul', noul: 0.1},
        b1_sub: {
          type: 'choice',
          choice: 'Gothic Horror',
          confidence: 0.6,
          probabilities: {'Gothic Horror': 0.6},
        },
      });

      const res = await classifyBooks(
        [
          {id: 'book-1', title: 'The Big Sleep', author: 'Raymond Chandler'},
          {id: 'book-2', title: 'The Secret History', author: 'Donna Tartt'},
        ],
        {customGenres: ['Weird Campus Gothic']},
      );

      expect(res).toEqual([
        {
          id: 'book-1',
          primaryGenre: 'Mystery & Crime',
          subgenres: ['Hardboiled & Noir', 'Whodunit & Detective'],
          isCustomPrimary: false,
        },
        {
          id: 'book-2',
          primaryGenre: 'Weird Campus Gothic',
          subgenres: [],
          isCustomPrimary: true,
        },
      ]);

      for (const classified of res) {
        const docCheck = storedBookDocSchema.safeParse({
          id: classified.id,
          title: 'Sample Title',
          author: 'Sample Author',
          primaryGenre: classified.primaryGenre,
          subgenres: classified.subgenres,
          isCustomPrimary: classified.isCustomPrimary,
        });
        expect(docCheck.success).toBe(true);
      }
    });

    it('2. extractBookTemporalMetadataBatch handles non-historical gating, inverted buckets, and >100-year clamping', async () => {
      vi.spyOn(
        clientMod.geminiDecisionProvider,
        'decide',
      ).mockResolvedValueOnce({
        b0_non_hist: {type: 'noul', noul: 0.91},
        b1_non_hist: {type: 'noul', noul: 0.05},
        b1_era: {
          type: 'choice',
          choice: 'victorian_gilded_meiji',
          confidence: 0.89,
          probabilities: {victorian_gilded_meiji: 0.89},
        },
        // Deliberately inverted and >100 years apart to verify deterministic clamping
        b1_start: {
          type: 'choice',
          choice: 'decade_1950s',
          confidence: 0.6,
          probabilities: {decade_1950s: 0.6},
        },
        b1_end: {
          type: 'choice',
          choice: 'decade_1810s',
          confidence: 0.7,
          probabilities: {decade_1810s: 0.7},
        },
      });

      const res = await extractBookTemporalMetadataBatch([
        {
          id: 'lotr',
          title: 'The Fellowship of the Ring',
          author: 'J.R.R. Tolkien',
        },
        {id: 'saga', title: 'Century Family Saga', author: 'A. Historian'},
      ]);

      expect(res?.enrichment[0]).toEqual({
        id: 'lotr',
        isNonHistorical: true,
      });

      const clamped = res?.enrichment[1];
      expect(clamped?.isNonHistorical).toBe(false);
      expect(clamped?.startYear).toBe(1810);
      expect(clamped?.endYear).toBe(1910);
      expect(
        (clamped?.endYear ?? 0) - (clamped?.startYear ?? 0),
      ).toBeLessThanOrEqual(100);

      // Direct unit check on resolveTemporalFromDecisions fallback when buckets are omitted
      const fallback = resolveTemporalFromDecisions(
        'b-fallback',
        {
          b0_non_hist: {type: 'noul', noul: 0.1},
          b0_era: {
            type: 'choice',
            choice: 'world_war_ii',
            confidence: 0.95,
            probabilities: {world_war_ii: 0.95},
          },
        },
        'b0',
      );
      expect(fallback).toMatchObject({
        id: 'b-fallback',
        isNonHistorical: false,
        startYear: 1939,
        endYear: 1945,
        eraName: 'World War II',
      });

      // Reconciles BCE start buckets that contradict a CE era classifier choice
      const bceMismatch = resolveTemporalFromDecisions(
        'b-bce-reconcile',
        {
          b0_non_hist: {type: 'noul', noul: 0.05},
          b0_era: {
            type: 'choice',
            choice: 'victorian_gilded_meiji',
            confidence: 0.4,
            probabilities: {victorian_gilded_meiji: 0.4},
          },
          b0_start: {
            type: 'choice',
            choice: 'bce_2000_1901',
            confidence: 0.92,
            probabilities: {bce_2000_1901: 0.92},
          },
        },
        'b0',
      );
      expect(bceMismatch.startYear).toBe(-2000);
      expect(bceMismatch.eraName).toBe('Bronze Age & Ancient Near East');
    });

    it('3. extractBookGeoMetadataBatch + GeoMetadataProvider runs 2-stage Country -> Sublocation resolution (multi-country, multi-city, nationwide, and non-Earth) with ZERO external geocoder calls', async () => {
      const decideSpy = vi
        .spyOn(clientMod.geminiDecisionProvider, 'decide')
        // Stage 1: Country matching across 10 sub-region buckets
        .mockResolvedValueOnce({
          // Book 0: Around the World (GB + EG + IN)
          b0_non_earth: {type: 'noul', noul: 0.0},
          b0_r_western_northern_europe_active: {type: 'noul', noul: 0.96},
          b0_r_western_northern_europe_country: {
            type: 'choice',
            choice: 'GB',
            confidence: 0.94,
            probabilities: {GB: 0.94},
          },
          b0_r_middle_east_north_africa_active: {type: 'noul', noul: 0.88},
          b0_r_middle_east_north_africa_country: {
            type: 'choice',
            choice: 'EG',
            confidence: 0.9,
            probabilities: {EG: 0.9},
          },
          b0_r_south_central_asia_active: {type: 'noul', noul: 0.91},
          b0_r_south_central_asia_country: {
            type: 'choice',
            choice: 'IN',
            confidence: 0.95,
            probabilities: {IN: 0.95},
          },
          // Book 1: India After Gandhi (nationwide India)
          b1_non_earth: {type: 'noul', noul: 0.01},
          b1_r_south_central_asia_active: {type: 'noul', noul: 1.0},
          b1_r_south_central_asia_country: {
            type: 'choice',
            choice: 'IN',
            confidence: 0.99,
            probabilities: {IN: 0.99},
          },
          // Book 2: Dune (Non-Earth)
          b2_non_earth: {type: 'noul', noul: 1.0},
        })
        // Stage 2: Per-country sublocation lookup
        .mockResolvedValueOnce({
          b0_c_GB_specific: {type: 'noul', noul: 0.97},
          b0_c_GB_place: {
            type: 'choice',
            choice: 'gb_london',
            confidence: 0.96,
            probabilities: {gb_london: 0.96},
          },
          b0_c_EG_specific: {type: 'noul', noul: 0.85},
          b0_c_EG_place: {
            type: 'choice',
            choice: 'eg_cairo',
            confidence: 0.72,
            probabilities: {eg_cairo: 0.72, eg_sinai: 0.24},
          },
          b0_c_IN_specific: {type: 'noul', noul: 0.94},
          b0_c_IN_place: {
            type: 'choice',
            choice: 'in_mumbai',
            confidence: 0.61,
            probabilities: {in_mumbai: 0.61, in_kolkata: 0.34},
          },
          // Book 1 is nationwide -> specific noul < 0.50 -> sublocations: []
          b1_c_IN_specific: {type: 'noul', noul: 0.12},
          b1_c_IN_place: {
            type: 'choice',
            choice: 'in_delhi',
            confidence: 0.45,
            probabilities: {in_delhi: 0.45},
          },
        });

      const warmSpy = vi.spyOn(geolocationMod, 'warmGeocodeCacheBulk');
      const geocodeSpy = vi.spyOn(geolocationMod, 'geocodeLocation');
      const cacheBulkSpy = vi.spyOn(geolocationMod, 'cacheGeocodesBulk');

      const provider = new GeoMetadataProvider();
      const outcomes = await provider.enrichBatch([
        {
          id: 'around-world',
          title: 'Around the World in Eighty Days',
          author: 'Jules Verne',
          synopsis:
            'Phileas Fogg travels from London through Suez/Cairo to Bombay and Calcutta.',
        },
        {
          id: 'india-after-gandhi',
          title: 'India After Gandhi',
          author: 'Ramachandra Guha',
          synopsis: 'A comprehensive history of modern India since 1947.',
        },
        {
          id: 'dune',
          title: 'Dune',
          author: 'Frank Herbert',
          synopsis: 'Set on the desert planet Arrakis.',
        },
      ]);

      expect(decideSpy).toHaveBeenCalledTimes(2);
      expect(warmSpy).not.toHaveBeenCalled();
      expect(geocodeSpy).not.toHaveBeenCalled();
      expect(cacheBulkSpy).not.toHaveBeenCalled();

      const aroundWorldOutcome = outcomes.get('around-world')!;
      expect(aroundWorldOutcome.status).toBe('enriched');
      const aroundWorld =
        aroundWorldOutcome.status === 'enriched'
          ? aroundWorldOutcome.value
          : undefined!;
      expect(aroundWorld.isNonEarth).toBe(false);
      expect(aroundWorld.countries.map(c => c.countryCode)).toEqual([
        'GB',
        'IN',
        'EG',
      ]);
      const indiaEntry = aroundWorld.countries.find(
        c => c.countryCode === 'IN',
      )!;
      expect(indiaEntry.sublocations.map(s => s.name)).toEqual([
        'Mumbai',
        'Kolkata',
      ]);

      // Nationwide book keeps country entry with empty sublocations (no hallucinated capital!)
      const indiaHistoryOutcome = outcomes.get('india-after-gandhi')!;
      expect(indiaHistoryOutcome.status).toBe('enriched');
      const indiaHistory =
        indiaHistoryOutcome.status === 'enriched'
          ? indiaHistoryOutcome.value
          : undefined!;
      expect(indiaHistory.isNonEarth).toBe(false);
      expect(indiaHistory.countries).toHaveLength(1);
      expect(indiaHistory.countries[0].countryCode).toBe('IN');
      expect(indiaHistory.countries[0].sublocations).toEqual([]);

      const duneOutcome = outcomes.get('dune')!;
      expect(duneOutcome.status).toBe('not_applicable');
      const dune =
        duneOutcome.status === 'not_applicable'
          ? duneOutcome.value!
          : undefined!;
      expect(dune.isNonEarth).toBe(true);
      expect(dune.countries).toEqual([]);

      // Validate persisted payload against strict storedBookDocSchema
      expect(
        storedBookDocSchema.safeParse({
          id: 'around-world',
          title: 'Around the World in Eighty Days',
          author: 'Jules Verne',
          geoMetadata: aroundWorld,
        }).success,
      ).toBe(true);
    });

    it('4. extractBookSeriesBatch skips generative extraction completely when all books fail the standalone noul gate', async () => {
      vi.spyOn(
        clientMod.geminiDecisionProvider,
        'decide',
      ).mockResolvedValueOnce({
        b0_is_series: {type: 'noul', noul: 0.08},
        b1_is_series: {type: 'noul', noul: 0.12},
      });
      const genSpy = vi.spyOn(
        clientMod.geminiStructuredProvider,
        'generateContent',
      );

      const result = await extractBookSeriesBatch([
        {id: 's1', title: 'Beloved', author: 'Toni Morrison'},
        {id: 's2', title: 'The Remains of the Day', author: 'Kazuo Ishiguro'},
      ]);

      expect(result).toEqual({});
      expect(genSpy).not.toHaveBeenCalled();
    });

    it('5. rerankCandidatesWithDecisions re-orders higher calibrated taste scores ahead of lower ones and attaches lens badges', async () => {
      const candidates: BookRecommendationItem[] = [
        {
          id: 'cand-low',
          title: 'Generic Thriller',
          author: 'A. Writer',
          source: 'shelf',
          reason: 'Unread on your shelf.',
          matchTag: 'On Your Shelf',
        },
        {
          id: 'cand-high',
          title: 'Piranesi',
          author: 'Susanna Clarke',
          source: 'shelf',
          reason: 'Unread on your shelf.',
          matchTag: 'On Your Shelf',
        },
      ];

      const profile: TasteRerankProfileInput = {
        positiveAnchors: [
          {
            title: 'Ficciones',
            author: 'Jorge Luis Borges',
            rating: 5,
            status: 'finished',
            primaryGenre: 'Literary Fiction',
          },
        ],
        negativeSignals: [],
        topGenres: ['Literary Fiction', 'Fantasy'],
        topAuthors: ['Jorge Luis Borges'],
      };

      vi.spyOn(
        clientMod.geminiDecisionProvider,
        'decide',
      ).mockResolvedValueOnce({
        c0_score: {
          type: 'score',
          score: 0.9,
          probabilities: {'0': 0.3, '1': 0.5, '2': 0.2, '3': 0, '4': 0},
          legend: {},
        },
        c0_lens: {
          type: 'choice',
          choice: 'fresh_horizon',
          confidence: 0.6,
          probabilities: {fresh_horizon: 0.6},
        },
        c1_score: {
          type: 'score',
          score: 3.85,
          probabilities: {'0': 0, '1': 0, '2': 0.05, '3': 0.05, '4': 0.9},
          legend: {},
        },
        c1_lens: {
          type: 'choice',
          choice: 'worldbuilding_depth',
          confidence: 0.92,
          probabilities: {worldbuilding_depth: 0.92},
        },
      });

      const reranked = await rerankCandidatesWithDecisions(candidates, profile);
      expect(reranked.map(c => c.id)).toEqual(['cand-high', 'cand-low']);
      expect(reranked[0].matchTag).toBe('On Your Shelf · Rich Worldbuilding');
    });

    it('6. adjudicateDeduplicationClusters calibrates both Author clusters and Book duplicate clusters via Gemini Decisions', async () => {
      vi.spyOn(
        clientMod.geminiDecisionProvider,
        'decide',
      ).mockResolvedValueOnce({
        c0_same: {type: 'noul', noul: 0.97},
        c0_winner: {
          type: 'choice',
          choice: 'Fyodor Dostoevsky',
          confidence: 0.95,
          probabilities: {
            'Fyodor Dostoevsky': 0.95,
            'Fyodor Dostoyevsky': 0.05,
          },
        },
        c1_same: {type: 'noul', noul: 0.06},
        c1_winner: {
          type: 'choice',
          choice: 'vol-1',
          confidence: 0.6,
          probabilities: {'vol-1': 0.6, 'vol-2': 0.4},
        },
        c2_same: {type: 'noul', noul: 0.95},
        c2_winner: {
          type: 'choice',
          choice: 'rich-ed',
          confidence: 0.94,
          probabilities: {'stub-ed': 0.06, 'rich-ed': 0.94},
        },
      });

      const verdicts = await adjudicateDeduplicationClusters([
        {
          clusterSignature: 'author:dostoevsky',
          kind: 'author',
          variants: [
            {
              rawName: 'Fyodor Dostoevsky',
              bookCount: 4,
              sampleTitles: ['Crime and Punishment', 'The Idiot'],
            },
            {
              rawName: 'Fyodor Dostoyevsky',
              bookCount: 1,
              sampleTitles: ['The Brothers Karamazov'],
            },
          ],
        },
        {
          clusterSignature: 'book:sequels',
          kind: 'book',
          books: [
            {id: 'vol-1', title: 'Kill Bill Vol. 1', author: 'Q. Author'},
            {id: 'vol-2', title: 'Kill Bill Vol. 2', author: 'Q. Author'},
          ],
        },
        {
          clusterSignature: 'book:true_dupes',
          kind: 'book',
          books: [
            {
              id: 'stub-ed',
              title: 'Middlemarch',
              author: 'George Eliot',
              hasCover: false,
            },
            {
              id: 'rich-ed',
              title: 'Middlemarch: A Study of Provincial Life',
              author: 'George Eliot',
              isbn: '9780141439549',
              hasCover: true,
              hasSynopsis: true,
            },
          ],
        },
      ]);

      expect(verdicts).toEqual([
        {
          clusterSignature: 'author:dostoevsky',
          isDuplicate: true,
          calibratedConfidence: 97,
          preferredWinner: 'Fyodor Dostoevsky',
        },
        {
          clusterSignature: 'book:sequels',
          isDuplicate: false,
          calibratedConfidence: 6,
          preferredWinner: 'vol-1',
        },
        {
          clusterSignature: 'book:true_dupes',
          isDuplicate: true,
          calibratedConfidence: 95,
          preferredWinner: 'rich-ed',
        },
      ]);
    });

    it('7. verifyCoverImageWithDecisions flags placeholder graphics and extractBooksFromImage halts on blurry/empty shelf pre-screening', async () => {
      vi.spyOn(
        clientMod.geminiDecisionProvider,
        'decide',
      ).mockResolvedValueOnce({
        is_authentic_cover: {type: 'noul', noul: 0.07},
        is_plausible_match: {type: 'noul', noul: 0.15},
      });

      const coverVerdict = await verifyCoverImageWithDecisions({
        imageBase64: 'data:image/jpeg;base64,R0lGODlh',
        mimeType: 'image/jpeg',
        title: 'Invisible Man',
        author: 'Ralph Ellison',
      });
      expect(coverVerdict.isValidCover).toBe(false);
      expect(coverVerdict.authenticProbability).toBe(0.07);

      vi.spyOn(
        clientMod.geminiDecisionProvider,
        'decide',
      ).mockResolvedValueOnce({
        has_books: {type: 'noul', noul: 0.92},
        legibility: {
          type: 'score',
          score: 0.3,
          probabilities: {'0': 0.75, '1': 0.2, '2': 0.05, '3': 0},
          legend: {},
        },
        primary_issue: {
          type: 'choice',
          choice: 'too_blurry_or_glare',
          confidence: 0.89,
          probabilities: {too_blurry_or_glare: 0.89},
        },
      });

      const prescreen = await prescreenBookshelfImage(
        'data:image/jpeg;base64,R0lGODlh',
        'image/jpeg',
      );
      expect(prescreen.allowExtraction).toBe(false);
      expect(prescreen.primaryIssue).toBe('too_blurry_or_glare');

      // Verify extractBooksFromImage throws BookshelfPrescreenError and never invokes generative OCR
      vi.spyOn(
        clientMod.geminiDecisionProvider,
        'decide',
      ).mockResolvedValueOnce({
        has_books: {type: 'noul', noul: 0.04},
        legibility: {
          type: 'score',
          score: 0.0,
          probabilities: {'0': 1, '1': 0, '2': 0, '3': 0},
          legend: {},
        },
        primary_issue: {
          type: 'choice',
          choice: 'no_books_visible',
          confidence: 0.98,
          probabilities: {no_books_visible: 0.98},
        },
      });
      const ocrSpy = vi.spyOn(
        clientMod.geminiStructuredProvider,
        'generateContent',
      );

      await expect(
        extractBooksFromImage('data:image/jpeg;base64,R0lGODlh', 'image/jpeg'),
      ).rejects.toBeInstanceOf(BookshelfPrescreenError);
      expect(ocrSpy).not.toHaveBeenCalled();
    });
  });
});
