import React from 'react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {act, render, screen, fireEvent, waitFor} from '@testing-library/react';
import {
  ConnectedExportBooksDialog,
  ExportBooksDialog,
  type ExportTargetOption,
} from './ExportBooksDialog';
import * as bookExportModule from '../../lib/bookExport';
import {useAppStore} from '../../stores/appStore';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import type {Book, Library} from '../../types';

const mockGetExportReviewsQuery = vi.fn();
const mockUseLibraries = vi.fn();
const mockUseReadingShelf = vi.fn();
const mockUseLibraryData = vi.fn();

vi.mock('../../stores/authStore', () => ({
  useAuth: () => ({
    user: {uid: 'u1', email: 'reader@example.com', displayName: 'Reader'},
  }),
}));

vi.mock('../../pages/dashboard/useLibraries', () => ({
  useLibraries: (...args: unknown[]): unknown => mockUseLibraries(...args),
}));

vi.mock('../../pages/dashboard/useReadingShelf', () => ({
  useReadingShelf: (...args: unknown[]): unknown =>
    mockUseReadingShelf(...args),
}));

vi.mock('../../hooks/useLibraryData', () => ({
  useLibraryData: (...args: unknown[]): unknown => mockUseLibraryData(...args),
}));

vi.mock('../../lib/trpc', () => ({
  trpcVanilla: {
    readingTracker: {
      getExportReviews: {
        query: (...args: unknown[]): unknown =>
          mockGetExportReviewsQuery(...args),
      },
    },
  },
}));

const sampleBooks: Book[] = [
  {
    id: 'b-1',
    libraryId: 'lib-1',
    libraryName: 'Living Room',
    isVirtual: false,
    ownershipStatus: 'owned',
    readingStatus: 'finished',
    userRating: 5,
    title: 'The Left Hand of Darkness',
    author: 'Ursula K. Le Guin',
    addedAt: '2026-01-10',
  },
  {
    id: 'ext_9780061054884',
    libraryId: 'virtual_u1',
    libraryName: 'Personal Reading Shelf',
    isVirtual: true,
    ownershipStatus: 'unowned',
    readingStatus: 'reading',
    title: 'The Dispossessed',
    author: 'Ursula K. Le Guin',
    isbn: '9780061054884',
    cleanIsbn: '9780061054884',
    addedAt: '2026-02-01',
  },
];

const sampleLibraries: Library[] = [
  {
    id: 'lib-1',
    name: 'Living Room',
    ownerId: 'u1',
    ownerName: 'Reader',
    createdAt: '2026-01-01T00:00:00.000Z',
    bookCount: 1,
  },
  {
    id: 'lib-2',
    name: 'Study Archive',
    ownerId: 'u1',
    ownerName: 'Reader',
    createdAt: '2026-01-02T00:00:00.000Z',
    bookCount: 12,
  },
];

