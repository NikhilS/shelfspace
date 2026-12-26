import {beforeEach, describe, it, expect, vi} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {ConstellationView} from './ConstellationView';
import {ConstellationChart} from './constellation/ConstellationChart';
import {
  computeSemanticLod,
  getClusterColor,
  getKinshipTier,
  getSharedAttributeCues,
} from './constellation/types';
import {
  kmeans,
  optimalKMeans,
  normalizeAndRelaxPositions,
  computeClusterMST,
  computePaddedConvexHull,
  computeSemanticNeighbors,
} from '../lib/clustering';
import {type ScatterPoint} from '../hooks/useConstellationData';

vi.mock('../stores/authStore', () => ({
  useAuth: () => ({user: {uid: 'u1'}, logOut: vi.fn()}),
}));

const mockUseLibraryData = vi.hoisted(() =>
  vi.fn<(...args: unknown[]) => unknown>(),
);
const mockGenerateClusterThemesMutateAsync = vi.hoisted(() =>
  vi.fn<(...args: unknown[]) => Promise<Record<string, unknown>>>(),
);
const mockUseGetConstellationTopologyQuery = vi.hoisted(() =>
  vi.fn<(...args: unknown[]) => {data: unknown; isLoading: boolean}>(() => ({
    data: null,
    isLoading: false,
  })),
);

vi.mock('../hooks/useLibraryData', () => ({
  useLibraryData: (...args: unknown[]) => mockUseLibraryData(...args),
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      book: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        get: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        getConstellationTopology: {
          invalidate: vi.fn(),
          setData: vi.fn(),
          getData: vi.fn(),
        },
      },
      readingTracker: {
        getShelf: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        getUnreadLibraryBooks: {
          invalidate: vi.fn(),
          setData: vi.fn(),
          getData: vi.fn(),
        },
      },
    }),
    book: {
      getConstellationTopology: {
        useQuery: (...args: unknown[]) =>
          mockUseGetConstellationTopologyQuery(...args),
      },
    },
    auth: {
      getPermissions: {
        useQuery: () => ({
          data: {isAppAllowed: true, isAdmin: false, hasAiPlan: true},
          isLoading: false,
          refetch: vi.fn(),
        }),
      },
    },
    readingTracker: {
      getShelf: {
        useQuery: () => ({
          data: undefined,
          isLoading: true,
        }),
      },
      getUnreadLibraryBooks: {
        useQuery: () => ({
          data: [],
          isLoading: false,
        }),
      },
    },
    gemini: {
      generateClusterThemes: {
        useMutation: () => ({
          mutateAsync: (...args: unknown[]) =>
            mockGenerateClusterThemesMutateAsync(...args),
        }),
      },
    },
  },
  trpcVanilla: {
    book: {
      getBookDetailsChunk: {
        mutate: vi.fn().mockResolvedValue({details: {}}),
      },
      saveConstellationTopology: {
        mutate: vi.fn().mockResolvedValue(null),
      },
      batchUpsert: {
        mutate: vi.fn().mockResolvedValue({}),
      },
      syncChanges: {
        query: vi.fn().mockResolvedValue({
          upsertedBooks: [],
          deletedBookIds: [],
          readingStates: {},
          syncCursorMs: Date.now(),
          hasMore: false,
        }),
      },
    },
    enrichment: {
      trigger: {mutate: vi.fn()},
      startJob: {mutate: vi.fn()},
      getJobStatus: {query: vi.fn().mockResolvedValue(null)},
      cancelJob: {mutate: vi.fn()},
    },
  },
}));

vi.mock('../firebase', () => ({
  auth: {},
}));

