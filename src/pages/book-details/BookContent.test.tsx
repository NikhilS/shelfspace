import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {enrichmentLiveStore} from '../../stores/enrichmentLiveStore';
import type {Book} from '../../types';
import {BookContent} from './BookContent';

const mockEnrichmentTriggerMutate =
  vi.fn<(...args: unknown[]) => Promise<{processedCount: number}>>();
const mockUseBook =
  vi.fn<
    (
      libId: string,
      bookId: string,
      passedCanEdit: boolean,
      isActive?: boolean,
    ) => unknown
  >();

vi.mock('../../hooks/useAppPermissions', () => ({
  useAppPermissions: () => ({
    hasAiPlan: true,
    isAdmin: false,
    isAppAllowed: true,
  }),
}));

vi.mock('../../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));

vi.mock('../../stores/authStore', () => ({
  useAuth: () => ({
    user: {uid: 'u1', displayName: 'Nikhil', email: 'u1@example.com'},
  }),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      book: {
        get: {invalidate: vi.fn(), setData: vi.fn()},
        list: {invalidate: vi.fn(), setData: vi.fn()},
      },
      readingTracker: {
        getShelf: {setData: vi.fn(), invalidate: vi.fn()},
        getUnreadLibraryBooks: {setData: vi.fn(), invalidate: vi.fn()},
      },
      library: {
        get: {setData: vi.fn(), invalidate: vi.fn()},
        list: {setData: vi.fn(), invalidate: vi.fn()},
      },
    }),
    gemini: {
      generateBookInsights: {
        useMutation: () => ({
          mutateAsync: vi.fn().mockResolvedValue('Literary notes...'),
        }),
      },
    },
  },
  trpcVanilla: {
    enrichment: {
      trigger: {
        mutate: (...args: unknown[]) => mockEnrichmentTriggerMutate(...args),
      },
    },
    book: {
      get: {
        query: vi.fn().mockResolvedValue(null),
      },
    },
  },
}));

vi.mock('./useBook', () => ({
  useBook: (
    libId: string,
    bookId: string,
    passedCanEdit: boolean,
    isActive?: boolean,
  ) => mockUseBook(libId, bookId, passedCanEdit, isActive),
}));

const missingDetailsBook: Book = {
  id: 'b-1',
  title: 'Piranesi',
  author: 'Susanna Clarke',
  addedAt: '2026-01-01T00:00:00.000Z',
  enrichmentStatus: {},
};

const richMonographBook: Book = {
  id: 'b-rich',
  libraryId: 'lib-1',
  title: 'The Left Hand of Darkness',
  author: 'Ursula K. Le Guin',
  coverUrl:
    'https://books.google.com/books/content?id=lhod&printsec=frontcover',
  publishedDate: '1969',
  pageCount: 286,
  isbn: '9780441478125',
  format: 'physical',
  primaryGenre: 'Science Fiction',
  subgenres: ['Anthropological Sci-Fi'],
  series: 'Hainish Cycle',
  readingStatus: 'reading',
  userRating: 5,
  synopsis: 'A lone human emissary is sent to Winter.',
  authorBio: 'Ursula K. Le Guin was an acclaimed American author.',
  sources: ['google_books', 'open_library'],
  addedAt: '2026-02-14T00:00:00.000Z',
  geoMetadata: {
    isNonEarth: true,
    countries: [],
  },
  temporalMetadata: {
    isNonHistorical: false,
    eraName: 'Ekumen Far Future',
    startYear: 4870,
    endYear: 4872,
    rationale: 'Chronicles Genly Ai on Gethen during Ekumenical Year 93.',
  },
  clusterCoordinates: {
    x: 12,
    y: -8,
    clusterId: 2,
    clusterName: 'Speculative Worlds & Alterity',
    clusterThesis: 'Explorations of culture, gender, and estranged diplomacy.',
  },
};