describe('ExportBooksDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().setReadingRoomFilteredBooks(null);
    useEntityCacheStore.getState().clearAllEntities();
  });

  it('hides the written-reviews toggle in Library scope, shows Reading Room hint, and exports offline', () => {
    const onLineSpy = vi
      .spyOn(navigator, 'onLine', 'get')
      .mockReturnValue(false);
    const downloadSpy = vi
      .spyOn(bookExportModule, 'triggerSafeFileDownload')
      .mockImplementation(() => {});
    const onClose = vi.fn();

    try {
      render(
        <ExportBooksDialog
          isOpen={true}
          onClose={onClose}
          scope="library"
          libraryId="lib-1"
          libraryName="Living Room"
          books={[sampleBooks[0]]}
        />,
      );

      expect(
        screen.getByRole('heading', {name: /Export Living Room/i}),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('switch', {name: /Include my written reviews/i}),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(
          /Export from your Reading Room to include personal written reviews/i,
        ),
      ).toBeInTheDocument();
      expect(screen.getByText('19 columns')).toBeInTheDocument();

      // Switch to JSON and verify button + summary update
      fireEvent.click(
        screen.getByRole('radio', {name: /Archival Backup \(JSON\)/i}),
      );
      expect(screen.getByText('JSON schema v1')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', {name: /Download JSON/i}));

      expect(downloadSpy).toHaveBeenCalledTimes(1);
      expect(downloadSpy.mock.calls[0][2]).toBe('json');
      expect(downloadSpy.mock.calls[0][0]).not.toContain('reviewText');
      expect(mockGetExportReviewsQuery).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      onLineSpy.mockRestore();
      downloadSpy.mockRestore();
    }
  });

  it('fetches personal written reviews on demand in Reading Room scope when toggled on and supports slice switching', async () => {
    const downloadSpy = vi
      .spyOn(bookExportModule, 'triggerSafeFileDownload')
      .mockImplementation(() => {});
    const onClose = vi.fn();

    mockGetExportReviewsQuery.mockResolvedValueOnce({
      reviewsByKey: {
        'book:lib-1:b-1': {
          stateKey: 'book:lib-1:b-1',
          reviewText: 'Extraordinary anthropology and warmth.',
          reviewedAt: '2026-01-15T12:00:00.000Z',
          rating: 5,
        },
      },
    });

    try {
      render(
        <ExportBooksDialog
          isOpen={true}
          onClose={onClose}
          scope="reading_room"
          books={sampleBooks}
          filteredBooks={[sampleBooks[0]]}
        />,
      );

      expect(
        screen.getByRole('heading', {name: /Export Your Reading Room/i}),
      ).toBeInTheDocument();
      expect(screen.getByText('21 columns')).toBeInTheDocument();

      // Switch to Current Filter slice (1 book)
      fireEvent.click(screen.getByRole('button', {name: /Current Filter/i}));
      expect(screen.getByText('1 book')).toBeInTheDocument();

      // Enable written reviews toggle -> 23 columns
      const reviewSwitch = screen.getByRole('switch', {
        name: /Include my written reviews/i,
      });
      fireEvent.click(reviewSwitch);
      expect(screen.getByText('23 columns')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', {name: /Download CSV/i}));

      await waitFor(() => {
        expect(mockGetExportReviewsQuery).toHaveBeenCalledTimes(1);
        expect(downloadSpy).toHaveBeenCalledTimes(1);
      });

      const exportedCsv = downloadSpy.mock.calls[0][0];
      expect(exportedCsv).toContain(
        '"Extraordinary anthropology and warmth.","2026-01-15"',
      );
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      downloadSpy.mockRestore();
    }
  });

  it('disables written-reviews toggle when offline in Reading Room scope while keeping base export available', () => {
    const onLineSpy = vi
      .spyOn(navigator, 'onLine', 'get')
      .mockReturnValue(false);

    try {
      render(
        <ExportBooksDialog
          isOpen={true}
          onClose={vi.fn()}
          scope="reading_room"
          books={sampleBooks}
        />,
      );

      const reviewSwitch = screen.getByRole('switch', {
        name: /Include my written reviews/i,
      });
      expect(reviewSwitch).toBeDisabled();
      expect(
        screen.getByText(/Connect to the internet to include written reviews/i),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', {name: /Download CSV/i}),
      ).not.toBeDisabled();
    } finally {
      onLineSpy.mockRestore();
    }
  });

  it('preselects the active library in ConnectedExportBooksDialog and renders the What to export selector', () => {
    mockUseLibraries.mockReturnValue({libraries: sampleLibraries});
    mockUseReadingShelf.mockReturnValue({
      allItems: sampleBooks,
      counts: {
        all: 2,
        want_to_read: 0,
        reading: 1,
        finished: 1,
        abandoned: 0,
      },
      isLoading: false,
    });
    mockUseLibraryData.mockReturnValue({
      library: sampleLibraries[0],
      books: [sampleBooks[0]],
      isBooksLoading: false,
      isPaginating: false,
    });

    const {rerender} = render(
      <ConnectedExportBooksDialog
        isOpen={true}
        onClose={vi.fn()}
        initialLibraryId="lib-1"
      />,
    );

    expect(
      screen.getByRole('heading', {name: /Export Living Room/i}),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('combobox', {name: /What to export/i}),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('switch', {name: /Include my written reviews/i}),
    ).not.toBeInTheDocument();

    // Re-opening on Reading Room (no initialLibraryId) preselects Reading Room + active filter slice
    act(() => {
      useAppStore.getState().setReadingRoomFilteredBooks([sampleBooks[0]]);
    });
    rerender(
      <ConnectedExportBooksDialog
        isOpen={true}
        onClose={vi.fn()}
        initialLibraryId={undefined}
      />,
    );

    expect(
      screen.getByRole('heading', {name: /Export Your Reading Room/i}),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('switch', {name: /Include my written reviews/i}),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {name: /Current Filter/i}),
    ).toBeInTheDocument();
  });

  it('invokes onSelectTarget when switching shelves via targetOptions', () => {
    const targetOptions: ExportTargetOption[] = [
      {
        value: 'reading_room',
        label: 'Your Reading Room',
        countLabel: '2 tracked',
        kind: 'reading_room',
      },
      {
        value: 'library:lib-1',
        label: 'Living Room',
        countLabel: '1 book',
        kind: 'library',
      },
    ];
    const onSelectTarget = vi.fn();

    render(
      <ExportBooksDialog
        isOpen={true}
        onClose={vi.fn()}
        scope="reading_room"
        books={sampleBooks}
        selectedTarget="reading_room"
        targetOptions={targetOptions}
        onSelectTarget={onSelectTarget}
      />,
    );

    const trigger = screen.getByRole('combobox', {name: /What to export/i});
    expect(trigger).toHaveTextContent(/Your Reading Room/i);
  });
});
