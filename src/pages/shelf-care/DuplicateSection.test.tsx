import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {DuplicateSection} from './DuplicateSection';
import type {Book} from '../../types';

vi.mock('./DuplicateMergeDialog', () => ({
  DuplicateMergeDialog: ({
    open,
    group,
    onClose,
    onConfirmMerge,
  }: {
    open: boolean;
    group: Book[] | null;
    onClose: () => void;
    onConfirmMerge: (payload: {
      survivorBookId: string;
      duplicateBookIds: string[];
      mergedUpdates: Partial<Book>;
    }) => Promise<void>;
  }) =>
    open && group ? (
      <div data-testid="mock-duplicate-merge-modal">
        <span>Merging {group.length} records</span>
        <button
          type="button"
          onClick={() =>
            void onConfirmMerge({
              survivorBookId: group[0].id,
              duplicateBookIds: group.slice(1).map(b => b.id),
              mergedUpdates: {title: group[0].title},
            })
          }
        >
          Confirm Mock Merge
        </button>
        <button type="button" onClick={onClose}>
          Close Modal
        </button>
      </div>
    ) : null,
}));

const SAMPLE_GROUP: Book[] = [
  {
    id: 'b1',
    libraryId: 'lib-1',
    title: 'Dune',
    author: 'Frank Herbert',
    isbn: '9780441172719',
    format: 'physical',
    addedAt: '2026-06-01T00:00:00.000Z',
    coverUrl: 'https://example.com/dune.jpg',
    bookDetailsMetadata: {hasSynopsis: true},
  },
  {
    id: 'b2',
    libraryId: 'lib-1',
    title: 'Dune (Deluxe Edition)',
    author: 'Frank Herbert',
    format: 'digital',
    addedAt: '2026-06-02T00:00:00.000Z',
  },
];

describe('DuplicateSection', () => {
  const handleAllowDuplicateGroup = vi.fn<(group: Book[]) => Promise<void>>();
  const handleDelete = vi.fn<(id: string) => Promise<void>>();
  const handleMergeDuplicates = vi.fn<() => Promise<void>>();

  beforeEach(() => {
    vi.clearAllMocks();
    handleAllowDuplicateGroup.mockResolvedValue(undefined);
    handleDelete.mockResolvedValue(undefined);
    handleMergeDuplicates.mockResolvedValue(undefined);
  });

  it('renders scanning state while background duplicate check is in progress with no groups yet', () => {
    render(
      <DuplicateSection
        duplicates={[]}
        processingIds={new Set()}
        isCheckingDuplicates={true}
        handleAllowDuplicateGroup={handleAllowDuplicateGroup}
        handleDelete={handleDelete}
      />,
    );

    expect(screen.getByTestId('duplicate-scanning-badge')).toBeInTheDocument();
    expect(screen.getByTestId('duplicate-scanning-state')).toBeInTheDocument();
  });

  it('renders clean empty state when no duplicate groups are found', () => {
    render(
      <DuplicateSection
        duplicates={[]}
        processingIds={new Set()}
        isCheckingDuplicates={false}
        handleAllowDuplicateGroup={handleAllowDuplicateGroup}
        handleDelete={handleDelete}
      />,
    );

    expect(
      screen.getByText('All Tidy—No Duplicates Found'),
    ).toBeInTheDocument();
    expect(screen.getByText('0 groups found')).toBeInTheDocument();
  });

  it('renders duplicate groups with confidence metadata and wires Delete, Mark as Unique, and Merge actions', () => {
    render(
      <DuplicateSection
        libraryId="lib-1"
        duplicates={[SAMPLE_GROUP]}
        duplicateGroupsWithMeta={[
          {
            groupKey: 'g1',
            books: SAMPLE_GROUP,
            confidence: 96,
            reason: 'Exact ISBN',
            preferredSurvivorId: 'b1',
          },
        ]}
        processingIds={new Set(['b2'])}
        handleAllowDuplicateGroup={handleAllowDuplicateGroup}
        handleDelete={handleDelete}
        handleMergeDuplicates={handleMergeDuplicates}
      />,
    );

    expect(screen.getByText('1 group found')).toBeInTheDocument();
    expect(
      screen.getByTestId('duplicate-confidence-badge-0'),
    ).toHaveTextContent('96% Match • Exact ISBN');

    const deleteButtons = screen.getAllByRole('button', {
      name: /Remove Copy/i,
    });
    expect(deleteButtons).toHaveLength(2);
    expect(deleteButtons[0]).not.toBeDisabled();
    expect(deleteButtons[1]).toBeDisabled();

    fireEvent.click(deleteButtons[0]);
    expect(handleDelete).toHaveBeenCalledWith('b1');

    fireEvent.click(screen.getByRole('button', {name: /Keep Both/i}));
    expect(handleAllowDuplicateGroup).toHaveBeenCalledWith(SAMPLE_GROUP);

    fireEvent.click(screen.getByTestId('open-merge-modal-btn-0'));
    expect(
      screen.getByTestId('mock-duplicate-merge-modal'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Confirm Mock Merge'}));
    expect(handleMergeDuplicates).toHaveBeenCalledWith({
      survivorBookId: 'b1',
      duplicateBookIds: ['b2'],
      mergedUpdates: {title: 'Dune'},
    });
  });

  it('renders stacked mobile duplicate cards with 2-up Combine Copies and Keep Both buttons on <768px viewports', () => {
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: query.includes('max-width: 767px'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }),
    });

    try {
      render(
        <DuplicateSection
          libraryId="lib-1"
          duplicates={[SAMPLE_GROUP]}
          duplicateGroupsWithMeta={[
            {
              groupKey: 'g1',
              books: SAMPLE_GROUP,
              confidence: 96,
              reason: 'Exact ISBN',
              preferredSurvivorId: 'b1',
            },
          ]}
          processingIds={new Set()}
          handleAllowDuplicateGroup={handleAllowDuplicateGroup}
          handleDelete={handleDelete}
          handleMergeDuplicates={handleMergeDuplicates}
        />,
      );

      expect(screen.getByTestId('duplicates-mobile-list')).toBeInTheDocument();
      expect(screen.queryByRole('table')).toBeNull();

      fireEvent.click(screen.getByTestId('open-merge-modal-btn-0'));
      expect(
        screen.getByTestId('mock-duplicate-merge-modal'),
      ).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: originalMatchMedia,
      });
    }
  });
});