describe('BookContent (Exhibition Monograph + Zero Mount Writes)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    enrichmentLiveStore.resetForTesting();
    mockEnrichmentTriggerMutate.mockResolvedValue({processedCount: 1});
    mockUseBook.mockImplementation(
      (_libId: string, _bookId: string, passedCanEdit: boolean) => ({
        book: missingDetailsBook,
        bookBase: missingDetailsBook,
        bookDetails: null,
        libraryName: 'Sterling Place',
        reviews: [],
        isLoading: false,
        canEdit: passedCanEdit,
        deleteBook: vi.fn(),
        updateReadingStatus: vi.fn().mockResolvedValue(undefined),
        addReview: vi.fn().mockResolvedValue(undefined),
        updateBook: vi.fn().mockResolvedValue(undefined),
        updateBookOptimistically: vi.fn(),
      }),
    );
  });

  it('performs zero enrichment RPCs on mount, shows 1-click details banner for editors, and triggers synopsis+authorBio on click', async () => {
    render(
      <MemoryRouter>
        <BookContent
          libraryId="lib-1"
          bookId="b-1"
          isActive={true}
          onNavigateBack={vi.fn()}
          canEdit={true}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByTestId('book-missing-details-banner'),
    ).toBeInTheDocument();
    expect(mockEnrichmentTriggerMutate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('book-fetch-missing-details-btn'));

    await waitFor(() => {
      expect(mockEnrichmentTriggerMutate).toHaveBeenCalledTimes(1);
    });
    expect(mockEnrichmentTriggerMutate).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      enrichmentTypes: ['synopsis', 'authorBio'],
      bookIds: ['b-1'],
    });
  });

  it('hides missing-details CTA banner for viewers (canEdit=false)', () => {
    render(
      <MemoryRouter>
        <BookContent
          libraryId="lib-1"
          bookId="b-1"
          isActive={true}
          onNavigateBack={vi.fn()}
          canEdit={false}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId('book-missing-details-banner')).toBeNull();
    expect(mockEnrichmentTriggerMutate).not.toHaveBeenCalled();
  });

  it('renders unobstructed cover with lightbox zoom, vitals ribbon, connected StoryWorldAtlas links, sibling books strip, and EditionColophon with Copy ISBN', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: {writeText: writeTextMock},
    });

    const siblingBook: Book = {
      id: 'b-sibling',
      libraryId: 'lib-1',
      title: 'The Dispossessed',
      author: 'Ursula K. Le Guin',
      series: 'Hainish Cycle',
      addedAt: '2026-02-15T00:00:00.000Z',
    };

    mockUseBook.mockImplementation(() => ({
      book: richMonographBook,
      bookBase: richMonographBook,
      bookDetails: {
        synopsis: richMonographBook.synopsis,
        authorBio: richMonographBook.authorBio,
        clusterCoordinates: richMonographBook.clusterCoordinates,
      },
      libraryName: 'Sterling Place',
      reviews: [],
      isLoading: false,
      canEdit: true,
      deleteBook: vi.fn(),
      updateReadingStatus: vi.fn().mockResolvedValue(undefined),
      addReview: vi.fn().mockResolvedValue(undefined),
      updateBook: vi.fn().mockResolvedValue(undefined),
      updateBookOptimistically: vi.fn(),
    }));

    render(
      <MemoryRouter>
        <BookContent
          libraryId="lib-1"
          bookId="b-rich"
          isActive={true}
          cachedBooks={[richMonographBook, siblingBook]}
          onNavigateBack={vi.fn()}
          canEdit={true}
        />
      </MemoryRouter>,
    );

    // 1. Unobstructed cover frame (zero status pills inside cover frame) + ambient glow + lightbox trigger
    const coverFrame = screen.getByTestId('book-detail-cover-frame');
    expect(coverFrame).not.toHaveTextContent(/READING|FINISHED|WANT TO READ/);
    expect(screen.getByTestId('book-ambient-cover-aura')).toBeInTheDocument();

    // 2. Vital-stats ribbon surfaces pageCount & estimated read time without "Unknown"
    const vitals = screen.getByTestId('book-vitals-ribbon');
    expect(vitals).toHaveTextContent('1969');
    expect(vitals).toHaveTextContent('286 pages');
    expect(vitals).toHaveTextContent('~5 hr read');

    // 3. Interactive author & series links
    expect(screen.getByTestId('book-author-filter-link')).toHaveTextContent(
      'Ursula K. Le Guin',
    );
    expect(screen.getByTestId('book-series-filter-chip')).toHaveTextContent(
      'Hainish Cycle',
    );

    // 4. Connected StoryWorldAtlas portals (World Map, Timeline, Thematic Constellations)
    expect(screen.getByTestId('atlas-world-map-link')).toHaveAttribute(
      'href',
      '/library/lib-1/map?scope=fictional',
    );
    expect(screen.getByTestId('atlas-timeline-link')).toHaveAttribute(
      'href',
      expect.stringContaining('/library/lib-1/timeline?mode=setting'),
    );
    expect(screen.getByTestId('atlas-constellation-link')).toHaveAttribute(
      'href',
      '/library/lib-1/constellation?book=b-rich&cluster=2',
    );
    expect(
      screen.getByText('Speculative Worlds & Alterity'),
    ).toBeInTheDocument();

    // 5. "More on Your Shelf" inset horizontal shelf rail with touch-scroll isolation
    const siblingStrip = screen.getByTestId('more-on-shelf-strip');
    expect(siblingStrip).toHaveTextContent('The Dispossessed');
    const siblingRail = screen.getByTestId('more-on-shelf-rail');
    expect(siblingRail).toHaveAttribute('data-no-swipe', 'true');
    expect(siblingRail).toHaveAttribute('data-horizontal-scroll', 'true');
    expect(siblingRail).toHaveAttribute('role', 'region');

    // 6. EditionColophon displays real shelf name ("Sterling Place"), provenance, and Copy ISBN
    const colophons = screen.getAllByTestId('edition-colophon');
    expect(colophons[0]).toHaveTextContent('Sterling Place');
    expect(colophons[0]).toHaveTextContent('Google Books · Open Library');

    const copyBtns = screen.getAllByTestId('copy-isbn-btn');
    fireEvent.click(copyBtns[0]);
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith('9780441478125');
    });

    // 7. Clicking cover zoom trigger opens CoverLightboxDialog
    fireEvent.click(screen.getByTestId('book-cover-zoom-trigger'));
    expect(
      await screen.findByAltText('Cover of The Left Hand of Darkness'),
    ).toBeInTheDocument();
  });
});
