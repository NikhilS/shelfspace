import {describe, it, expect, vi, beforeEach} from 'vitest';
import {act, render, screen, fireEvent, waitFor} from '@testing-library/react';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {enrichmentLiveStore} from '../stores/enrichmentLiveStore';
import {WorldMapView} from './WorldMapView';

// Mock Auth
vi.mock('../stores/authStore', () => ({
  useAuth: () => ({user: {uid: 'u1'}, logOut: vi.fn()}),
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      book: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        get: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
      library: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        get: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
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
          isLoading: false,
          refetch: vi.fn(),
        }),
      },
      getUnreadLibraryBooks: {
        useQuery: () => ({
          data: [],
          isLoading: false,
          refetch: vi.fn(),
        }),
      },
    },
    enrichment: {
      trigger: {
        useMutation: () => ({mutateAsync: vi.fn()}),
      },
    },
  },
  trpcVanilla: {
    enrichment: {
      trigger: {
        mutate: vi.fn().mockResolvedValue({
          results: [],
          processedCount: 1,
          failedCount: 0,
        }),
      },
      startJob: {
        mutate: vi.fn().mockResolvedValue({
          jobId: 'job-wm-1',
          libraryId: 'lib-1',
          status: 'running',
          enrichmentTypes: ['geo'],
          totalBooks: 1,
          completedBooks: 0,
          failedBooks: 0,
          overwrite: false,
          startedAt: Date.now(),
          updatedAt: Date.now(),
        }),
      },
      getJobStatus: {query: vi.fn().mockResolvedValue(null)},
      cancelJob: {mutate: vi.fn()},
    },
    book: {
      syncChanges: {query: vi.fn()},
      updateStatus: {mutate: vi.fn()},
    },
  },
}));

// Mock library data response
const mockBooks = [
  {
    id: 'b1',
    title: 'Moby Dick',
    author: 'Herman Melville',
    primaryGenre: 'Adventure',
    subgenres: ['Maritime & Nautical'],
    geoMetadata: {
      isNonEarth: false,
      countries: [
        {
          countryCode: 'US',
          name: 'United States',
          macroRegion: 'North America',
          coordinates: {lat: 39.8283, lng: -98.5795},
          rationale: 'Ishmael sets sail from Nantucket.',
          sublocations: [
            {
              name: 'Nantucket',
              adminLevel: 'city',
              rationale: 'Ishmael sets sail.',
              coordinates: {lat: 41.2835, lng: -70.0995},
            },
          ],
        },
      ],
    },
  },
  {
    id: 'b2',
    title: 'Dune',
    author: 'Frank Herbert',
    primaryGenre: 'Science Fiction',
    subgenres: ['Space Opera'],
    geoMetadata: {
      isNonEarth: true,
      countries: [],
    },
  },
];

const mockUseLibraryData = vi.hoisted(() => vi.fn());

vi.mock('../hooks/useLibraryData', () => ({
  useLibraryData: mockUseLibraryData,
}));

