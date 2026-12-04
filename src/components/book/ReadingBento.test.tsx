import React from 'react';
import {describe, it, expect, vi} from 'vitest';
import {render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {ReadingBento} from './ReadingBento';
import type {TrackedBookItem} from '../../types';

vi.mock('../../stores/authStore', () => ({
  useAuth: () => ({
    user: {uid: 'u1', email: 'reader@example.com'},
  }),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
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
      getRecommendations: {
        useQuery: () => ({
          data: undefined,
          isLoading: false,
          isFetching: false,
          error: null,
          refetch: vi.fn(),
        }),
      },
      dismissRecommendation: {
        useMutation: () => ({
          mutateAsync: vi.fn().mockResolvedValue({
            success: true,
            dismissedKey: 'mock',
          }),
        }),
      },
    },
  },
}));

vi.mock('../../pages/dashboard/useReadingShelf', () => ({
  useReadingShelf: () => ({
    allItems: [],
    counts: {all: 0, want_to_read: 0, reading: 0, finished: 0, abandoned: 0},
    isLoading: false,
    updateItemStatus: vi.fn(),
    trackBookItem: vi.fn(),
  }),
}));

vi.mock('../../hooks/usePickOfTheDay', () => ({
  usePickOfTheDay: () => ({
    pickOfTheDay: {
      title: 'The Left Hand of Darkness',
      author: 'Ursula K. Le Guin',
      reason: 'Matches your love of speculative worlds.',
    },
    isGeneratingPick: false,
    generateNewPick: vi.fn(),
    error: null,
  }),
}));

const sampleBooks: TrackedBookItem[] = [
  {
    id: 'b-lib1-reading',
    libraryId: 'lib-1',
    libraryName: 'Sterling Place',
    isVirtual: false,
    ownershipStatus: 'owned',
    readingStatus: 'reading',
    title: 'Project Hail Mary',
    author: 'Andy Weir',
    primaryGenre: 'Science Fiction',
    addedAt: '2026-01-01',
  },
  {
    id: 'b-virtual-finished',
    libraryId: 'virtual_u1',
    libraryName: 'Personal Reading Shelf',
    isVirtual: true,
    ownershipStatus: 'unowned',
    readingStatus: 'finished',
    userRating: 5,
    title: 'Piranesi',
    author: 'Susanna Clarke',
    primaryGenre: 'Fantasy',
    addedAt: '2026-01-02',
  },
  {
    id: 'b-lib1-finished',
    libraryId: 'lib-1',
    libraryName: 'Sterling Place',
    isVirtual: false,
    ownershipStatus: 'owned',
    readingStatus: 'finished',
    userRating: 4,
    title: 'Dune',
    author: 'Frank Herbert',
    primaryGenre: 'Science Fiction',
    addedAt: '2026-01-03',
  },
];