describe('ConstellationMap & Celestial Math Engine', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGenerateClusterThemesMutateAsync.mockResolvedValue({});
    mockUseGetConstellationTopologyQuery.mockReturnValue({
      data: null,
      isLoading: false,
    });
    mockUseLibraryData.mockReturnValue({
      books: [],
      isBooksLoading: true,
    });
  });

  it('renders loading state initially', () => {
    const {container} = render(
      <MemoryRouter>
        <ConstellationView />
      </MemoryRouter>,
    );
    expect(container.textContent).toContain('Loading books...');
  });

  it('computes deterministic K-Means++, Silhouette K, collision relaxation, MST, and hulls', () => {
    const points = [
      [-50, -50],
      [-48, -52],
      [-52, -49],
      [50, 50],
      [48, 52],
      [52, 49],
    ];
    const labels = kmeans(points, 2, 100, 42);
    expect(labels.length).toBe(6);
    expect(labels[0]).toBe(labels[1]);
    expect(labels[0]).toBe(labels[2]);
    expect(labels[3]).toBe(labels[4]);
    expect(labels[0]).not.toBe(labels[3]);

    const opt = optimalKMeans(points, 42);
    expect(opt.k).toBeGreaterThanOrEqual(2);

    // Collision relaxation separates identical points
    const relaxed = normalizeAndRelaxPositions([
      {x: 0, y: 0},
      {x: 0, y: 0},
      {x: 10, y: 10},
    ]);
    const dist01 = Math.hypot(
      relaxed[1].x - relaxed[0].x,
      relaxed[1].y - relaxed[0].y,
    );
    expect(dist01).toBeGreaterThan(1);

    // MST and Padded Convex Hull
    const mst = computeClusterMST(relaxed, [0, 1, 2]);
    expect(mst.length).toBe(2);

    const hull = computePaddedConvexHull(relaxed, 8);
    expect(hull.length).toBeGreaterThanOrEqual(3);

    const neighbors = computeSemanticNeighbors(
      relaxed,
      [
        [1, 0, 0],
        [0.95, 0.05, 0],
        [0, 1, 0],
      ],
      2,
    );
    expect(neighbors[0][0].index).toBe(1);
    expect(neighbors[0][0].similarity).toBeGreaterThan(
      neighbors[0][1].similarity,
    );
  });

  it('computes progressive 3-tier semantic zoom LOD weights smoothly across zoom levels', () => {
    const tier1 = computeSemanticLod(1.0);
    expect(tier1.tier).toBe(1);
    expect(tier1.tierLabel).toBe('Atlas Overview');
    expect(tier1.bannerOpacity).toBe(1);
    expect(tier1.coverOpacity).toBe(0);

    const tier2 = computeSemanticLod(1.9);
    expect(tier2.tier).toBe(2);
    expect(tier2.tierLabel).toBe('Neighborhood');
    expect(tier2.titleOpacity).toBeGreaterThan(0.8);

    const tier3 = computeSemanticLod(3.4);
    expect(tier3.tier).toBe(3);
    expect(tier3.tierLabel).toBe('Close-Up');
    expect(tier3.titleOpacity).toBe(1);
    expect(tier3.coverOpacity).toBe(0);
    expect(tier3.starScaleMultiplier).toBe(1);
    expect(tier3.bannerOpacity).toBe(0);
  });

  it('renders ConstellationChart persistent inspector, clickable unboxed theme labels, reading status filters, and locks onto books and kindred neighbors', () => {
    const sampleData: ScatterPoint[] = [
      {
        id: 'b1',
        x: -65,
        y: -25,
        clusterId: 0,
        book: {
          id: 'b1',
          title: 'Dune',
          author: 'Frank Herbert',
          primaryGenre: 'Science Fiction',
          publishedDate: '1965',
          readingStatus: 'finished',
        },
        neighbors: [
          {
            bookId: 'b2',
            title: 'Hyperion',
            author: 'Dan Simmons',
            clusterId: 0,
            similarity: 0.94,
          },
        ],
      },
      {
        id: 'b2',
        x: -45,
        y: -15,
        clusterId: 0,
        book: {
          id: 'b2',
          title: 'Hyperion',
          author: 'Dan Simmons',
          primaryGenre: 'Science Fiction',
          publishedDate: '1989',
          readingStatus: 'reading',
        },
        neighbors: [
          {
            bookId: 'b1',
            title: 'Dune',
            author: 'Frank Herbert',
            clusterId: 0,
            similarity: 0.94,
          },
        ],
      },
      {
        id: 'b3',
        x: 75,
        y: 30,
        clusterId: 1,
        book: {
          id: 'b3',
          title: 'The Name of the Rose',
          author: 'Umberto Eco',
          primaryGenre: 'Historical Mystery',
          publishedDate: '1980',
          readingStatus: 'want_to_read',
        },
        neighbors: [
          {
            bookId: 'b1',
            title: 'Dune',
            author: 'Frank Herbert',
            clusterId: 0,
            similarity: 0.72,
          },
        ],
      },
    ];

    render(
      <MemoryRouter>
        <ConstellationChart
          plotData={sampleData}
          clusterNames={{0: 'Galactic Empires', 1: 'Monastic Mysteries'}}
          libraryId="lib-1"
        />
      </MemoryRouter>,
    );

    // Default Theme Directory lists reading themes and displays LOD tier in scale footer
    expect(screen.getByText('Theme Directory')).toBeTruthy();
    expect(screen.getByText('Atlas Overview')).toBeTruthy();
    expect(screen.getAllByText('Galactic Empires').length).toBeGreaterThan(0);

    // Filter by Reading Status and verify matching count updates cleanly
    const finishedFilterBtn = screen.getByRole('button', {name: 'Finished'});
    fireEvent.click(finishedFilterBtn);
    expect(finishedFilterBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Matching Books')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'All Statuses'}));

    // Click theme in Theme Directory or unboxed canvas label to inspect its book roster
    fireEvent.click(screen.getAllByText('Galactic Empires')[0]);
    expect(screen.getByText('Reading Theme')).toBeTruthy();
    expect(screen.getAllByText('Dune').length).toBeGreaterThan(0);
    // Book covers stay hidden on the canvas until a star is tapped/clicked
    expect(screen.queryByTestId('selected-star-cover-plate')).toBeNull();

    // Click a book in the theme roster to lock onto its star
    fireEvent.click(screen.getAllByText('Dune')[0]);
    expect(screen.getByText('Selected Book')).toBeTruthy();
    expect(screen.getAllByTestId('selected-star-cover-plate')).toHaveLength(1);
    expect(screen.getByText('Kindred Books')).toBeTruthy();
    expect(screen.getAllByText('94%').length).toBeGreaterThan(0);
    expect(screen.getByText('Open Book Details')).toBeTruthy();

    // Verify calibrated kinship tier + shared attribute cues alongside percentage
    expect(screen.getAllByText('Close Kin').length).toBeGreaterThan(0);
    expect(screen.getByText(/Shared: Science Fiction/i)).toBeInTheDocument();

    // Switch Color-By lens and confirm legend appears cleanly
    fireEvent.click(screen.getByRole('radio', {name: 'Genre'}));
    expect(screen.getByLabelText('Color lens legend')).toBeInTheDocument();

    // Verify dual light/dark mineral palettes & kinship tier helpers
    expect(getClusterColor(0, true)).not.toBe(getClusterColor(0, false));
    expect(getKinshipTier(0.9).label).toBe('Close Kin');
    expect(getKinshipTier(0.78).label).toBe('Related');
    expect(getKinshipTier(0.65).label).toBe('Bridge');
    expect(
      getSharedAttributeCues(
        {
          author: 'Ursula Le Guin',
          primaryGenre: 'Sci-Fi',
          publishedDate: '1969',
        },
        {
          author: 'Ursula Le Guin',
          primaryGenre: 'Sci-Fi',
          publishedDate: '1968',
        },
      ),
    ).toEqual(['Same author', 'Sci-Fi']);

    // Click the neighbor in the inspector to hop to Hyperion
    fireEvent.click(screen.getAllByText('Hyperion')[0]);
    expect(screen.getByText('Dan Simmons')).toBeTruthy();

    // Clear selection returns the persistent rail to Theme Directory cleanly and hides the cover plate
    fireEvent.click(screen.getByLabelText('Clear selection'));
    expect(screen.getByText('Theme Directory')).toBeTruthy();
    expect(screen.queryByTestId('selected-star-cover-plate')).toBeNull();

    // Verify the Inspector renders outside the map canvas overlay container so smaller screens have an unobstructed map
    const inspector = screen.getByLabelText('Theme and Book Inspector');
    const semanticOverlay = screen.getByLabelText(
      'Constellation Map Semantic Overlay',
    );
    expect(semanticOverlay.parentElement?.contains(inspector)).toBe(false);
  });

  it('renders saved coordinates over embeddedBooks on mount with zero mount writes (no enrichment, AI themes, or batchUpsert) and shows CTA banner for 1 un-embedded book', async () => {
    const {trpcVanilla} = await import('../lib/trpc');
    mockUseLibraryData.mockReturnValue({
      library: {
        id: 'lib-sky',
        name: 'Celestial Library',
        ownerId: 'u1',
        callerRole: 'owner',
      },
      books: [
        {
          id: 'e1',
          libraryId: 'lib-sky',
          title: 'Dune',
          author: 'Frank Herbert',
          bookDetailsMetadata: {
            hasEmbedding: true,
            hasClusterCoordinates: true,
          },
        },
        {
          id: 'e2',
          libraryId: 'lib-sky',
          title: 'Hyperion',
          author: 'Dan Simmons',
          bookDetailsMetadata: {
            hasEmbedding: true,
            hasClusterCoordinates: true,
          },
        },
        {
          id: 'e3',
          libraryId: 'lib-sky',
          title: 'The Name of the Rose',
          author: 'Umberto Eco',
          bookDetailsMetadata: {
            hasEmbedding: true,
            hasClusterCoordinates: true,
          },
        },
        {
          id: 'u1-unembedded',
          libraryId: 'lib-sky',
          title: 'Brand New Arrival',
          author: 'New Author',
          bookDetailsMetadata: {
            hasEmbedding: false,
            hasClusterCoordinates: false,
          },
        },
      ],
      isBooksLoading: false,
    });

    vi.mocked(trpcVanilla.book.getBookDetailsChunk.mutate).mockResolvedValue({
      details: {
        e1: {
          embedding: [1, 0, 0],
          clusterCoordinates: {
            x: -30,
            y: -20,
            clusterId: 0,
            clusterName: 'Galactic Empires',
            clusterThesis: 'Vast worlds and interstellar politics.',
          },
        },
        e2: {
          embedding: [0.95, 0.05, 0],
          clusterCoordinates: {
            x: -20,
            y: -15,
            clusterId: 0,
            clusterName: 'Galactic Empires',
            clusterThesis: 'Vast worlds and interstellar politics.',
          },
        },
        e3: {
          embedding: [0, 1, 0],
          clusterCoordinates: {
            x: 35,
            y: 25,
            clusterId: 1,
            clusterName: 'Monastic Mysteries',
            clusterThesis: 'Scholarly riddles in quiet cloisters.',
          },
        },
      },
    });

    render(
      <MemoryRouter initialEntries={['/library/lib-sky/constellations']}>
        <Routes>
          <Route
            path="/library/:id/constellations"
            element={<ConstellationView />}
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByTestId('bulk-enrichment-cta-banner'),
      ).toBeInTheDocument();
      expect(
        document.getElementById('constellation-interaction-stage'),
      ).not.toBeNull();
    });

    const stageEl = document.getElementById('constellation-interaction-stage');
    const bannerEl = screen.getByTestId('bulk-enrichment-cta-banner');
    expect(
      stageEl &&
        stageEl.compareDocumentPosition(bannerEl) &
          Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    expect(
      screen.getByText('1 book is missing semantic embeddings'),
    ).toBeInTheDocument();

    // Policy 5: ZERO mount-time writes/enrichment RPCs!
    expect(trpcVanilla.enrichment.trigger.mutate).not.toHaveBeenCalled();
    expect(trpcVanilla.enrichment.startJob.mutate).not.toHaveBeenCalled();
    expect(mockGenerateClusterThemesMutateAsync).not.toHaveBeenCalled();
    expect(trpcVanilla.book.batchUpsert.mutate).not.toHaveBeenCalled();
  });

  it('hydrates instantaneously from precomputed getConstellationTopology cache with zero getBookDetailsChunk calls', async () => {
    const {trpcVanilla} = await import('../lib/trpc');
    const {computeConstellationBookIdsHash} =
      await import('../schemas/constellation');

    mockUseLibraryData.mockReturnValue({
      library: {
        id: 'lib-cached',
        name: 'Precomputed Atlas',
        ownerId: 'u1',
        callerRole: 'owner',
      },
      books: [
        {
          id: 'c1',
          libraryId: 'lib-cached',
          title: 'Dune',
          author: 'Frank Herbert',
          bookDetailsMetadata: {
            hasEmbedding: true,
            hasClusterCoordinates: true,
          },
        },
        {
          id: 'c2',
          libraryId: 'lib-cached',
          title: 'Hyperion',
          author: 'Dan Simmons',
          bookDetailsMetadata: {
            hasEmbedding: true,
            hasClusterCoordinates: true,
          },
        },
        {
          id: 'c3',
          libraryId: 'lib-cached',
          title: 'Solaris',
          author: 'Stanislaw Lem',
          bookDetailsMetadata: {
            hasEmbedding: true,
            hasClusterCoordinates: true,
          },
        },
      ],
      isBooksLoading: false,
    });

    mockUseGetConstellationTopologyQuery.mockReturnValue({
      data: {
        version: 1,
        scope: 'library',
        libraryId: 'lib-cached',
        bookCount: 3,
        embeddedBookIdsHash: computeConstellationBookIdsHash([
          'c1',
          'c2',
          'c3',
        ]),
        clusters: [
          {
            id: 0,
            name: 'Precomputed Galaxies',
            thesis: 'Cached topology rendered with zero worker compute.',
          },
        ],
        points: [
          {
            bookId: 'c1',
            x: -20,
            y: 10,
            clusterId: 0,
            neighbors: [{bookId: 'c2', clusterId: 0, similarity: 0.92}],
          },
          {
            bookId: 'c2',
            x: 20,
            y: -10,
            clusterId: 0,
            neighbors: [{bookId: 'c1', clusterId: 0, similarity: 0.92}],
          },
          {
            bookId: 'c3',
            x: 5,
            y: 25,
            clusterId: 0,
            neighbors: [{bookId: 'c1', clusterId: 0, similarity: 0.88}],
          },
        ],
        bridges: [],
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      isLoading: false,
    });

    render(
      <MemoryRouter initialEntries={['/library/lib-cached/constellations']}>
        <Routes>
          <Route
            path="/library/:id/constellations"
            element={<ConstellationView />}
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getAllByText('Precomputed Galaxies').length,
      ).toBeGreaterThan(0);
    });
    expect(trpcVanilla.book.getBookDetailsChunk.mutate).not.toHaveBeenCalled();
    expect(
      trpcVanilla.book.saveConstellationTopology.mutate,
    ).not.toHaveBeenCalled();
  });
});