describe('WorldMap Component Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    enrichmentLiveStore.resetForTesting();
    mockUseLibraryData.mockReturnValue({
      books: mockBooks,
      isBooksLoading: false,
    });
  });

  it('renders Map layout title and components correctly', () => {
    render(
      <MemoryRouter>
        <WorldMapView />
      </MemoryRouter>,
    );

    expect(screen.getByText('Literary World Map')).toBeDefined();
    expect(
      screen.getByPlaceholderText(
        /Search setting place, book title or writer name/i,
      ),
    ).toBeDefined();
  });

  it('handles clicking pins and shows details panel', async () => {
    render(
      <MemoryRouter>
        <WorldMapView />
      </MemoryRouter>,
    );

    // Find our marker element
    const marker = screen.getByTestId('map-marker');
    expect(marker).toBeDefined();

    // Click to simulate selection
    fireEvent.click(marker);

    // Asynchronously assert that the side panel matches United States with Nantucket drill-down badge
    const locationHeader = await screen.findByRole('heading', {
      name: /United States/i,
    });
    expect(locationHeader).toBeDefined();

    expect(screen.getAllByText(/Moby Dick/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Nantucket/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Ishmael sets sail/i)).toBeDefined();
  });

  it('displays non-earth books count, Atlas Insights overview, and Earth/Fictional scope toggle', () => {
    render(
      <MemoryRouter>
        <WorldMapView />
      </MemoryRouter>,
    );

    expect(screen.getByText(/Non-Earth Archive/i)).toBeDefined();
    expect(screen.getByText(/Atlas Insights/i)).toBeInTheDocument();
    expect(screen.getByText(/Top Countries/i)).toBeInTheDocument();
    expect(screen.getByText(/Regional Coverage/i)).toBeInTheDocument();

    // Toggle to Top Cities & Regions inside Atlas Insights
    fireEvent.click(screen.getByRole('button', {name: 'Cities'}));
    expect(screen.getByText(/Top Cities & Regions/i)).toBeInTheDocument();
    expect(screen.getByText(/Nantucket, United States/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', {name: /Fit entire world/i}),
    ).toBeInTheDocument();

    // Switch to Fictional Worlds scope to inspect non-Earth settings
    fireEvent.click(screen.getByRole('radio', {name: /Fictional Worlds/i}));
    expect(
      screen.getByText(/Fictional & Non-Earth Worlds/i),
    ).toBeInTheDocument();
    expect(screen.getByText('Dune')).toBeInTheDocument();
  });

  it('performs zero enrichment writes on mount when books are missing geoMetadata, showing the 2-state action banner until clicked', async () => {
    const {trpcVanilla} = await import('../lib/trpc');
    mockUseLibraryData.mockReturnValue({
      library: {
        id: 'lib-1',
        name: 'My Shelf',
        ownerId: 'u1',
        callerRole: 'owner',
      },
      books: [
        ...mockBooks,
        {
          id: 'b3',
          libraryId: 'lib-1',
          title: 'Unmapped Book',
          author: 'Author C',
        },
      ],
      isBooksLoading: false,
    });

    render(
      <MemoryRouter initialEntries={['/library/lib-1/map']}>
        <Routes>
          <Route path="/library/:id/map" element={<WorldMapView />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(trpcVanilla.enrichment.getJobStatus.query).toHaveBeenCalled();
    });

    // Zero mount-time enrichment RPCs
    expect(trpcVanilla.enrichment.startJob.mutate).not.toHaveBeenCalled();
    expect(trpcVanilla.enrichment.trigger.mutate).not.toHaveBeenCalled();

    // 2-state CTA banner surfaces missing count & renders BELOW the map stage
    const stageEl = document.getElementById('map-interaction-stage');
    const controlsEl = document.getElementById('world-map-controls-section');
    const bannerEl = screen.getByTestId('bulk-enrichment-cta-banner');
    expect(stageEl).not.toBeNull();
    expect(controlsEl).not.toBeNull();
    expect(
      stageEl &&
        controlsEl &&
        stageEl.compareDocumentPosition(controlsEl) &
          Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      stageEl &&
        stageEl.compareDocumentPosition(bannerEl) &
          Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByText('1 book is missing literary settings'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('bulk-enrichment-coverage')).toHaveTextContent(
      '2/3 mapped (67%)',
    );

    // Clicking CTA button initiates enrichment
    await act(async () => {
      fireEvent.click(screen.getByTestId('bulk-enrichment-start-btn'));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(trpcVanilla.enrichment.startJob.mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          libraryId: 'lib-1',
          enrichmentTypes: ['geo'],
          bookIds: ['b3'],
        }),
      );
    });
  });

  it('opens the accessible Radix mobile bottom sheet for Insights and pins on narrow mobile viewports', async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 1023px)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      render(
        <MemoryRouter>
          <WorldMapView />
        </MemoryRouter>,
      );

      // Mobile Insights button opens the bottom sheet with Atlas Insights
      fireEvent.click(
        screen.getByRole('button', {name: /Open atlas insights/i}),
      );
      expect(
        screen.getByRole('dialog', {name: /Atlas Insights/i}),
      ).toBeInTheDocument();

      // Dismiss sheet, then click a map pin to inspect United States in the mobile sheet
      fireEvent.keyDown(document, {key: 'Escape'});
      await waitFor(() => {
        expect(
          screen.queryByRole('dialog', {name: /Atlas Insights/i}),
        ).toBeNull();
      });

      fireEvent.click(screen.getByTestId('map-marker'));
      expect(
        await screen.findByRole('dialog', {
          name: /United States/i,
        }),
      ).toBeInTheDocument();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('tracks active filters in the shared deck and clears them with Reset all', () => {
    render(
      <MemoryRouter>
        <WorldMapView />
      </MemoryRouter>,
    );

    const searchInput = screen.getByPlaceholderText(
      /Search setting place, book title or writer name/i,
    );
    fireEvent.change(searchInput, {target: {value: 'Moby'}});
    fireEvent.click(screen.getByRole('button', {name: 'Finished'}));

    expect(
      screen.getByTestId('visualizer-active-filter-count'),
    ).toHaveTextContent('2 active');
    expect(screen.getByTestId('visualizer-filters-jump-btn')).toHaveTextContent(
      'Filters · 2',
    );

    fireEvent.click(screen.getByTestId('visualizer-reset-filters-btn'));
    expect(searchInput).toHaveValue('');
    expect(screen.queryByTestId('visualizer-active-filter-count')).toBeNull();
  });
});
