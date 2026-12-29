import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {LazyMotion, domAnimation} from 'motion/react';
import {MemoryRouter} from 'react-router-dom';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {
  AuthorDedupeCluster,
  BookDedupeCluster,
  DedupeCluster,
} from '../../../schemas/deduplication';
import {DeduplicationWorkspace} from './DeduplicationWorkspace';

const {mockGetBookDetailsChunk} = vi.hoisted(() => ({
  mockGetBookDetailsChunk: vi.fn(),
}));

vi.mock('../../../lib/trpc', () => ({
  trpcVanilla: {
    book: {
      getBookDetailsChunk: {
        mutate: mockGetBookDetailsChunk,
      },
    },
  },
}));

const SAMPLE_AUTHOR_CLUSTER: AuthorDedupeCluster = {
  id: 'author_wodehouse',
  kind: 'author',
  clusterSignature: 'auth_sig_wodehouse',
  canonicalKey: 'p g wodehouse',
  confidence: 99,
  tier: 1,
  reason: 'Initials & Punctuation',
  recommendedWinnerId: 'P. G. Wodehouse',
  recommendedCanonical: 'P. G. Wodehouse',
  isSynthesizedRecommendation: false,
  isAutoResolvable: true,
  totalBooks: 10,
  booksToUpdateCount: 4,
  willPropagateAuthorBio: true,
  bioRecipientCount: 4,
  rescueSummary: ['Shares Author Bio to 4 books'],
  candidates: [
    {
      id: 'P. G. Wodehouse',
      rawName: 'P. G. Wodehouse',
      bookCount: 6,
      bookIds: ['w1', 'w2'],
      hasAuthorBio: true,
      isSynthesized: false,
      isRecommended: true,
      sampleBooks: [{id: 'w1', title: 'The Code of the Woosters'}],
    },
    {
      id: 'PG Wodehouse',
      rawName: 'PG Wodehouse',
      bookCount: 4,
      bookIds: ['w3'],
      hasAuthorBio: false,
      isSynthesized: false,
      isRecommended: false,
      sampleBooks: [{id: 'w3', title: 'Right Ho, Jeeves'}],
    },
  ],
};

const SAMPLE_BOOK_CLUSTER: BookDedupeCluster = {
  id: 'book_piranesi',
  kind: 'book',
  clusterSignature: 'book_sig_piranesi',
  confidence: 100,
  tier: 1,
  reason: 'Exact ISBN',
  recommendedWinnerId: 'b-rich',
  isAutoResolvable: true,
  isCrossFormat: false,
  rescueSummary: ['Rescues Page Count', 'Rescues Summary'],
  candidates: [
    {
      id: 'b-rich',
      title: 'Piranesi',
      author: 'Susanna Clarke',
      isbn: '9781635575637',
      format: 'physical',
      hasCover: true,
      hasSynopsis: false,
      hasAuthorBio: true,
      hasGeo: true,
      hasTemporal: true,
      readingStatus: 'finished',
      isRecommended: true,
    },
    {
      id: 'b-dup',
      title: 'Piranesi (Hardcover)',
      author: 'Susanna Clarke',
      isbn: '9781635575637',
      pageCount: 272,
      format: 'physical',
      hasCover: false,
      hasSynopsis: true,
      hasAuthorBio: false,
      hasGeo: false,
      hasTemporal: false,
      isRecommended: false,
    },
  ],
};

function renderWorkspace(
  overrides: Partial<Parameters<typeof DeduplicationWorkspace>[0]> = {},
) {
  const defaultProps: Parameters<typeof DeduplicationWorkspace>[0] = {
    libraryId: 'lib-1',
    clusters: [SAMPLE_AUTHOR_CLUSTER, SAMPLE_BOOK_CLUSTER] as DedupeCluster[],
    isScanning: false,
    scanProgress: null,
    pendingAiCount: 0,
    batchResolveProgress: null,
    resolvingClusterIds: new Set<string>(),
    processingBookIds: new Set<string>(),
    onRescan: vi.fn(),
    onResolveAuthor: vi.fn(async () => undefined),
    onResolveBook: vi.fn(async () => undefined),
    onBatchResolveHighConfidence: vi.fn(async () => undefined),
    onDismissCluster: vi.fn(async () => undefined),
    onDeleteBookCopy: vi.fn(async () => undefined),
    ...overrides,
  };

  const view = render(
    <LazyMotion features={domAnimation} strict>
      <MemoryRouter>
        <DeduplicationWorkspace {...defaultProps} />
      </MemoryRouter>
    </LazyMotion>,
  );

  return {...view, props: defaultProps};
}

