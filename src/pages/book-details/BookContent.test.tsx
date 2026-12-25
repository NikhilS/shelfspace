import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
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
  useAuth: () => ({user: {uid: 'u1', email: 'u1@example.com'}}),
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

vi.mock('./ReviewSection', () => ({
  ReviewSection: () => <div data-testid="review-section" />,
}));

vi.mock('./ReadingStatusSelect', () => ({
  ReadingStatusSelect: () => <div data-testid="reading-status-select" />,
}));

vi.mock('./BookHeader', () => ({
  BookHeader: ({book}: {book: Book}) => <h1>{book.title}</h1>,
}));

const missingDetailsBook: Book = {
  id: 'b-1',
  title: 'Piranesi',
  author: 'Susanna Clarke',
  addedAt: '2026-01-01T00:00:00.000Z',
  enrichmentStatus: {},
};

describe('BookContent (Zero Mount Writes + 1-Click Missing Details Banner)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEnrichmentTriggerMutate.mockResolvedValue({processedCount: 1});
    mockUseBook.mockImplementation(
      (_libId: string, _bookId: string, passedCanEdit: boolean) => ({
        book: missingDetailsBook,
        bookBase: missingDetailsBook,
        bookDetails: null,
        reviews: [],
        isLoading: false,
        canEdit: passedCanEdit,
        deleteBook: vi.fn(),
        updateReadingStatus: vi.fn(),
        addReview: vi.fn(),
        updateBook: vi.fn(),
        updateBookOptimistically: vi.fn(),
        setReviewsOptimistically: vi.fn(),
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
      expect(mockEnrichmentTriggerMutate).toHaveBeenCalledTimes(2);
    });
    expect(mockEnrichmentTriggerMutate).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      enrichmentType: 'synopsis',
      bookIds: ['b-1'],
    });
    expect(mockEnrichmentTriggerMutate).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      enrichmentType: 'authorBio',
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
});
