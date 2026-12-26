import {describe, it, expect, vi, beforeEach} from 'vitest';
import {act, render, screen, fireEvent, waitFor} from '@testing-library/react';
import {WorldMapView} from './WorldMapView';
import {MemoryRouter, Route, Routes} from 'react-router-dom';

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
      startJob: {mutate: vi.fn()},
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
      locations: [
        {
          name: 'Nantucket, MA, USA',
          adminLevel: 'city',
          rationale: 'Ishmael sets sail.',
          coordinates: {lat: 41.2835, lng: -70.0995},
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
      locations: [],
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

    // Asynchronously assert that the side panel matches Nantucket, MA, USA
    const locationHeader = await screen.findByRole('heading', {
      name: /Nantucket, MA, USA/i,
    });
    expect(locationHeader).toBeDefined();

    expect(screen.getAllByText(/Moby Dick/i).length).toBeGreaterThanOrEqual(1);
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
    expect(screen.getByText(/Top Literary Capitals/i)).toBeInTheDocument();
    expect(screen.getByText(/Regional Coverage/i)).toBeInTheDocument();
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

    // 2-state CTA banner surfaces missing count
    expect(
      screen.getByTestId('bulk-enrichment-cta-banner'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('1 book is missing literary settings'),
    ).toBeInTheDocument();

    // Clicking CTA button initiates enrichment
    await act(async () => {
      fireEvent.click(screen.getByTestId('bulk-enrichment-start-btn'));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(trpcVanilla.enrichment.trigger.mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          libraryId: 'lib-1',
          enrichmentType: 'geo',
          bookIds: ['b3'],
        }),
      );
    });
  });
});
