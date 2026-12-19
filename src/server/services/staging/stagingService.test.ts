import {beforeEach, describe, expect, it, vi} from 'vitest';
import {buildValidStoredBookFixture} from '../../../schemas/schemaCompliance';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';
import {catalogOrchestrator} from '../catalog';
import * as adminModule from '../firebaseAdmin';
import {deleteLibrary} from '../library/libraryCrudService';
import {LibraryMetadataCache} from '../library/libraryMetadataCache';
import {metadataRegistry} from '../metadata';
import {StagingService} from './index';

describe('StagingService', () => {
  let fake: FakeFirestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    LibraryMetadataCache.clear();
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);

    fake.seedDoc('libraries/lib-1', {
      name: 'Archival Studio',
      ownerId: 'user-1',
      ownerName: 'Ada Lovelace',
      access: {'ada@example.com': 'owner'},
      collaboratorEmails: ['ada@example.com'],
      bookCount: 1,
      pendingStagedCount: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    fake.seedDoc(
      'libraries/lib-1/books/live-1',
      buildValidStoredBookFixture({
        id: 'live-1',
        title: 'Notes on the Analytical Engine',
        author: 'Ada Lovelace',
        isbn: '9780140449136',
        cleanIsbn: '9780140449136',
      }),
    );

    vi.spyOn(catalogOrchestrator, 'searchByIsbn').mockResolvedValue(null);
    vi.spyOn(catalogOrchestrator, 'searchByQuery').mockResolvedValue({
      books: [],
      skippedProviders: [],
      respondedProviders: [],
    });
    vi.spyOn(metadataRegistry, 'enrichBooksOnCreateFastTier').mockResolvedValue(
      {
        workingBooks: [],
        updatesByBookId: new Map(),
        standaloneSeriesBookIds: new Set(),
        lowConfidenceGenreBookIds: new Set(),
      },
    );
    vi.spyOn(metadataRegistry, 'enrichBooksOnCreateSlowTier').mockResolvedValue(
      new Map(),
    );
  });

  it('auto-enriches ISBN-only drafts from catalogs, flags duplicates against live shelf and pending peers, and enforces sourceExternalId idempotency', async () => {
    vi.spyOn(catalogOrchestrator, 'searchByIsbn').mockImplementation(
      async rawIsbn => {
        if (rawIsbn.includes('9781635575637')) {
          return {
            title: 'Piranesi',
            author: 'Susanna Clarke',
            isbn: '9781635575637',
            coverUrl: 'https://example.com/piranesi.jpg',
            publishedDate: '2020',
            pageCount: 272,
            primaryGenre: 'Fantasy',
            subgenres: ['Mythic Fiction'],
            synopsis: 'Piranesi lives in the House with infinite halls.',
            sources: ['Google Books'],
          };
        }
        return null;
      },
    );

    const stagedRes = await StagingService.stageBooks(
      'user-1',
      'Ada Lovelace',
      {
        libraryId: 'lib-1',
        source: 'ui',
        sourceLabel: 'Bookshop order',
        autoEnrich: true,
        books: [
          {
            isbn: '978-1-63557-563-7',
            sourceExternalId: 'email-item-1',
          },
          {
            title: 'Notes on the Analytical Engine',
            author: 'Ada Lovelace',
            isbn: '9780140449136',
          },
          {
            title: 'Piranesi: Special Edition',
            author: 'Susanna Clarke',
          },
        ],
      },
    );

    expect(stagedRes.staged).toHaveLength(3);
    expect(stagedRes.deduplicatedCount).toBe(0);
    expect(stagedRes.pendingStagedCount).toBe(3);

    const piranesi = stagedRes.staged[0];
    expect(piranesi.title).toBe('Piranesi');
    expect(piranesi.author).toBe('Susanna Clarke');
    expect(piranesi.coverUrl).toBe('https://example.com/piranesi.jpg');
    expect(piranesi.enrichmentStatus).toBe('enriched');
    expect(piranesi.duplicateMatch).toBeUndefined();

    const liveDup = stagedRes.staged[1];
    expect(liveDup.duplicateMatch).toMatchObject({
      matchedEntityType: 'live_book',
      matchedBookId: 'live-1',
      matchReason: 'isbn',
    });

    const stagedPeerDup = stagedRes.staged[2];
    expect(stagedPeerDup.duplicateMatch).toMatchObject({
      matchedEntityType: 'staged_book',
      matchedBookId: piranesi.id,
      matchReason: 'title_author',
    });

    // Re-submitting the same sourceExternalId returns the existing draft without double-staging
    const retryRes = await StagingService.stageBooks('user-1', 'Ada Lovelace', {
      libraryId: 'lib-1',
      source: 'api',
      autoEnrich: false,
      books: [
        {
          isbn: '9781635575637',
          sourceExternalId: 'email-item-1',
        },
      ],
    });
    expect(retryRes.deduplicatedCount).toBe(1);
    expect(retryRes.staged).toHaveLength(1);
    expect(retryRes.staged[0].id).toBe(piranesi.id);
    expect(retryRes.pendingStagedCount).toBe(3);
  });

  it('edits, approves (promoting to books + bookDetails + readingStates), rejects, restores, and clears resolved staged books', async () => {
    const stageRes = await StagingService.stageBooks('user-1', 'Ada Lovelace', {
      libraryId: 'lib-1',
      autoEnrich: false,
      books: [
        {
          title: 'The Left Hand of Darkness',
          author: 'Ursula K. Le Guin',
          isbn: '9780441478125',
          synopsis: 'Winter envoy story on Gethen.',
          targetReadingStatus: 'want_to_read',
        },
        {
          title: 'Unwanted Receipt Item',
          author: 'Unknown Seller',
        },
      ],
    });

    const [toApprove, toReject] = stageRes.staged;

    const updated = await StagingService.updateStagedBook('user-1', {
      libraryId: 'lib-1',
      stagedBookId: toApprove.id,
      updates: {
        pageCount: 304,
        primaryGenre: 'Science Fiction',
        sourceLabel: 'Curated edition',
      },
    });
    expect(updated.stagedBook.pageCount).toBe(304);
    expect(updated.stagedBook.primaryGenre).toBe('Science Fiction');
    expect(updated.stagedBook.sourceLabel).toBe('Curated edition');

    const approveRes = await StagingService.approveStagedBooks('user-1', {
      libraryId: 'lib-1',
      stagedBookIds: [toApprove.id],
    });
    expect(approveRes.approvedIds).toEqual([toApprove.id]);
    expect(approveRes.pendingStagedCount).toBe(1);
    expect(approveRes.promotedBooks).toHaveLength(1);
    expect(approveRes.promotedBooks[0].title).toBe('The Left Hand of Darkness');
    expect(approveRes.promotedBooks[0].synopsis).toBe(
      'Winter envoy story on Gethen.',
    );
    expect(approveRes.promotedBooks[0].readingStatus).toBe('want_to_read');

    const rejectRes = await StagingService.rejectStagedBooks('user-1', {
      libraryId: 'lib-1',
      stagedBookIds: [toReject.id],
    });
    expect(rejectRes.rejectedIds).toEqual([toReject.id]);
    expect(rejectRes.pendingStagedCount).toBe(0);

    const listedAll = await StagingService.listStagedBooks('user-1', {
      libraryId: 'lib-1',
      status: 'all',
    });
    expect(listedAll.counts).toEqual({
      pending: 0,
      duplicates: 0,
      approved: 1,
      rejected: 1,
    });

    // Restore rejected item back to pending
    const restoreRes = await StagingService.restoreStagedBooks('user-1', {
      libraryId: 'lib-1',
      stagedBookIds: [toReject.id],
    });
    expect(restoreRes.restoredIds).toEqual([toReject.id]);
    expect(restoreRes.pendingStagedCount).toBe(1);

    // Reject again, then clear resolved history
    await StagingService.rejectStagedBooks('user-1', {
      libraryId: 'lib-1',
      stagedBookIds: [toReject.id],
    });
    const cleared = await StagingService.clearResolvedStagedBooks('user-1', {
      libraryId: 'lib-1',
    });
    expect(cleared.deletedCount).toBe(2);

    const afterClear = await StagingService.listStagedBooks('user-1', {
      libraryId: 'lib-1',
      status: 'all',
    });
    expect(afterClear.items).toHaveLength(0);
  });

  it('cleans up stagedBooks subcollection when deleteLibrary is called', async () => {
    await StagingService.stageBooks('user-1', 'Ada Lovelace', {
      libraryId: 'lib-1',
      autoEnrich: false,
      books: [{title: 'Ephemeral Draft', author: 'Test Author'}],
    });

    await deleteLibrary('user-1', 'ada@example.com', 'lib-1', {
      skipAccessCheck: true,
    });

    const db = adminModule.getAdminDb();
    const remainingStaged = await db
      .collection('libraries')
      .doc('lib-1')
      .collection('stagedBooks')
      .get();
    expect(remainingStaged.empty).toBe(true);
  });
});
