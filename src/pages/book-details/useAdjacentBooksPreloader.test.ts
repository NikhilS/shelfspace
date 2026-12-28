import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import {renderHook, waitFor} from '@testing-library/react';
import {
  preloadDetailCoverBitmap,
  resetAdjacentPreloaderForTests,
  useAdjacentBooksPreloader,
} from './useAdjacentBooksPreloader';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import type {Book} from '../../types';

interface MockImageRecord {
  src: string;
  srcset: string;
  sizes: string;
  referrerPolicy: string;
  decodeCalled: boolean;
}

const createdImages: MockImageRecord[] = [];
const OriginalImage = globalThis.Image;

const detailCache = new Map<string, Book>();
const mockSetDetailData = vi.fn<
  (input: {libraryId: string; bookId: string}, updater: unknown) => void
>((input, updater) => {
  const key = `${input.libraryId}:${input.bookId}`;
  const next =
    typeof updater === 'function'
      ? (updater as (old: Book | undefined) => Book | undefined)(
          detailCache.get(key),
        )
      : (updater as Book | undefined);
  if (next) {
    detailCache.set(key, next);
  }
});
const mockGetDetailData = vi.fn<
  (input: {libraryId: string; bookId: string}) => Book | undefined
>(input => detailCache.get(`${input.libraryId}:${input.bookId}`));
const mockPrefetchBook = vi.fn<
  (input: {libraryId: string; bookId: string}) => Promise<void>
>(async input => {
  detailCache.set(`${input.libraryId}:${input.bookId}`, {
    id: input.bookId,
    title: `Fetched ${input.bookId}`,
    author: 'Cold Author',
    coverUrl: `https://covers.openlibrary.org/b/id/${input.bookId}-L.jpg`,
    synopsis: 'Cold prefetched synopsis',
    addedAt: '2026-01-01T00:00:00.000Z',
  });
});

const mockGetBookDetailsChunkMutate = vi.fn<
  (input: {
    libraryId: string;
    bookIds: string[];
    fields?: string[];
  }) => Promise<{
    details: Record<string, {synopsis?: string; authorBio?: string}>;
  }>
>();

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      book: {
        get: {
          getData: (input: {libraryId: string; bookId: string}) =>
            mockGetDetailData(input),
          setData: (
            input: {libraryId: string; bookId: string},
            updater: unknown,
          ) => mockSetDetailData(input, updater),
          prefetch: (input: {libraryId: string; bookId: string}) =>
            mockPrefetchBook(input),
        },
      },
    }),
  },
  trpcVanilla: {
    book: {
      getBookDetailsChunk: {
        mutate: (input: {
          libraryId: string;
          bookIds: string[];
          fields?: string[];
        }) => mockGetBookDetailsChunkMutate(input),
      },
      get: {
        query: vi.fn(),
      },
    },
  },
}));

const warmCatalog: Book[] = Array.from({length: 8}).map((_, idx) => ({
  id: `b-${idx}`,
  libraryId: 'lib-1',
  title: `Book ${idx}`,
  author: 'Ursula K. Le Guin',
  coverUrl: `https://books.google.com/books/content?id=vol_${idx}&printsec=frontcover&img=1`,
  addedAt: '2026-01-01T00:00:00.000Z',
}));

