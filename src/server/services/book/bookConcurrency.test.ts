import {TRPCError} from '@trpc/server';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {buildValidStoredBookFixture} from '../../../schemas/schemaCompliance';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';
import * as adminModule from '../firebaseAdmin';
import {LibraryMetadataCache} from '../library/libraryMetadataCache';
import {metadataRegistry} from '../metadata';
import {StagingService} from '../staging';
import {UserService} from '../userService';
import {batchUpsert} from './bookBatchUpsert';
import {mergeDuplicates} from './bookDuplicateMerge';
import {createBook, deleteBook} from './bookWriteService';

describe('Phase 0 Firestore Concurrency & Transactional Integrity', () => {
  let fake: FakeFirestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    LibraryMetadataCache.clear();
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);

    fake.seedDoc('libraries/lib-1', {
      name: 'Shared Archive',
      ownerId: 'uid-owner',
      ownerName: 'Ada Lovelace',
      access: {
        'ada@example.com': 'owner',
        'grace@example.com': 'editor',
      },
      collaboratorEmails: ['ada@example.com', 'grace@example.com'],
      bookCount: 2,
      pendingStagedCount: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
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

  it('createBook uses batch.create so duplicate bookIds fail with CONFLICT instead of double-incrementing bookCount', async () => {
    fake.seedDoc('libraries/lib-1', {
      name: 'Shared Archive',
      ownerId: 'uid-owner',
      bookCount: 0,
    });

    const first = await createBook('uid-owner', {
      libraryId: 'lib-1',
      bookId: 'dup-id-1',
      title: 'First Insert',
      author: 'Author A',
    });
    expect(first.success).toBe(true);
    expect(fake.inspectDoc('libraries/lib-1')?.bookCount).toBe(1);

    await expect(
      createBook('uid-owner', {
        libraryId: 'lib-1',
        bookId: 'dup-id-1',
        title: 'Duplicate Insert',
        author: 'Author A',
      }),
    ).rejects.toMatchObject({code: 'CONFLICT'});

    // bookCount stays strictly 1 and original book is untouched
    expect(fake.inspectDoc('libraries/lib-1')?.bookCount).toBe(1);
    expect(fake.inspectDoc('libraries/lib-1/books/dup-id-1')?.title).toBe(
      'First Insert',
    );
  });

  it('deleteBook decrements bookCount strictly once even under concurrent delete calls', async () => {
    fake.seedDoc('libraries/lib-1', {
      name: 'Shared Archive',
      ownerId: 'uid-owner',
      bookCount: 1,
    });
    fake.seedDoc(
      'libraries/lib-1/books/b-del',
      buildValidStoredBookFixture({
        id: 'b-del',
        title: 'Single Copy',
        author: 'Author',
      }),
    );

    const [resA, resB] = await Promise.all([
      deleteBook('uid-owner', {libraryId: 'lib-1', bookId: 'b-del'}),
      deleteBook('uid-collab', {libraryId: 'lib-1', bookId: 'b-del'}),
    ]);

    const deltas = [
      resA.libraryBookCountDelta,
      resB.libraryBookCountDelta,
    ].sort();
    expect(deltas).toEqual([-1, 0]);
    expect(fake.inspectDoc('libraries/lib-1')?.bookCount).toBe(0);
    expect(fake.inspectDoc('libraries/lib-1/books/b-del')).toBeUndefined();
  });

  it('batchUpsert counts books[action=upsert] accurately on new vs existing IDs and rejects partial set(merge) on missing docs', async () => {
    fake.seedDoc('libraries/lib-1', {
      name: 'Shared Archive',
      ownerId: 'uid-owner',
      bookCount: 1,
    });
    fake.seedDoc(
      'libraries/lib-1/books/existing-1',
      buildValidStoredBookFixture({
        id: 'existing-1',
        title: 'Existing',
        author: 'Author',
        addedAt: '2025-05-01T00:00:00.000Z',
        bookDetailsMetadata: {
          hasSynopsis: true,
          hasAuthorBio: false,
          hasEmbedding: false,
          hasClusterCoordinates: false,
        },
      }),
    );

    const upsertRes = await batchUpsert('uid-owner', {
      libraryId: 'lib-1',
      books: [
        {
          id: 'existing-1',
          action: 'upsert',
          title: 'Existing Updated',
          author: 'Author',
          authorBio: 'New bio preserves hasSynopsis',
        },
        {
          id: 'brand-new-upsert',
          action: 'upsert',
          title: 'Brand New Upsert',
          author: 'New Author',
        },
      ],
    });

    expect(upsertRes.added).toBe(1);
    expect(upsertRes.updated).toBe(1);
    expect(fake.inspectDoc('libraries/lib-1')?.bookCount).toBe(2);
    // Sibling `hasSynopsis: true` and original `addedAt` preserved on existing doc!
    expect(fake.inspectDoc('libraries/lib-1/books/existing-1')).toMatchObject({
      title: 'Existing Updated',
      addedAt: '2025-05-01T00:00:00.000Z',
      bookDetailsMetadata: {hasSynopsis: true, hasAuthorBio: true},
    });
    expect(
      fake.inspectDoc('libraries/lib-1/books/brand-new-upsert')?.title,
    ).toBe('Brand New Upsert');

    // Partial set(merge: true) on a missing ID WITHOUT a title must fail with NOT_FOUND
    // instead of creating a schema-corrupt partial document
    await expect(
      batchUpsert('uid-owner', {
        libraryId: 'lib-1',
        operations: [
          {
            type: 'set',
            bookId: 'ghost-missing-id',
            merge: true,
            data: {primaryGenre: 'Science Fiction'},
          },
        ],
      }),
    ).rejects.toThrow(TRPCError);
    expect(
      fake.inspectDoc('libraries/lib-1/books/ghost-missing-id'),
    ).toBeUndefined();
  });

  it('mergeDuplicates checks duplicate existence transactionally and reconciles ALL collaborators readingStates via collectionGroup', async () => {
    fake.seedDoc('libraries/lib-1', {
      name: 'Shared Archive',
      ownerId: 'uid-owner',
      bookCount: 2,
    });
    fake.seedDoc(
      'libraries/lib-1/books/b-surv',
      buildValidStoredBookFixture({
        id: 'b-surv',
        title: 'The Hobbit',
        author: 'J.R.R. Tolkien',
      }),
    );
    fake.seedDoc(
      'libraries/lib-1/books/b-dup',
      buildValidStoredBookFixture({
        id: 'b-dup',
        title: 'The Hobbit (Paperback)',
        author: 'J.R.R. Tolkien',
      }),
    );

    // Collaborator (NOT the caller) tracked the duplicate copy
    fake.seedDoc('users/uid-collaborator/readingStates/book:lib-1:b-dup', {
      id: 'book:lib-1:b-dup',
      userId: 'uid-collaborator',
      keyType: 'book',
      bookId: 'b-dup',
      libraryId: 'lib-1',
      status: 'reading',
      rating: 4,
    });

    // Pass both real duplicate and an already-deleted stale ID -> only existing duplicate counts!
    const res = await mergeDuplicates('uid-owner', {
      libraryId: 'lib-1',
      survivorBookId: 'b-surv',
      duplicateBookIds: ['b-dup', 'b-already-gone'],
      mergedFields: {title: 'The Hobbit (Illustrated)'},
    });

    expect(res.deletedCount).toBe(1);
    expect(fake.inspectDoc('libraries/lib-1')?.bookCount).toBe(1);

    // Collaborator's readingState was migrated from b-dup to b-surv!
    expect(
      fake.inspectDoc('users/uid-collaborator/readingStates/book:lib-1:b-dup'),
    ).toBeUndefined();
    expect(
      fake.inspectDoc('users/uid-collaborator/readingStates/book:lib-1:b-surv'),
    ).toMatchObject({
      userId: 'uid-collaborator',
      bookId: 'b-surv',
      libraryId: 'lib-1',
      status: 'reading',
      rating: 4,
    });
  });

  it('StagingService deduplicates concurrent stageBooks, prevents double-promotion on concurrent approveStagedBooks, and keeps listStagedBooks strictly read-only', async () => {
    const [stageA, stageB] = await Promise.all([
      StagingService.stageBooks('uid-owner', 'Ada', {
        libraryId: 'lib-1',
        source: 'api',
        autoEnrich: false,
        books: [
          {
            title: 'Concurrent Receipt Book',
            author: 'Ursula K. Le Guin',
            sourceExternalId: 'order-42-item-1',
          },
        ],
      }),
      StagingService.stageBooks('uid-owner', 'Ada', {
        libraryId: 'lib-1',
        source: 'api',
        autoEnrich: false,
        books: [
          {
            title: 'Concurrent Receipt Book',
            author: 'Ursula K. Le Guin',
            sourceExternalId: 'order-42-item-1',
          },
        ],
      }),
    ]);

    // Exactly 1 staged document created and pendingStagedCount === 1
    expect(stageA.deduplicatedCount + stageB.deduplicatedCount).toBe(1);
    expect(fake.inspectDoc('libraries/lib-1')?.pendingStagedCount).toBe(1);
    const stagedId = stageA.staged[0].id;

    // Deliberately make stored pendingStagedCount stale and verify listStagedBooks is 100% read-only
    await adminModule
      .getAdminDb()
      .collection('libraries')
      .doc('lib-1')
      .update({pendingStagedCount: 99});
    const listed = await StagingService.listStagedBooks('uid-owner', {
      libraryId: 'lib-1',
      status: 'pending',
    });
    expect(listed.counts.pending).toBe(1);
    expect(listed.pendingStagedCount).toBe(1);
    // Firestore doc was NOT mutated by the read endpoint!
    expect(fake.inspectDoc('libraries/lib-1')?.pendingStagedCount).toBe(99);

    // Concurrent approveStagedBooks on the same staged draft promotes strictly ONCE
    const [appA, appB] = await Promise.all([
      StagingService.approveStagedBooks('uid-owner', {
        libraryId: 'lib-1',
        stagedBookIds: [stagedId],
      }),
      StagingService.approveStagedBooks('uid-collab', {
        libraryId: 'lib-1',
        stagedBookIds: [stagedId],
      }),
    ]);

    expect(appA.approvedIds.length + appB.approvedIds.length).toBe(1);
    expect(appA.promotedBooks.length + appB.promotedBooks.length).toBe(1);
    expect(fake.inspectDoc('libraries/lib-1')?.pendingStagedCount).toBe(0);
    // Live library books collection has strictly 1 promoted book
    const liveBooksSnap = await adminModule
      .getAdminDb()
      .collection('libraries')
      .doc('lib-1')
      .collection('books')
      .get();
    expect(liveBooksSnap.size).toBe(1);
  });

  it('UserService.addDismissedRecommendation preserves all concurrent dismissals via Firestore transaction', async () => {
    fake.seedDoc('users/uid-owner', {
      uid: 'uid-owner',
      email: 'ada@example.com',
      dismissedRecommendations: [],
    });

    await Promise.all([
      UserService.addDismissedRecommendation('uid-owner', {
        key: 'rec-1',
        title: 'Book One',
        dismissedAt: '2026-03-01T00:00:00.000Z',
      }),
      UserService.addDismissedRecommendation('uid-owner', {
        key: 'rec-2',
        title: 'Book Two',
        dismissedAt: '2026-03-01T00:00:01.000Z',
      }),
    ]);

    const profile = fake.inspectDoc('users/uid-owner');
    const dismissed = (profile?.dismissedRecommendations ?? []) as Array<{
      key: string;
    }>;
    expect(dismissed.map(d => d.key).sort()).toEqual(['rec-1', 'rec-2']);
  });
});
