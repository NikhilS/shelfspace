import type {User} from 'firebase/auth';
import {describe, it, expect, vi} from 'vitest';
import {render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {LibraryOverview} from './LibraryOverview';
import {type Library, type Book} from '../../types';

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      books: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        get: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
      libraries: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        get: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
      readingStates: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
    }),
    users: {
      getMe: {
        useQuery: () => ({
          data: {isAppAllowed: true, isAdmin: false, hasAiPlan: true},
          isLoading: false,
          refetch: vi.fn(),
        }),
      },
    },
  },
  trpcVanilla: {
    readingStates: {
      upsert: {
        mutate: vi.fn().mockResolvedValue({}),
      },
    },
  },
}));

describe('LibraryOverview - Curated Shelf Monograph Hierarchy', () => {
  const mockLibrary: Library = {
    id: 'lib-1',
    name: 'Philosophy & Fiction',
    ownerId: 'u1',
    ownerName: 'Jordan',
    createdAt: '2024-01-01',
    access: {'jordan@test.com': 'owner'},
  };

  const mockUser = {
    uid: 'u1',
    email: 'jordan@test.com',
  } as unknown as User;

  const mockBooks: Book[] = [
    {
      id: 'b1',
      title: 'Klara and the Sun',
      author: 'Kazuo Ishiguro',
      libraryId: 'lib-1',
      primaryGenre: 'Science Fiction',
      subgenres: ['Literary Sci-Fi'],
      readingStatus: 'reading',
      addedAt: '2024-01-01',
      coverUrl: 'https://example.com/klara.jpg',
    },
    {
      id: 'b2',
      title: 'Meditations',
      author: 'Marcus Aurelius',
      libraryId: 'lib-1',
      primaryGenre: 'Philosophy',
      subgenres: ['Ancient & Classical'],
      readingStatus: 'finished',
      addedAt: '2024-01-02',
      coverUrl: 'https://example.com/meditations.jpg',
    },
    {
      id: 'b3',
      title: 'Neuromancer',
      author: 'William Gibson',
      libraryId: 'lib-1',
      primaryGenre: 'Science Fiction',
      synopsis:
        'The seminal cyberpunk vision that defined cyberspace and artificial intelligence.',
      readingStatus: 'unset',
      addedAt: '2024-01-03',
      coverUrl: 'https://example.com/neuromancer.jpg',
    },
  ];

  const defaultProps = {
    books: mockBooks,
    library: mockLibrary,
    user: mockUser,
    setCurrentTab: vi.fn(),
    setFilterGenre: vi.fn(),
    selectGenreAndGoToCollection: vi.fn(),
    selectStatusAndGoToCollection: vi.fn(),
    selectAuthorAndGoToCollection: vi.fn(),
  };

  it('renders Pulse & Spotlight, Shelf Reading Ledger below Waiting on This Shelf, Collection Signature, Recent Acquisitions, and Explore Perspectives in order', () => {
    const {container} = render(
      <MemoryRouter>
        <LibraryOverview {...defaultProps} />
      </MemoryRouter>,
    );

    const sections = Array.from(container.querySelectorAll('section'));
    const sectionLabels = sections
      .map(s => s.getAttribute('aria-label'))
      .filter(Boolean);

    expect(sectionLabels).toEqual([
      'Shelf reading pulse and spotlight',
      'Waiting on this shelf spotlight',
      'Shelf reading progress',
      'Collection signature',
      'Recent Acquisitions',
      'Explore Collection Visualizers',
    ]);

    const spotlightCard = screen.getByTestId('shelf-unread-spotlight-card');
    const ledgerCard = screen.getByTestId('shelf-reading-progress-card');
    expect(
      spotlightCard.compareDocumentPosition(ledgerCard) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows Reading Pulse & Shelf Spotlight with CurrentlyReadingCard and ShelfUnreadSpotlightCard above Collection Signature', () => {
    render(
      <MemoryRouter>
        <LibraryOverview {...defaultProps} />
      </MemoryRouter>,
    );

    expect(
      screen.getByText('Reading Pulse & Shelf Spotlight'),
    ).toBeInTheDocument();
    const currentlyReadingCard = screen.getByTestId('currently-reading-card');
    const spotlightCard = screen.getByTestId('shelf-unread-spotlight-card');
    const signatureHeading = screen.getByText('Collection Signature');
    expect(currentlyReadingCard).toBeInTheDocument();
    expect(spotlightCard).toBeInTheDocument();
    expect(signatureHeading).toBeInTheDocument();
    expect(
      currentlyReadingCard.compareDocumentPosition(signatureHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getAllByText('Klara and the Sun').length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Neuromancer').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId('top-authors-card')).toBeInTheDocument();
  });

  it('shows Shelf Spotlight when no books are actively being read', () => {
    const noReadingBooks = mockBooks.map(b =>
      b.readingStatus === 'reading'
        ? {...b, readingStatus: 'unset' as const}
        : b,
    );
    render(
      <MemoryRouter>
        <LibraryOverview {...defaultProps} books={noReadingBooks} />
      </MemoryRouter>,
    );

    expect(screen.getByText('Shelf Spotlight')).toBeInTheDocument();
    const spotlightCard = screen.getByTestId('shelf-unread-spotlight-card');
    const ledgerCard = screen.getByTestId('shelf-reading-progress-card');
    expect(spotlightCard).toBeInTheDocument();
    expect(ledgerCard).toBeInTheDocument();
    expect(
      spotlightCard.compareDocumentPosition(ledgerCard) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('renders Recently Shelved with unboxed recent book covers and browse link', () => {
    render(
      <MemoryRouter>
        <LibraryOverview {...defaultProps} />
      </MemoryRouter>,
    );

    expect(screen.getByText('Recently Shelved')).toBeInTheDocument();
    expect(screen.getByText('Browse All 3 Books')).toBeInTheDocument();
    expect(screen.getAllByText('Meditations').length).toBeGreaterThanOrEqual(1);
  });

  it('renders Explore The Collection with Timeline, World Map, Constellation, and Have You Read It? links', () => {
    render(
      <MemoryRouter>
        <LibraryOverview {...defaultProps} />
      </MemoryRouter>,
    );

    expect(screen.getByText('Explore The Collection')).toBeInTheDocument();
    expect(screen.getByText('Historical Timeline')).toBeInTheDocument();
    expect(screen.getByText('Literary World Map')).toBeInTheDocument();
    expect(screen.getByText('Thematic Constellations')).toBeInTheDocument();
    expect(
      screen.getAllByText('Have You Read It?').length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('renders the unified swipeable CurrentlyReadingCard when multiple books in the library are being read', () => {
    const selectStatusAndGoToCollection = vi.fn();
    const multiReadingBooks: Book[] = [
      ...mockBooks,
      {
        id: 'b4',
        title: 'The Left Hand of Darkness',
        author: 'Ursula K. Le Guin',
        libraryId: 'lib-1',
        primaryGenre: 'Science Fiction',
        readingStatus: 'reading',
        addedAt: '2024-01-04',
      },
      {
        id: 'b5',
        title: 'Invisible Cities',
        author: 'Italo Calvino',
        libraryId: 'lib-1',
        primaryGenre: 'Fiction',
        readingStatus: 'reading',
        addedAt: '2024-01-05',
      },
    ];

    render(
      <MemoryRouter>
        <LibraryOverview
          {...defaultProps}
          books={multiReadingBooks}
          selectStatusAndGoToCollection={selectStatusAndGoToCollection}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('3 Active')).toBeInTheDocument();
    expect(screen.getByTestId('book-swipe-deck')).toBeInTheDocument();
    expect(
      screen.getByTestId('currently-reading-step-indicator'),
    ).toHaveTextContent('1 / 3');
    expect(
      screen.queryByText(/In Philosophy & Fiction/i),
    ).not.toBeInTheDocument();

    const viewAllBtn = screen.getByTestId('currently-reading-view-all');
    expect(viewAllBtn).toHaveTextContent('View All (3)');
    viewAllBtn.click();
    expect(selectStatusAndGoToCollection).toHaveBeenCalledWith('reading');
  });

  it('renders the 3-path Empty Library Cataloging Atelier when library has 0 books', () => {
    render(
      <MemoryRouter>
        <LibraryOverview {...defaultProps} books={[]} />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('empty-library-atelier')).toBeInTheDocument();
    expect(screen.getByText('Ready for Its First Books')).toBeInTheDocument();
    expect(screen.getByText('Add Your First Book')).toBeInTheDocument();
    expect(screen.getByText('Snap a Bookshelf Photo')).toBeInTheDocument();
    expect(screen.getByText('Search or Scan ISBN')).toBeInTheDocument();
    expect(screen.getByText('Import CSV or Goodreads')).toBeInTheDocument();
  });
});
