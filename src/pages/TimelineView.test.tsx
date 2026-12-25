import {beforeEach, describe, it, expect, vi} from 'vitest';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {TimelineView} from './TimelineView';

vi.mock('../stores/authStore', () => ({
  useAuth: () => ({
    user: {uid: 'u1', email: 'test@example.com'},
  }),
  useAuthStore: () => ({
    user: {uid: 'u1', email: 'test@example.com'},
  }),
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
  },
  trpcVanilla: {
    book: {
      updateStatus: {mutate: vi.fn()},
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
  },
}));

const mockUseLibraryData = vi.hoisted(() =>
  vi.fn<(...args: unknown[]) => unknown>(),
);

vi.mock('../hooks/useLibraryData', () => ({
  useLibraryData: (...args: unknown[]) => mockUseLibraryData(...args),
}));

describe('TimelineView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseLibraryData.mockReturnValue({
      library: {
        id: 'lib-1',
        name: 'Chronicle Shelf',
        ownerId: 'u1',
        callerRole: 'owner',
      },
      books: [
        {
          id: 'b1',
          title: 'Meditations',
          author: 'Marcus Aurelius',
          libraryId: 'lib-1',
          temporalMetadata: {
            startYear: 161,
            endYear: 180,
            eraName: 'Roman Empire',
            rationale: 'Written during the Marcomannic Wars.',
            confidence: 'high',
            isNonHistorical: false,
          },
        },
        {
          id: 'b2',
          title: 'Neuromancer',
          author: 'William Gibson',
          libraryId: 'lib-1',
          temporalMetadata: {
            isNonHistorical: true,
            confidence: 'high',
            rationale: 'Fictional cyberpunk setting.',
          },
        },
      ],
      isBooksLoading: false,
    });
  });
  it('renders the D3 + HTML5 Canvas meandering river timeline view with century scrubber, riverbank docks, and presets', async () => {
    const {trpcVanilla} = await import('../lib/trpc');
    render(
      <MemoryRouter initialEntries={['/library/lib-1/timeline']}>
        <Routes>
          <Route path="/library/:id/timeline" element={<TimelineView />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(trpcVanilla.enrichment.getJobStatus.query).toHaveBeenCalled();
    });

    expect(screen.getByText('Back to Library')).toBeInTheDocument();
    expect(screen.getByText('Historical Timeline')).toBeInTheDocument();
    expect(screen.getByText('All-Time Focus')).toBeInTheDocument();
    expect(screen.getByText('Ancient & BCE Era')).toBeInTheDocument();
    expect(screen.getByText('Century Highlights')).toBeInTheDocument();
    expect(screen.getByText('Jump to Era')).toBeInTheDocument();
    expect(screen.getAllByText('Roman Empire').length).toBeGreaterThan(0);
    expect(screen.getByText('Span Arc:')).toBeInTheDocument();
    // Semantic grouping scale control replaces raw 1x/5x/20x slider
    expect(
      screen.getByRole('radio', {name: '500-Year Eras'}),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', {name: 'Centuries'})).toBeInTheDocument();
    expect(screen.getByRole('radio', {name: 'Decades'})).toBeInTheDocument();
    // Story Setting Era / Publication Year axis switcher
    expect(
      screen.getByRole('radio', {name: /Publication Year/i}),
    ).toBeInTheDocument();
    // Persistent Chronicle Directory rail renders cleanly when no era is selected
    expect(
      screen.getByRole('complementary', {name: /Chronicle overview/i}),
    ).toBeInTheDocument();
    // Single keyboard button stop inside the river bend dock (harbor buoy is visual-only, not a duplicate tab stop)
    const riverDock = document.getElementById('river-dock-0');
    expect(riverDock).not.toBeNull();
    if (riverDock) {
      expect(within(riverDock).getAllByRole('button')).toHaveLength(1);
    }
  });

  it('opens the Epoch Curatorial Drawer on desktop and Radix Mobile Bottom Sheet on mobile viewports when a peninsula dock is clicked', async () => {
    const {trpcVanilla} = await import('../lib/trpc');
    const desktopRender = render(
      <MemoryRouter initialEntries={['/library/lib-1/timeline']}>
        <Routes>
          <Route path="/library/:id/timeline" element={<TimelineView />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(trpcVanilla.enrichment.getJobStatus.query).toHaveBeenCalled();
    });

    const inspectBtn = screen.getByRole('button', {
      name: /Inspect Roman Empire/i,
    });
    fireEvent.click(inspectBtn);

    expect(
      screen.getByRole('complementary', {
        name: /Selected epoch: Roman Empire/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('dialog', {
        name: /Epoch books: Roman Empire/i,
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('link', {name: /Meditations/i})[0],
    ).toHaveAttribute('href', '/library/lib-1/book/b1');

    desktopRender.unmount();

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
        <MemoryRouter initialEntries={['/library/lib-1/timeline']}>
          <Routes>
            <Route path="/library/:id/timeline" element={<TimelineView />} />
          </Routes>
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(trpcVanilla.enrichment.getJobStatus.query).toHaveBeenCalled();
      });

      fireEvent.click(
        screen.getByRole('button', {
          name: /Inspect Roman Empire/i,
        }),
      );

      expect(
        screen.getByRole('dialog', {
          name: /Roman Empire/i,
        }),
      ).toBeInTheDocument();
      expect(
        screen.getAllByRole('link', {name: /Meditations/i})[0],
      ).toHaveAttribute('href', '/library/lib-1/book/b1');
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('renders Reading Mode copy and Back to Reading Room link on /reading/timeline', () => {
    render(
      <MemoryRouter initialEntries={['/reading/timeline']}>
        <Routes>
          <Route path="/reading/timeline" element={<TimelineView />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Back to Reading Room')).toBeInTheDocument();
    expect(
      screen.getByText(/Follow your reading life through history/i),
    ).toBeInTheDocument();
  });

  it('performs zero mount-time enrichment writes when books lack temporalMetadata and renders the 2-state CTA banner', async () => {
    const {trpcVanilla} = await import('../lib/trpc');
    mockUseLibraryData.mockReturnValue({
      library: {
        id: 'lib-1',
        name: 'Chronicle Shelf',
        ownerId: 'u1',
        callerRole: 'owner',
      },
      books: [
        {
          id: 'b-missing-era',
          title: 'Undated Chronicle',
          author: 'Author Y',
          libraryId: 'lib-1',
        },
      ],
      isBooksLoading: false,
    });

    render(
      <MemoryRouter initialEntries={['/library/lib-1/timeline']}>
        <Routes>
          <Route path="/library/:id/timeline" element={<TimelineView />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(trpcVanilla.enrichment.getJobStatus.query).toHaveBeenCalled();
    });

    expect(trpcVanilla.enrichment.startJob.mutate).not.toHaveBeenCalled();
    expect(trpcVanilla.enrichment.trigger.mutate).not.toHaveBeenCalled();
    expect(
      screen.getByTestId('bulk-enrichment-cta-banner'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('1 book is missing historical eras'),
    ).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('bulk-enrichment-start-btn'));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(trpcVanilla.enrichment.trigger.mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          libraryId: 'lib-1',
          enrichmentType: 'temporal',
          bookIds: ['b-missing-era'],
        }),
      );
    });
  });
});