describe('DeduplicationWorkspace unified Author & Book Shelf Care UX', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetBookDetailsChunk.mockResolvedValue({
      details: {
        'b-rich': {authorBio: 'Susanna Clarke is an English author.'},
        'b-dup': {synopsis: 'Piranesi lives in the House of infinite halls.'},
      },
    });
  });

  it('hides the progress bar on warm cache hits and renders the native <progress> strip during cold scan / AI verification', () => {
    const {unmount} = renderWorkspace({
      isScanning: false,
      scanProgress: null,
      pendingAiCount: 0,
    });
    expect(screen.queryByTestId('dedupe-live-progress-strip')).toBeNull();
    unmount();

    renderWorkspace({
      isScanning: true,
      pendingAiCount: 3,
      scanProgress: {
        stage: 'verifying_ai',
        percent: 78,
        message: 'AI verifying borderline title & author matches (1 of 3)...',
      },
    });

    const strip = screen.getByTestId('dedupe-live-progress-strip');
    expect(strip).toBeInTheDocument();
    expect(strip).toHaveTextContent('2 certain matches ready below');
    expect(strip).toHaveTextContent('78%');
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '78');
  });

  it('filters clusters across All · Authors · Books lenses and executes 1-click Merge, inline custom Author edit, and Keep Separate', async () => {
    const onResolveAuthor = vi.fn(async () => undefined);
    const onResolveBook = vi.fn(async () => undefined);
    const onDismissCluster = vi.fn(async () => undefined);

    renderWorkspace({
      onResolveAuthor,
      onResolveBook,
      onDismissCluster,
    });

    // All lens shows both clusters (Author first, Book second)
    expect(
      screen.getByTestId('dedupe-cluster-card-author-0'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('dedupe-cluster-card-book-1'),
    ).toBeInTheDocument();

    // Switch to Authors lens
    fireEvent.click(screen.getByTestId('dedupe-lens-authors'));
    expect(
      screen.getByTestId('dedupe-cluster-card-author-0'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('dedupe-cluster-card-book-0')).toBeNull();

    // 1-click primary Author Merge uses pre-selected Recommended canonical spelling
    fireEvent.click(screen.getByTestId('primary-merge-btn-0'));
    await waitFor(() => {
      expect(onResolveAuthor).toHaveBeenCalledWith({
        clusterId: 'author_wodehouse',
        canonicalAuthor: 'P. G. Wodehouse',
        variantAuthors: ['P. G. Wodehouse', 'PG Wodehouse'],
        bookIds: ['w1', 'w2', 'w3'],
      });
    });

    // Customize... expands inline custom author spelling input
    fireEvent.click(screen.getByTestId('customize-cluster-btn-0'));
    const customInput = screen.getByTestId('custom-author-input-0');
    fireEvent.change(customInput, {
      target: {value: 'Pelham Grenville Wodehouse'},
    });
    fireEvent.click(screen.getByTestId('primary-merge-btn-0'));
    await waitFor(() => {
      expect(onResolveAuthor).toHaveBeenLastCalledWith({
        clusterId: 'author_wodehouse',
        canonicalAuthor: 'Pelham Grenville Wodehouse',
        variantAuthors: ['P. G. Wodehouse', 'PG Wodehouse'],
        bookIds: ['w1', 'w2', 'w3'],
      });
    });

    // Switch to Books lens and run 1-click primary Book Merge + Keep Separate
    fireEvent.click(screen.getByTestId('dedupe-lens-books'));
    expect(screen.queryByTestId('dedupe-cluster-card-author-0')).toBeNull();
    expect(
      screen.getByTestId('dedupe-cluster-card-book-0'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('primary-merge-btn-0'));
    await waitFor(() => {
      expect(onResolveBook).toHaveBeenCalledWith({
        clusterId: 'book_piranesi',
        survivorBookId: 'b-rich',
        duplicateBookIds: ['b-dup'],
      });
    });

    fireEvent.click(screen.getByTestId('keep-separate-btn-0'));
    await waitFor(() => {
      expect(onDismissCluster).toHaveBeenCalledWith(SAMPLE_BOOK_CLUSTER);
    });
  });

  it('supports batch high-confidence resolution and BookFieldCustomizeDialog with Page Count & Summary coalescing', async () => {
    const onResolveBook = vi.fn(async () => undefined);
    const onBatchResolveHighConfidence = vi.fn(async () => undefined);

    renderWorkspace({
      onResolveBook,
      onBatchResolveHighConfidence,
    });

    fireEvent.click(screen.getByTestId('batch-resolve-high-confidence-btn'));
    await waitFor(() => {
      expect(onBatchResolveHighConfidence).toHaveBeenCalledWith([
        SAMPLE_AUTHOR_CLUSTER,
        SAMPLE_BOOK_CLUSTER,
      ]);
    });

    // Open BookFieldCustomizeDialog on the Book cluster (index 1 in All lens)
    fireEvent.click(screen.getByTestId('customize-cluster-btn-1'));
    expect(
      await screen.findByText('Customize Merged Book Details'),
    ).toBeInTheDocument();

    // Wait for heavy details chunk (synopsis & authorBio) + automatic non-empty Page Count selection
    await waitFor(() => {
      expect(screen.getByText('272 pages')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('confirm-duplicate-merge-btn'));
    await waitFor(() => {
      expect(onResolveBook).toHaveBeenCalledTimes(1);
    });

    const callArg = (
      onResolveBook.mock.calls[0] as unknown as Array<{
        clusterId: string;
        survivorBookId: string;
        duplicateBookIds: string[];
        mergedFields?: {
          pageCount?: number;
          synopsis?: string;
          authorBio?: string;
        };
      }>
    )[0];
    expect(callArg?.clusterId).toBe('book_piranesi');
    expect(callArg?.survivorBookId).toBe('b-rich');
    expect(callArg?.duplicateBookIds).toEqual(['b-dup']);
    expect(callArg?.mergedFields?.pageCount).toBe(272);
    expect(callArg?.mergedFields?.synopsis).toBe(
      'Piranesi lives in the House of infinite halls.',
    );
    expect(callArg?.mergedFields?.authorBio).toBe(
      'Susanna Clarke is an English author.',
    );
  });
});