describe('ReadingBento', () => {
  it('renders consolidated Read + Currently Reading books in personal-reading mode', () => {
    render(
      <MemoryRouter>
        <ReadingBento mode="personal-reading" books={sampleBooks} />
      </MemoryRouter>,
    );

    expect(
      screen.getByTestId('reading-bento-personal-reading'),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText('Project Hail Mary').length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Last 2 Read')).toBeInTheDocument();
    expect(screen.getByText('2 volumes read')).toBeInTheDocument();
    expect(screen.getByText('Explore Your Reading')).toBeInTheDocument();

    const timelineLink = screen.getByText('Historical Timeline').closest('a');
    expect(timelineLink).toHaveAttribute('href', '/reading/timeline');
  });

  it('scopes displayed books and exploratory links to a specific library when libraryId is provided', () => {
    render(
      <MemoryRouter>
        <ReadingBento libraryId="lib-1" books={sampleBooks} />
      </MemoryRouter>,
    );

    expect(
      screen.getByTestId('reading-bento-library-lib-1'),
    ).toBeInTheDocument();
    // Only lib-1 books ('Project Hail Mary' and 'Dune') are included; 'Piranesi' (virtual_u1) is excluded
    expect(
      screen.getAllByText('Project Hail Mary').length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Last 1 Read')).toBeInTheDocument();
    expect(screen.getByText('1 volume read')).toBeInTheDocument();
    expect(screen.queryByText('Piranesi')).not.toBeInTheDocument();
    expect(screen.getByText('Explore Library Reading')).toBeInTheDocument();

    const timelineLink = screen.getByText('Historical Timeline').closest('a');
    expect(timelineLink).toHaveAttribute('href', '/library/lib-1/timeline');
  });

  it('includes unread library books in SuggestedNextReadsCard when an unread library book exists', () => {
    render(
      <MemoryRouter>
        <ReadingBento
          mode="personal-reading"
          books={sampleBooks}
          unreadLibraryBooks={[
            {
              id: 'b-lib2-unread',
              libraryId: 'lib-2',
              libraryName: 'Shared Family Library',
              readingStatus: 'unset',
              title: 'The Dispossessed',
              author: 'Ursula K. Le Guin',
              primaryGenre: 'Science Fiction',
              synopsis: 'An ambiguous utopia across twin worlds.',
              addedAt: '2026-01-05',
            },
          ]}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByText('From Your Libraries · Shared Family Library'),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText('The Dispossessed').length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText(/Ursula K\. Le Guin · Shared Family Library/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/An ambiguous utopia across twin worlds\./),
    ).toBeInTheDocument();
  });

  it('omits library shelf badges when no unread books exist across accessible libraries', () => {
    render(
      <MemoryRouter>
        <ReadingBento
          mode="personal-reading"
          books={sampleBooks}
          unreadLibraryBooks={[]}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByText(/From Your Libraries/)).not.toBeInTheDocument();
  });

  it('renders ReadingOnboardingStudio instead of empty cards when zero books are tracked in personal-reading mode', () => {
    const onTrackBook = vi.fn();
    const onCreateLibrary = vi.fn();

    render(
      <MemoryRouter>
        <ReadingBento
          mode="personal-reading"
          books={[]}
          unreadLibraryBooks={[]}
          librariesCount={0}
          onTrackBook={onTrackBook}
          onCreateLibrary={onCreateLibrary}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('reading-onboarding-studio')).toBeInTheDocument();
    expect(
      screen.getByText('Welcome to Your Reading Room'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('onboarding-path-create-library'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Books Read by Genre')).not.toBeInTheDocument();
    expect(screen.queryByText('Explore Your Reading')).not.toBeInTheDocument();
  });

  it('adapts ReadingOnboardingStudio to highlight swiping unread library shelves when unread books exist', () => {
    render(
      <MemoryRouter>
        <ReadingBento
          mode="personal-reading"
          books={[]}
          librariesCount={1}
          primaryLibraryId="lib-shared"
          unreadLibraryBooks={[
            {
              id: 'b-unread-1',
              libraryId: 'lib-shared',
              libraryName: 'Shared Family Library',
              readingStatus: 'unset',
              title: 'The Left Hand of Darkness',
              author: 'Ursula K. Le Guin',
              addedAt: '2026-01-05',
            },
          ]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('reading-onboarding-studio')).toBeInTheDocument();
    expect(
      screen.getByTestId('onboarding-path-swipe-libraries'),
    ).toBeInTheDocument();
    expect(screen.getByText('1 Unread on Shelves')).toBeInTheDocument();
    expect(
      screen.getAllByText(/The Left Hand of Darkness/i).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByRole('button', {name: /Swipe Through Shelves/i}),
    ).toBeInTheDocument();
  });

  it('progressively unlocks cards for early readers with 1 reading book: shows ReadingOnboardingBanner, hides empty Genre/TBR row, and shows 3-book readiness on Constellations', () => {
    localStorage.removeItem('bookish_reading_onboarding_dismissed');
    const singleReadingBook: TrackedBookItem[] = [sampleBooks[0]];

    render(
      <MemoryRouter>
        <ReadingBento
          mode="personal-reading"
          books={singleReadingBook}
          unreadLibraryBooks={[]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('reading-onboarding-banner')).toBeInTheDocument();
    expect(screen.getByText('1 of 3 Milestones Complete')).toBeInTheDocument();
    // Genre Breakdown and Want to Read row should be hidden when both finished and want_to_read are 0
    expect(screen.queryByText('Books Read by Genre')).not.toBeInTheDocument();
    // Explore Perspectives shows readiness indicator on Thematic Constellations
    expect(screen.getByText(/Needs 3\+ books \(1\/3\)/i)).toBeInTheDocument();
  });
});
