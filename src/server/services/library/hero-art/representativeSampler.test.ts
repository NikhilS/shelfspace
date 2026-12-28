// @vitest-environment node
import {describe, expect, it} from 'vitest';
import {createSeededRng} from '../../../../lib/clustering';
import {
  allocateSquareRootQuotas,
  type HeroCandidate,
  resolveHeroRegionKey,
  sampleRepresentativeCandidates,
  summarizeHeroComposition,
  toHeroCandidateFromRaw,
} from './representativeSampler';

function makeCandidate(
  index: number,
  overrides: Partial<HeroCandidate> = {},
): HeroCandidate {
  return {
    bookId: `book-${index}`,
    title: `Book Title ${index}`,
    author: `Author ${index}`,
    genreKey: 'fiction',
    genreLabel: 'Fiction',
    regionKey: 'North America',
    coverUrl: `https://covers.example.com/book-${index}.jpg`,
    ...overrides,
  };
}

describe('representativeSampler', () => {
  it('allocates slots via square-root compromise with a floor of 1 for small genres', () => {
    const counts = new Map<string, number>([
      ['scifi', 70],
      ['history', 20],
      ['poetry', 10],
    ]);
    const quotas = allocateSquareRootQuotas(counts, 25, createSeededRng(42));

    expect(Array.from(quotas.values()).reduce((sum, v) => sum + v, 0)).toBe(25);
    expect(quotas.get('poetry')).toBeGreaterThanOrEqual(4);
    expect(quotas.get('history')).toBeGreaterThan(quotas.get('poetry') ?? 0);
    expect(quotas.get('scifi')).toBeGreaterThan(quotas.get('history') ?? 0);
  });

  it('guarantees at least 1 slot for tiny 1-book shelves while slots last', () => {
    const counts = new Map<string, number>([
      ['dominant', 200],
      ['rare_a', 1],
      ['rare_b', 1],
    ]);
    const quotas = allocateSquareRootQuotas(counts, 10, createSeededRng(7));
    expect(quotas.get('rare_a')).toBe(1);
    expect(quotas.get('rare_b')).toBe(1);
    expect(quotas.get('dominant')).toBe(8);
  });

  it('spreads selections across world regions within genres and avoids duplicate authors/series', () => {
    const pool: HeroCandidate[] = [
      ...Array.from({length: 12}, (_, i) =>
        makeCandidate(i + 1, {
          author: 'Isaac Asimov',
          series: 'Foundation',
          genreKey: 'scifi',
          genreLabel: 'Science Fiction',
          regionKey: 'North America',
        }),
      ),
      makeCandidate(101, {
        author: 'Project Itoh',
        genreKey: 'scifi',
        genreLabel: 'Science Fiction',
        regionKey: 'East & Southeast Asia',
      }),
      makeCandidate(102, {
        author: 'Yoko Ogawa',
        genreKey: 'scifi',
        genreLabel: 'Science Fiction',
        regionKey: 'East & Southeast Asia',
      }),
      makeCandidate(201, {
        author: 'Chinua Achebe',
        genreKey: 'literary',
        genreLabel: 'Literary Fiction',
        regionKey: 'Sub-Saharan Africa',
      }),
      makeCandidate(202, {
        author: 'Chimamanda Ngozi Adichie',
        genreKey: 'literary',
        genreLabel: 'Literary Fiction',
        regionKey: 'Sub-Saharan Africa',
      }),
    ];

    const sampled = sampleRepresentativeCandidates(pool, {
      count: 6,
      seed: 1337,
    });
    const primary = sampled.ordered.slice(0, 6);
    const pickedRegions = new Set(primary.map(c => c.regionKey));
    expect(pickedRegions.has('East & Southeast Asia')).toBe(true);
    expect(pickedRegions.has('Sub-Saharan Africa')).toBe(true);
    expect(pickedRegions.has('North America')).toBe(true);

    const distinctAuthors = new Set(primary.map(c => c.author));
    expect(distinctAuthors.size).toBe(5);

    const summary = summarizeHeroComposition(primary);
    expect(summary.genres).toContain('Science Fiction');
    expect(summary.regions).toContain('Africa');
  });

  it('is 100% deterministic for a fixed seed and promotes fresh books on reshuffle', () => {
    const pool = Array.from({length: 40}, (_, idx) =>
      makeCandidate(idx + 1, {
        genreKey: idx % 2 === 0 ? 'history' : 'fantasy',
        genreLabel: idx % 2 === 0 ? 'History' : 'Fantasy',
      }),
    );

    const runA = sampleRepresentativeCandidates(pool, {count: 10, seed: 9001});
    const runB = sampleRepresentativeCandidates(pool, {count: 10, seed: 9001});
    expect(runA.ordered.map(c => c.bookId)).toEqual(
      runB.ordered.map(c => c.bookId),
    );

    const previousIds = new Set(runA.ordered.slice(0, 10).map(c => c.bookId));
    const reshuffled = sampleRepresentativeCandidates(pool, {
      count: 10,
      seed: 9002,
      avoidBookIds: previousIds,
    });
    const freshPrimary = reshuffled.ordered.slice(0, 10);
    expect(freshPrimary.every(c => !previousIds.has(c.bookId))).toBe(true);
  });

  it('maps GeoMacroRegion countries and tolerates unhealed raw docs', () => {
    expect(
      resolveHeroRegionKey({
        isNonEarth: false,
        countries: [
          {
            countryCode: 'JP',
            name: 'Japan',
            macroRegion: 'East & Southeast Asia',
            coordinates: {lat: 36.2, lng: 138.25},
            sublocations: [],
          },
        ],
      }),
    ).toBe('East & Southeast Asia');

    expect(
      resolveHeroRegionKey({
        isNonEarth: true,
        countries: [],
      }),
    ).toBe('unplaced');

    const extracted = toHeroCandidateFromRaw('raw_1', {
      title: 'Midnight’s Children',
      author: 'Salman Rushdie',
      coverUrl: 'http://books.google.com/books/content?id=abc&zoom=5&edge=curl',
      primaryGenre: 'Literary Fiction',
      geoMetadata: {
        isNonEarth: false,
        countries: [
          {
            countryCode: 'IN',
            name: 'India',
            macroRegion: 'South & Central Asia',
          },
        ],
        legacyField: 'tolerated',
      },
    });
    expect(extracted).not.toBeNull();
    expect(extracted?.coverUrl).toBe(
      'https://books.google.com/books/content?id=abc&zoom=1',
    );
    expect(extracted?.regionKey).toBe('South & Central Asia');
  });
});