describe('useAdjacentBooksPreloader', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createdImages.length = 0;
    detailCache.clear();
    resetAdjacentPreloaderForTests();
    useEntityCacheStore.getState().clearAllEntities();

    class FakeImage {
      src = '';
      srcset = '';
      sizes = '';
      referrerPolicy = '';
      record: MockImageRecord;

      constructor() {
        this.record = {
          src: '',
          srcset: '',
          sizes: '',
          referrerPolicy: '',
          decodeCalled: false,
        };
        createdImages.push(this.record);
        return new Proxy(this, {
          set: (target, prop, value) => {
            Reflect.set(target, prop, value);
            if (
              prop === 'src' ||
              prop === 'srcset' ||
              prop === 'sizes' ||
              prop === 'referrerPolicy'
            ) {
              this.record[prop] = String(value);
            }
            return true;
          },
        });
      }

      decode(): Promise<void> {
        this.record.decodeCalled = true;
        return Promise.resolve();
      }
    }

    globalThis.Image = FakeImage as unknown as typeof Image;
  });

  afterEach(() => {
    globalThis.Image = OriginalImage;
  });

  it('pre-decodes responsive /api/media/cover URLs and srcSet rather than raw external cover URLs', () => {
    preloadDetailCoverBitmap(
      'https://books.google.com/books/content?id=abc&printsec=frontcover',
    );

    expect(createdImages).toHaveLength(1);
    expect(createdImages[0].src).toContain('/api/media/cover?url=');
    expect(createdImages[0].src).toContain('&w=640');
    expect(createdImages[0].srcset).toContain('320w');
    expect(createdImages[0].srcset).toContain('640w');
    expect(createdImages[0].decodeCalled).toBe(true);

    // Duplicate calls are deduplicated via bounded LRU cache
    preloadDetailCoverBitmap(
      'https://books.google.com/books/content?id=abc&printsec=frontcover',
    );
    expect(createdImages).toHaveLength(1);
  });

  it('batches directional sliding-window heavy details in a single getBookDetailsChunk RPC and seeds caches', async () => {
    mockGetBookDetailsChunkMutate.mockImplementation(async ({bookIds}) => ({
      details: Object.fromEntries(
        bookIds.map(id => [
          id,
          {
            synopsis: `Synopsis for ${id}`,
            authorBio: `Bio for ${id}`,
          },
        ]),
      ),
    }));

    detailCache.set('lib-1:b-2', {
      ...warmCatalog[2],
      synopsis: 'Active synopsis for b-2',
    });

    const bookIds = warmCatalog.map(b => b.id);
    const {rerender} = renderHook(
      ({
        activeIndex,
        previewIndex,
      }: {
        activeIndex: number;
        previewIndex: number | null;
      }) =>
        useAdjacentBooksPreloader({
          libraryId: 'lib-1',
          bookList: bookIds,
          activeIndex,
          previewIndex,
          cachedBooks: warmCatalog,
        }),
      {
        initialProps: {activeIndex: 2, previewIndex: null as number | null},
      },
    );

    await waitFor(() => {
      expect(mockGetBookDetailsChunkMutate).toHaveBeenCalledTimes(1);
    });

    // Forward bias from index 2: [+1, -1, +2, +3, +4, -2] => b-3, b-1, b-4, b-5, b-6, b-0
    expect(mockGetBookDetailsChunkMutate).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      bookIds: ['b-3', 'b-1', 'b-4', 'b-5', 'b-6', 'b-0'],
      fields: ['synopsis', 'authorBio', 'clusterCoordinates'],
    });
    expect(mockPrefetchBook).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(detailCache.get('lib-1:b-3')?.synopsis).toBe('Synopsis for b-3');
    });

    // Mid-flight swipe preview forward to index 3 triggers only newly uncovered b-7
    rerender({activeIndex: 2, previewIndex: 3});
    await waitFor(() => {
      expect(mockGetBookDetailsChunkMutate).toHaveBeenCalledTimes(2);
    });
    expect(mockGetBookDetailsChunkMutate).toHaveBeenLastCalledWith({
      libraryId: 'lib-1',
      bookIds: ['b-7'],
      fields: ['synopsis', 'authorBio', 'clusterCoordinates'],
    });
  });

  it('biases lookahead backward when user steps backward and falls back to book.get.prefetch when list cache is cold', async () => {
    const coldIds = ['c-0', 'c-1', 'c-2', 'c-3', 'c-4', 'c-5'];
    const {rerender} = renderHook(
      ({activeIndex}: {activeIndex: number}) =>
        useAdjacentBooksPreloader({
          libraryId: 'lib-cold',
          bookList: coldIds,
          activeIndex,
          cachedBooks: undefined,
        }),
      {initialProps: {activeIndex: 4}},
    );

    await waitFor(() => {
      expect(mockPrefetchBook).toHaveBeenCalled();
    });
    expect(mockGetBookDetailsChunkMutate).not.toHaveBeenCalled();

    vi.clearAllMocks();
    resetAdjacentPreloaderForTests();
    detailCache.clear();

    // Move backward from 4 -> 3: backward priority order [-1, +1, -2, -3, -4, +2] => c-2, c-4, c-1, c-0, c-5
    rerender({activeIndex: 3});
    await waitFor(() => {
      expect(mockPrefetchBook).toHaveBeenCalledTimes(5);
    });
    expect(mockPrefetchBook.mock.calls.map(c => c[0].bookId)).toEqual([
      'c-2',
      'c-4',
      'c-1',
      'c-0',
      'c-5',
    ]);
  });
});
