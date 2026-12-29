import {describe, expect, it} from 'vitest';
import {
  batchApproveStagedBooksInputSchema,
  batchCreateStagedBooksInputSchema,
  batchUpdateStagedBooksInputSchema,
  listStagedBooksInputSchema,
  purgeStagedBooksInputSchema,
  stageBookInputItemSchema,
  storedStagedBookDocSchema,
} from './staging';

describe('staging Zod schemas', () => {
  it('validates a complete StoredStagedBookDoc and rejects shadow fields', () => {
    const valid = {
      id: 'staged-1',
      title: 'Invisible Cities',
      author: 'Italo Calvino',
      isbn: '9780156453806',
      cleanIsbn: '9780156453806',
      dedupeKey: 'invisible cities::italo calvino',
      coverUrl: 'https://example.com/calvino.jpg',
      publishedDate: '1972',
      pageCount: 165,
      primaryGenre: 'Literary Fiction',
      subgenres: ['Fables'],
      format: 'physical' as const,
      synopsis: 'Marco Polo describes imagined cities to Kublai Khan.',
      status: 'pending' as const,
      source: 'ui' as const,
      sourceLabel: 'Bookshop receipt',
      sourceExternalId: 'order-2026-991',
      enrichmentStatus: 'enriched' as const,
      duplicateMatch: {
        matchedEntityType: 'live_book' as const,
        matchedBookId: 'book-42',
        matchedTitle: 'Invisible Cities',
        matchedAuthor: 'Italo Calvino',
        matchReason: 'isbn' as const,
      },
      stagedByUid: 'user-1',
      stagedByName: 'Ada Lovelace',
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
    };

    expect(storedStagedBookDocSchema.parse(valid)).toEqual(valid);

    expect(() =>
      storedStagedBookDocSchema.parse({
        ...valid,
        unexpectedShadowField: true,
      }),
    ).toThrow();
  });

  it('allows stageBookInputItemSchema with title-only, ISBN-only, or both, and rejects empty drafts', () => {
    expect(
      stageBookInputItemSchema.safeParse({
        title: 'Piranesi',
        author: 'Susanna Clarke',
      }).success,
    ).toBe(true);

    expect(
      stageBookInputItemSchema.safeParse({
        isbn: '9781635575637',
      }).success,
    ).toBe(true);

    expect(
      stageBookInputItemSchema.safeParse({
        title: '   ',
        isbn: '',
      }).success,
    ).toBe(false);

    expect(
      stageBookInputItemSchema.safeParse({
        title: 'Piranesi',
        sourceExternalId: 'invalid/slash',
      }).success,
    ).toBe(false);

    expect(
      stageBookInputItemSchema.safeParse({
        title: 'Piranesi',
        coverUrl: 'javascript:alert(1)',
      }).success,
    ).toBe(false);
  });

  it('enforces batch size limits and defaults across AIP staging RPC inputs', () => {
    const parsedStage = batchCreateStagedBooksInputSchema.parse({
      libraryId: 'lib-1',
      books: [
        {title: 'The Left Hand of Darkness', author: 'Ursula K. Le Guin'},
      ],
    });
    expect(parsedStage.source).toBe('ui');
    expect(parsedStage.autoEnrich).toBe(true);

    expect(
      batchCreateStagedBooksInputSchema.safeParse({
        libraryId: 'lib-1',
        books: [],
      }).success,
    ).toBe(false);

    const parsedList = listStagedBooksInputSchema.parse({libraryId: 'lib-1'});
    expect(parsedList.status).toBe('all');
    expect(parsedList.pageSize).toBe(250);

    expect(
      batchUpdateStagedBooksInputSchema.safeParse({
        libraryId: 'lib-1',
        items: [
          {
            stagedBookId: 'staged-1',
            updates: {title: 'Updated Title', pageCount: 312},
            updateMask: ['title', 'pageCount'],
          },
          {
            stagedBookId: 'staged-2',
            status: 'rejected',
          },
        ],
      }).success,
    ).toBe(true);

    expect(
      batchUpdateStagedBooksInputSchema.safeParse({
        libraryId: 'lib-1',
        items: [{stagedBookId: 'staged-empty'}],
      }).success,
    ).toBe(false);

    expect(
      batchApproveStagedBooksInputSchema.safeParse({
        libraryId: 'lib-1',
        stagedBookIds: ['staged-1', 'staged-2'],
      }).success,
    ).toBe(true);

    expect(
      purgeStagedBooksInputSchema.safeParse({
        libraryId: 'lib-1',
      }).success,
    ).toBe(true);
  });
});
