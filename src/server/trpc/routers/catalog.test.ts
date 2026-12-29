import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth';
import {catalogOrchestrator} from '../../services/catalog';
import {
  extractBooksFromCsv,
  extractBooksFromImage,
} from '../../services/gemini';
import {searchUnifiedCatalog} from '../../services/reading-tracker';
import {catalogRouter} from './catalog';

vi.mock('../../services/catalog', () => ({
  catalogOrchestrator: {
    searchByIsbn: vi.fn(),
    searchByQuery: vi.fn(),
    fetchCoverCandidates: vi.fn(),
  },
}));

vi.mock('../../services/reading-tracker', () => ({
  searchUnifiedCatalog: vi.fn(),
}));

vi.mock('../../services/gemini', () => ({
  extractBooksFromImage: vi.fn(),
  extractBooksFromCsv: vi.fn(),
}));

describe('catalogRouter (unified AIP query search + import parsers)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const makeCaller = (hasAiPlan: boolean) =>
    catalogRouter.createCaller({
      user: {uid: 'user-1', email: 'reader@example.com'},
      isAdmin: false,
      isAppAllowed: true,
      hasAiPlan,
    } as SecurityContext);

  it('unifies ISBN, title/author, general query, and cross-library search under catalog.search query', async () => {
    const caller = makeCaller(true);

    vi.mocked(catalogOrchestrator.searchByIsbn).mockResolvedValueOnce({
      title: 'Dune',
      author: 'Frank Herbert',
      isbn: '9780441172719',
      coverUrl: '',
      publishedDate: '1965',
      sources: ['open-library'],
    });
    expect((await caller.search({isbn: '9780441172719'})).books[0]?.title).toBe(
      'Dune',
    );

    vi.mocked(catalogOrchestrator.searchByQuery).mockResolvedValue({
      books: [
        {
          title: 'Dune',
          author: 'Frank Herbert',
          isbn: '9780441172719',
          coverUrl: '',
          publishedDate: '1965',
          sources: ['google-books'],
        },
      ],
      skippedProviders: [],
      respondedProviders: ['google-books'],
    });
    expect(
      (await caller.search({title: 'Dune', author: 'Frank Herbert'})).books,
    ).toHaveLength(1);
    expect(
      (await caller.search({query: 'Dune', pageSize: 5})).books,
    ).toHaveLength(1);

    vi.mocked(searchUnifiedCatalog).mockResolvedValueOnce({
      libraryMatches: [
        {
          libraryId: 'lib-1',
          libraryName: 'Home',
          book: {id: 'b-1', title: 'Dune', author: 'Frank Herbert'},
        },
      ],
      externalMatches: [],
    } as never);
    const unified = await caller.search({
      query: 'Dune',
      includeLibraries: true,
    });
    expect(unified.libraryMatches).toHaveLength(1);

    vi.mocked(catalogOrchestrator.fetchCoverCandidates).mockResolvedValueOnce({
      candidates: [
        {
          url: 'https://covers.openlibrary.org/b/id/1-L.jpg',
          source: 'Open Library',
        },
      ],
      skippedProviders: [],
      respondedProviders: ['Open Library'],
    });
    expect(
      (await caller.listCoverCandidates({title: 'Dune'})).candidates,
    ).toHaveLength(1);
  });

  it('gates parseShelfImage by AI Plan and passes allowAiFallback to parseCsv', async () => {
    const basicCaller = makeCaller(false);
    await expect(
      basicCaller.parseShelfImage({
        base64Image: 'AAAA',
        mimeType: 'image/jpeg',
      }),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});

    vi.mocked(extractBooksFromCsv).mockResolvedValueOnce([
      {title: 'Dune', author: 'Frank Herbert'},
    ]);
    expect(
      (
        await basicCaller.parseCsv({
          csvText: 'Title,Author\nDune,Frank Herbert',
        })
      ).books,
    ).toHaveLength(1);
    expect(extractBooksFromCsv).toHaveBeenCalledWith(
      'Title,Author\nDune,Frank Herbert',
      {allowAiFallback: false},
    );

    const aiCaller = makeCaller(true);
    vi.mocked(extractBooksFromImage).mockResolvedValueOnce([
      {title: 'Piranesi', author: 'Susanna Clarke'},
    ]);
    expect(
      (
        await aiCaller.parseShelfImage({
          base64Image: 'AAAA',
          mimeType: 'image/jpeg',
        })
      ).books,
    ).toHaveLength(1);
  });
});
