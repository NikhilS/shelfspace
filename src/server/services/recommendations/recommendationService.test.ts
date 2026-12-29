import type * as embeddingScorerModule from './embeddingScorer';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {createFakeFirestore} from '../../testing/fakeFirestore';
import {
  RecommendationService,
  parseSeriesVolume,
  buildReaderTasteProfile,
  scoreUnreadShelfCandidates,
  mergeAndFilterRecommendations,
} from './recommendationService';
import {
  clearRecommendationCacheForTests,
  setRecommendationCacheEnabledForTests,
} from './recommendationCache';
import {fetchBookEmbeddingsMap} from './embeddingScorer';
import {catalogOrchestrator} from '../catalog';
import {
  getPersonalReadingShelf,
  getUnreadLibraryBooks,
} from '../reading-tracker';
import {
  getDismissedRecommendations,
  addDismissedRecommendation,
} from '../userService';
import * as geminiRecommendations from '../gemini/recommendations';
import type {
  ReadingShelfSummary,
  UnreadLibraryBookItem,
} from '../reading-tracker';

let activeFake = createFakeFirestore();

vi.mock('../firebaseAdmin', () => ({
  getAdminDb: () => activeFake.db,
}));

vi.mock('../catalog', () => ({
  catalogOrchestrator: {
    searchByQuery: vi.fn(),
    searchByTitleAndAuthor: vi.fn(),
  },
}));

vi.mock('../reading-tracker', () => ({
  getPersonalReadingShelf: vi.fn(),
  getUnreadLibraryBooks: vi.fn(),
}));

vi.mock('../userService', () => ({
  getDismissedRecommendations: vi.fn().mockResolvedValue([]),
  addDismissedRecommendation: vi.fn().mockResolvedValue([]),
}));

vi.mock('./embeddingScorer', async () => {
  const actual =
    await vi.importActual<typeof embeddingScorerModule>('./embeddingScorer');
  return {
    ...actual,
    fetchBookEmbeddingsMap: vi.fn().mockResolvedValue(new Map()),
  };
});

vi.mock('../gemini/recommendations', () => ({
  generateStructuredTasteRecommendations: vi.fn(),
  rerankCandidatesWithDecisions: vi.fn(
    async <Output>(candidates: Output): Promise<Output> => candidates,
  ),
}));

const FIXED_NOW_MS = Date.parse('2026-11-30T12:00:00.000Z');

const sampleShelfSummary: ReadingShelfSummary = {
  items: [
    {
      id: 'b1',
      libraryId: 'lib-1',
      libraryName: 'Home Library',
      isVirtual: false,
      ownershipStatus: 'owned',
      readingStatus: 'finished',
      userRating: 5,
      userReview:
        'Unforgettable ecological worldbuilding and political intrigue.',
      finishedAt: '2026-11-10T00:00:00.000Z',
      title: 'Dune',
      author: 'Frank Herbert',
      isbn: '9780441172719',
      primaryGenre: 'Science Fiction',
      subgenres: ['Space Opera', 'Ecological Sci-Fi'],
      series: 'Dune Chronicles #1',
      addedAt: '2026-01-01',
    },
    {
      id: 'b2',
      libraryId: 'lib-1',
      libraryName: 'Home Library',
      isVirtual: false,
      ownershipStatus: 'owned',
      readingStatus: 'finished',
      userRating: 5,
      finishedAt: '2025-02-15T00:00:00.000Z',
      title: 'Piranesi',
      author: 'Susanna Clarke',
      primaryGenre: 'Fantasy',
      subgenres: ['Magical Realism'],
      addedAt: '2025-01-02',
    },
    {
      id: 'b3',
      libraryId: 'virtual_u1',
      libraryName: 'Personal Reading Shelf',
      isVirtual: true,
      ownershipStatus: 'unowned',
      readingStatus: 'abandoned',
      userRating: 1,
      userReview: 'Way too dry and repetitive.',
      title: 'Boring Economics Textbook',
      author: 'Dry Writer',
      primaryGenre: 'Business',
      addedAt: '2026-01-03',
    },
  ],
  counts: {
    all: 3,
    want_to_read: 0,
    reading: 0,
    finished: 2,
    abandoned: 1,
  },
};

