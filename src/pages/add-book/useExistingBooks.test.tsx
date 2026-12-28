import {renderHook} from '@testing-library/react';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import {useExistingBooks} from './useExistingBooks';

const mockBookListUseQuery = vi.fn<(...args: unknown[]) => unknown>();
const mockGetShelfUseQuery = vi.fn<(...args: unknown[]) => unknown>();
const mockBookListGetData = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      book: {
        list: {
          getData: (...args: unknown[]) => mockBookListGetData(...args),
        },
      },
    }),
    book: {
      list: {
        useQuery: (...args: unknown[]) => mockBookListUseQuery(...args),
      },
    },
    readingTracker: {
      getShelf: {
        useQuery: (...args: unknown[]) => mockGetShelfUseQuery(...args),
      },
    },
  },
}));

describe('useExistingBooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useEntityCacheStore.getState().clearAllEntities();
    mockBookListGetData.mockReturnValue(undefined);
    mockBookListUseQuery.mockReturnValue({data: undefined, isLoading: false});
    mockGetShelfUseQuery.mockReturnValue({data: undefined, isLoading: false});
  });

  it('reads warm useEntityCacheStore books in 0ms in library mode and disables cold book.list query', () => {
    useEntityCacheStore.getState().upsertLibrary({
      id: 'lib-1',
      name: 'Study Shelf',
      ownerId: 'u1',
      ownerName: 'Reader',
      createdAt: '2026-01-01T00:00:00.000Z',
      bookCount: 1,
    });
    useEntityCacheStore.getState().hydrateLibraryBooks('lib-1', [
      {
        id: 'b-1',
        libraryId: 'lib-1',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        isbn: '9781635575637',
        coverUrl: '',
        publishedDate: '2020',
        addedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);

    const {result} = renderHook(() => useExistingBooks('lib-1', 'library'));

    expect(result.current.existingBooks).toHaveLength(1);
    expect(result.current.existingBooks[0]).toMatchObject({
      id: 'b-1',
      libraryId: 'lib-1',
      libraryName: 'Study Shelf',
      title: 'Piranesi',
      author: 'Susanna Clarke',
    });
    expect(mockBookListUseQuery).toHaveBeenCalledWith(
      {libraryId: 'lib-1'},
      expect.objectContaining({enabled: false}),
    );
  });

  it('falls back to book.list network query when entity cache and React Query cache are cold', () => {
    mockBookListUseQuery.mockReturnValue({
      data: {
        books: [
          {
            id: 'b-2',
            title: 'Invisible Cities',
            author: 'Italo Calvino',
            isbn: '9780156453806',
          },
        ],
      },
      isLoading: false,
    });

    const {result} = renderHook(() => useExistingBooks('lib-cold', 'library'));

    expect(mockBookListUseQuery).toHaveBeenCalledWith(
      {libraryId: 'lib-cold'},
      expect.objectContaining({enabled: true}),
    );
    expect(result.current.existingBooks).toHaveLength(1);
    expect(result.current.existingBooks[0]?.title).toBe('Invisible Cities');
  });

  it('aggregates hydrated books across libraries in reading mode in 0ms', () => {
    useEntityCacheStore.getState().upsertLibrary({
      id: 'lib-home',
      name: 'Home Library',
      ownerId: 'u1',
      ownerName: 'Reader',
      createdAt: '2026-01-01T00:00:00.000Z',
      bookCount: 1,
    });
    useEntityCacheStore.getState().hydrateLibraryBooks('lib-home', [
      {
        id: 'b-10',
        libraryId: 'lib-home',
        title: 'Dune',
        author: 'Frank Herbert',
        isbn: '9780441172719',
        coverUrl: '',
        publishedDate: '1965',
        readingStatus: 'reading',
        addedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);

    const {result} = renderHook(() => useExistingBooks(undefined, 'reading'));

    expect(result.current.existingBooks).toHaveLength(1);
    expect(result.current.existingBooks[0]).toMatchObject({
      id: 'b-10',
      libraryId: 'lib-home',
      libraryName: 'Home Library',
      title: 'Dune',
      readingStatus: 'reading',
    });
    expect(mockGetShelfUseQuery).toHaveBeenCalledWith(
      {shelf: 'all'},
      expect.objectContaining({enabled: false}),
    );
  });
});