const sampleUnreadBooks: UnreadLibraryBookItem[] = [
  {
    id: 'u1',
    libraryId: 'lib-2',
    libraryName: 'Living Room Shelf',
    readingStatus: 'unset',
    title: 'Dune Messiah',
    author: 'Frank Herbert',
    primaryGenre: 'Science Fiction',
    series: 'Dune Chronicles #2',
    pageCount: 256,
    synopsis: 'Paul Atreides rules as Emperor in the second Dune novel.',
    addedAt: '2026-01-04',
  },
  {
    id: 'u2',
    libraryId: 'lib-2',
    libraryName: 'Living Room Shelf',
    readingStatus: 'unset',
    title: 'Jonathan Strange & Mr Norrell',
    author: 'Susanna Clarke',
    primaryGenre: 'Fantasy',
    pageCount: 782,
    synopsis: 'Two magicians restore English magic in 19th-century England.',
    addedAt: '2026-01-05',
  },
];

describe('RecommendationService', () => {
  beforeEach(() => {
    activeFake = createFakeFirestore();
    clearRecommendationCacheForTests();
    vi.clearAllMocks();
    vi.mocked(getDismissedRecommendations).mockResolvedValue([]);
    vi.mocked(addDismissedRecommendation).mockResolvedValue([]);
  });

  it('parses series names and volume numbers cleanly', () => {
    expect(parseSeriesVolume('Dune Chronicles #1')).toEqual({
      seriesName: 'Dune Chronicles',
      volumeNumber: 1,
    });
    expect(parseSeriesVolume('The Stormlight Archive, Book 3')).toEqual({
      seriesName: 'The Stormlight Archive',
      volumeNumber: 3,
    });
    expect(parseSeriesVolume('Standalone Series')).toEqual({
      seriesName: 'Standalone Series',
      volumeNumber: null,
    });
    expect(parseSeriesVolume('')).toBeNull();
  });

  it('builds a recency-weighted reader taste profile with reviews, momentum split, and negative signals', () => {
    const profile = buildReaderTasteProfile(
      sampleShelfSummary,
      sampleUnreadBooks,
      {nowMs: FIXED_NOW_MS},
    );

    expect(profile.finishedCount).toBe(2);
    expect(profile.positiveAnchors.map(a => a.title)).toEqual([
      'Dune',
      'Piranesi',
    ]);
    // Dune finished 20 days ago -> recent momentum; Piranesi finished > 1 yr ago -> all-time favorite
    expect(profile.recentMomentumAnchors.map(a => a.title)).toEqual(['Dune']);
    expect(profile.allTimeFavoriteAnchors.map(a => a.title)).toEqual([
      'Piranesi',
    ]);
    expect(profile.positiveAnchors[0].reviewExcerpt).toContain(
      'ecological worldbuilding',
    );
    expect(profile.negativeSignals).toHaveLength(1);
    expect(profile.negativeSignals[0].title).toBe('Boring Economics Textbook');
    expect(profile.negativeSignals[0].reviewExcerpt).toContain('repetitive');
    expect(profile.negativeAuthorKeys.has('dry writer')).toBe(true);
    expect(profile.topAuthors).toContain('Frank Herbert');
    expect(profile.topAuthors).toContain('Susanna Clarke');
    expect(profile.topAuthors).not.toContain('Dry Writer');
    expect(profile.activeSeries).toEqual([
      {
        seriesName: 'Dune Chronicles',
        maxVolume: 1,
        author: 'Frank Herbert',
        seedBookTitle: 'Dune',
        lastActivityMs: Date.parse('2026-11-10T00:00:00.000Z'),
      },
    ]);
  });

  it('excludes bulk-marked finished books from 90-day recent momentum even with a fresh updatedAt while keeping them in All-Time Favorites', () => {
    const shelfWithBulk: ReadingShelfSummary = {
      items: [
        ...sampleShelfSummary.items,
        {
          id: 'b-bulk-swipe',
          libraryId: 'lib-1',
          libraryName: 'Home Library',
          isVirtual: false,
          ownershipStatus: 'owned',
          readingStatus: 'finished',
          readMarker: 'bulk',
          finishedAt: null,
          updatedAt: '2026-11-29T23:55:00.000Z',
          userRating: 5,
          title: 'The Code of the Woosters',
          author: 'P. G. Wodehouse',
          primaryGenre: 'Humor',
          addedAt: '2026-01-01',
        },
      ],
      counts: {
        all: 4,
        want_to_read: 0,
        reading: 0,
        finished: 3,
        abandoned: 1,
      },
    };

    const profile = buildReaderTasteProfile(shelfWithBulk, sampleUnreadBooks, {
      nowMs: FIXED_NOW_MS,
    });

    expect(profile.recentMomentumAnchors.map(a => a.title)).toEqual(['Dune']);
    expect(profile.allTimeFavoriteAnchors.map(a => a.title)).toContain(
      'The Code of the Woosters',
    );
    const bulkAnchor = profile.positiveAnchors.find(
      a => a.title === 'The Code of the Woosters',
    );
    expect(bulkAnchor?.isRecentMomentum).toBe(false);
    expect(bulkAnchor?.finishedAt).toBeUndefined();
    expect(profile.topAuthors).toContain('P. G. Wodehouse');
  });

  it('sorts activeSeries by most recent reading activity first', () => {
    const multiSeriesShelf: ReadingShelfSummary = {
      items: [
        {
          id: 'old-series',
          libraryId: 'lib-1',
          libraryName: 'Home Library',
          isVirtual: false,
          ownershipStatus: 'owned',
          readingStatus: 'finished',
          userRating: 5,
          finishedAt: '2022-05-01T00:00:00.000Z',
          title: 'The Way of Kings',
          author: 'Brandon Sanderson',
          series: 'Stormlight Archive #1',
          addedAt: '2022-05-01',
        },
        {
          id: 'recent-series',
          libraryId: 'lib-1',
          libraryName: 'Home Library',
          isVirtual: false,
          ownershipStatus: 'owned',
          readingStatus: 'reading',
          startedAt: '2026-11-28T00:00:00.000Z',
          title: 'The Fifth Season',
          author: 'N. K. Jemisin',
          series: 'The Broken Earth #1',
          addedAt: '2026-11-28',
        },
      ],
      counts: {all: 2, want_to_read: 0, reading: 1, finished: 1, abandoned: 0},
    };

    const profile = buildReaderTasteProfile(multiSeriesShelf, [], {
      nowMs: FIXED_NOW_MS,
    });
    expect(profile.activeSeries.map(s => s.seriesName)).toEqual([
      'The Broken Earth',
      'Stormlight Archive',
    ]);
  });

  it('scores unread shelf books with semantic embeddings, want-to-read boost, negative penalties, and moods', () => {
    const profile = buildReaderTasteProfile(
      sampleShelfSummary,
      sampleUnreadBooks,
      {nowMs: FIXED_NOW_MS},
    );

    const extraUnread: UnreadLibraryBookItem[] = [
      {
        id: 'u-semantic',
        libraryId: 'lib-2',
        libraryName: 'Living Room Shelf',
        readingStatus: 'want_to_read',
        title: 'The Left Hand of Darkness',
        author: 'Ursula K. Le Guin',
        primaryGenre: 'History', // Different genre, but strong semantic embedding match + want_to_read
        pageCount: 210,
        addedAt: '2026-01-06',
      },
      {
        id: 'u-bad-author',
        libraryId: 'lib-2',
        libraryName: 'Living Room Shelf',
        readingStatus: 'unset',
        title: 'Advanced Dry Economics',
        author: 'Dry Writer',
        primaryGenre: 'Business',
        pageCount: 600,
        addedAt: '2026-01-07',
      },
      ...sampleUnreadBooks,
    ];

    const embeddings = new Map<string, number[]>([
      ['lib-1::b1', [1, 0, 0]],
      ['lib-2::u-semantic', [0.98, 0.2, 0]],
      ['lib-2::u2', [0, 1, 0]],
    ]);

    const balancedRecs = scoreUnreadShelfCandidates(
      extraUnread,
      sampleShelfSummary.items,
      profile,
      0,
      {mood: 'balanced', embeddingsByBookKey: embeddings},
    );

    // Penalized abandoned author is dropped when positive candidates exist
    expect(balancedRecs.map(r => r.title)).not.toContain(
      'Advanced Dry Economics',
    );
    // Dune Messiah still leads on series + favorite author + recent sci-fi streak
    expect(balancedRecs[0].title).toBe('Dune Messiah');
    // Semantic match + want_to_read surfaces Le Guin with Kindred Spirit tag
    const semanticHit = balancedRecs.find(
      r => r.title === 'The Left Hand of Darkness',
    );
    expect(semanticHit).toBeDefined();
    expect(semanticHit?.matchTag).toContain('Kindred Spirit');

    // Short Read mood elevates concise 210pp volume over 782pp Jonathan Strange
    const shortReadRecs = scoreUnreadShelfCandidates(
      extraUnread,
      sampleShelfSummary.items,
      profile,
      0,
      {mood: 'short_read', embeddingsByBookKey: embeddings},
    );
    const shortIdx = shortReadRecs.findIndex(
      r => r.title === 'The Left Hand of Darkness',
    );
    const longIdx = shortReadRecs.findIndex(
      r => r.title === 'Jonathan Strange & Mr Norrell',
    );
    expect(shortIdx).toBeGreaterThanOrEqual(0);
    expect(shortIdx).toBeLessThan(longIdx);

    // Something Different mood promotes non-top-genre book over repeated genre
    const exploreRecs = scoreUnreadShelfCandidates(
      extraUnread,
      sampleShelfSummary.items,
      profile,
      0,
      {mood: 'something_different', embeddingsByBookKey: embeddings},
    );
    expect(exploreRecs[0].title).toBe('The Left Hand of Darkness');
  });

  it('excludes persisted dismissed recommendations from shelf scoring and persists new dismissals', async () => {
    const profile = buildReaderTasteProfile(
      sampleShelfSummary,
      sampleUnreadBooks,
      {
        nowMs: FIXED_NOW_MS,
        dismissedEntries: [
          {
            key: 'dune messiah::frank herbert',
            title: 'Dune Messiah',
            dismissedAt: '2026-11-29T00:00:00.000Z',
          },
        ],
      },
    );

    const shelfRecs = scoreUnreadShelfCandidates(
      sampleUnreadBooks,
      sampleShelfSummary.items,
      profile,
    );
    expect(shelfRecs.map(r => r.title)).toEqual([
      'Jonathan Strange & Mr Norrell',
    ]);

    const res = await RecommendationService.dismissRecommendationForUser('u1', {
      title: 'Hyperion',
      author: 'Dan Simmons',
      isbn: '978-0553283686',
    });
    expect(res).toEqual({
      success: true,
      dismissedKey: 'hyperion::dan simmons',
    });
    expect(addDismissedRecommendation).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({
        key: 'hyperion::dan simmons',
        title: 'Hyperion',
        isbn: '9780553283686',
      }),
    );
  });

  it('grounds AI candidates through catalogOrchestrator and passes mood, reviews, and larger unread limit', async () => {
    vi.mocked(getPersonalReadingShelf).mockResolvedValueOnce(
      sampleShelfSummary,
    );
    vi.mocked(getUnreadLibraryBooks).mockResolvedValueOnce(sampleUnreadBooks);

    vi.mocked(
      geminiRecommendations.generateStructuredTasteRecommendations,
    ).mockResolvedValueOnce([
      {
        title: 'Hyperion',
        author: 'Dan Simmons',
        reason: 'Epic space opera with literary depth.',
        matchTag: 'Because you loved Dune',
      },
      {
        title: 'Imaginary Nonexistent Book 999',
        author: 'Fake Author',
        reason: 'Hallucinated entry that should be dropped.',
        matchTag: 'Because you loved Piranesi',
      },
    ]);

    vi.mocked(catalogOrchestrator.searchByTitleAndAuthor).mockImplementation(
      async (title: string) => {
        if (title === 'Hyperion') {
          return {
            title: 'Hyperion',
            author: 'Dan Simmons',
            isbn: '9780553283686',
            coverUrl:
              'https://covers.openlibrary.org/b/isbn/9780553283686-L.jpg',
            publishedDate: '1989',
            primaryGenre: 'Science Fiction',
            synopsis: 'Seven pilgrims travel to the time tombs on Hyperion.',
            sources: ['Open Library'],
          };
        }
        return null;
      },
    );

    vi.mocked(catalogOrchestrator.searchByQuery).mockImplementation(
      async query => {
        const q = typeof query === 'string' ? query : query.rawQuery || '';
        if (q.includes('Susanna Clarke')) {
          return {
            books: [
              {
                title: 'The Ladies of Grace Adieu',
                author: 'Susanna Clarke',
                isbn: '9781596912519',
                coverUrl: '',
                publishedDate: '2006',
                primaryGenre: 'Fantasy',
                synopsis: 'Eight fairy stories set in an alternate England.',
                sources: ['Open Library'],
              },
            ],
            skippedProviders: [],
            respondedProviders: ['Open Library'],
          };
        }
        return {books: [], skippedProviders: [], respondedProviders: []};
      },
    );

    const output = await RecommendationService.getRecommendationsForUser(
      'u1',
      'reader@example.com',
      {filter: 'all', mood: 'recent_streak', limit: 10, includeAi: true},
    );

    expect(getPersonalReadingShelf).toHaveBeenCalledWith(
      'u1',
      'reader@example.com',
      expect.objectContaining({shelf: 'all', includeReviewText: true}),
    );
    expect(getUnreadLibraryBooks).toHaveBeenCalledWith(
      'u1',
      'reader@example.com',
      expect.objectContaining({limit: 350}),
    );
    expect(
      geminiRecommendations.generateStructuredTasteRecommendations,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        mood: 'recent_streak',
      }),
    );

    const titles = output.items.map(i => i.title);
    expect(titles).toContain('Hyperion');
    expect(titles).toContain('Dune Messiah');
    expect(titles).toContain('The Ladies of Grace Adieu');
    expect(titles).not.toContain('Imaginary Nonexistent Book 999');
  });

  it('merges and filters recommendations by category', () => {
    const ai = [
      {
        id: 'ai-1',
        title: 'Hyperion',
        author: 'Dan Simmons',
        source: 'ai_curator' as const,
        reason: 'Epic sci-fi.',
        matchTag: 'Because you loved Dune',
      },
    ];
    const shelf = [
      {
        id: 'shelf-1',
        title: 'Dune Messiah',
        author: 'Frank Herbert',
        source: 'shelf' as const,
        reason: 'Next in series on your shelf.',
        matchTag: 'Next in Dune Chronicles · Living Room Shelf',
      },
    ];
    const graph = [
      {
        id: 'graph-1',
        title: 'The Ladies of Grace Adieu',
        author: 'Susanna Clarke',
        source: 'catalog_graph' as const,
        reason: 'More by Susanna Clarke.',
        matchTag: 'More by Susanna Clarke',
      },
    ];

    expect(
      mergeAndFilterRecommendations(ai, shelf, graph, 'from_shelves').map(
        i => i.id,
      ),
    ).toEqual(['shelf-1']);

    expect(
      mergeAndFilterRecommendations(ai, shelf, graph, 'discover').map(
        i => i.id,
      ),
    ).toEqual(['ai-1', 'graph-1']);

    expect(
      mergeAndFilterRecommendations(ai, shelf, graph, 'series_and_authors').map(
        i => i.id,
      ),
    ).toEqual(['graph-1', 'shelf-1']);
  });

  it('runs embedding fetches concurrently, serves 15-min cache hits on refreshSeed 0, bypasses on refreshSeed > 0, and invalidates on dismissal', async () => {
    setRecommendationCacheEnabledForTests(true);
    clearRecommendationCacheForTests();
    try {
      vi.mocked(getPersonalReadingShelf).mockResolvedValue(sampleShelfSummary);
      vi.mocked(getUnreadLibraryBooks).mockResolvedValue(sampleUnreadBooks);
      vi.mocked(catalogOrchestrator.searchByQuery).mockResolvedValue({
        books: [],
        skippedProviders: [],
        respondedProviders: [],
      });
      vi.mocked(catalogOrchestrator.searchByTitleAndAuthor).mockResolvedValue(
        null,
      );
      vi.mocked(
        geminiRecommendations.generateStructuredTasteRecommendations,
      ).mockResolvedValue([]);

      // First call populates L1 + Firestore cache and calls fetchBookEmbeddingsMap concurrently with discovery
      const first = await RecommendationService.getRecommendationsForUser(
        'u-cache',
        'reader@example.com',
        {
          filter: 'all',
          mood: 'balanced',
          limit: 10,
          includeAi: true,
          refreshSeed: 0,
        },
      );
      expect(first.items.length).toBeGreaterThan(0);
      expect(fetchBookEmbeddingsMap).toHaveBeenCalledTimes(1);
      expect(
        geminiRecommendations.generateStructuredTasteRecommendations,
      ).toHaveBeenCalledTimes(1);
      expect(
        activeFake.fake.inspectDoc('users/u-cache/computed/recommendations'),
      ).toBeDefined();

      // Clear L1 cache to verify Firestore L2 cache hit works with 0 new AI/embedding calls
      // AND skips scanning unread library books via getUnreadLibraryBooks!
      clearRecommendationCacheForTests();
      const unreadCallsBeforeCacheHit = vi.mocked(getUnreadLibraryBooks).mock
        .calls.length;
      const second = await RecommendationService.getRecommendationsForUser(
        'u-cache',
        'reader@example.com',
        {
          filter: 'all',
          mood: 'balanced',
          limit: 10,
          includeAi: true,
          refreshSeed: 0,
        },
      );
      expect(second.items).toEqual(first.items);
      expect(vi.mocked(getUnreadLibraryBooks)).toHaveBeenCalledTimes(
        unreadCallsBeforeCacheHit,
      );
      expect(fetchBookEmbeddingsMap).toHaveBeenCalledTimes(1);
      expect(
        geminiRecommendations.generateStructuredTasteRecommendations,
      ).toHaveBeenCalledTimes(1);

      // Explicit refreshSeed > 0 bypasses cache
      await RecommendationService.getRecommendationsForUser(
        'u-cache',
        'reader@example.com',
        {
          filter: 'all',
          mood: 'balanced',
          limit: 10,
          includeAi: true,
          refreshSeed: 2,
        },
      );
      expect(fetchBookEmbeddingsMap).toHaveBeenCalledTimes(2);

      // Dismissing a recommendation invalidates the cached payload
      await RecommendationService.dismissRecommendationForUser('u-cache', {
        title: 'Dune Messiah',
        author: 'Frank Herbert',
      });
      await RecommendationService.getRecommendationsForUser(
        'u-cache',
        'reader@example.com',
        {
          filter: 'all',
          mood: 'balanced',
          limit: 10,
          includeAi: true,
          refreshSeed: 0,
        },
      );
      expect(fetchBookEmbeddingsMap).toHaveBeenCalledTimes(3);
    } finally {
      setRecommendationCacheEnabledForTests(null);
    }
  });
});
