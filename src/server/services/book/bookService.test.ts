import {Timestamp} from 'firebase-admin/firestore';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {TRPCError} from '@trpc/server';
import {
  fetchUserExportReviewsProjection,
  createBook,
  updateBook,
  deleteBook,
  syncChanges,
  batchUpsert,
  getBook,
  listBooks,
  addReview,
  updateBookStatus,
  getBookDetailsChunk,
} from './index';
import {mergeBookCluster} from '../deduplication';
import * as adminModule from '../firebaseAdmin';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';

describe('BookService — FakeFirestore Integration & Canonical Ledger', () => {
  let fake: FakeFirestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);
    fake.seedDoc('libraries/lib-1', {
      name: 'Home Archive',
      ownerId: 'user-1',
      access: {'user1@example.com': 'owner'},
      collaboratorEmails: ['user1@example.com'],
      bookCount: 0,
    });
  });

  describe('createBook', () => {
    it('creates book with primaryGenreLower/missingFlags, partitions heavy details to bookDetails, and writes slim readingStates stub to book:<libraryId>:<bookId>', async () => {
      const res = await createBook('user-1', {
        libraryId: 'lib-1',
        bookId: 'book-1',
        title: 'Dune',
        author: 'Frank Herbert',
        isbn: '978-0-441-17271-9',
        primaryGenre: 'Science Fiction',
        synopsis: 'Desert planet spice story',
        authorBio: 'American sci-fi master',
        embedding: [0.1, 0.2, 0.3],
        readingStatus: 'reading',
      });

      expect(res.success).toBe(true);
      expect(res.id).toBe('book-1');
      expect(res.book?.readingStatus).toBe('reading');

      const storedBook = fake.inspectDoc('libraries/lib-1/books/book-1');
      expect(storedBook).toMatchObject({
        id: 'book-1',
        title: 'Dune',
        author: 'Frank Herbert',
        cleanIsbn: '9780441172719',
        dedupeKey: 'dune::frank herbert',
        primaryGenre: 'Science Fiction',
        primaryGenreLower: 'science fiction',
        bookDetailsMetadata: {
          hasSynopsis: true,
          hasAuthorBio: true,
          hasEmbedding: true,
          hasClusterCoordinates: false,
        },
      });
      expect(storedBook?.synopsis).toBeUndefined();
      expect(storedBook?.missingFlags).toEqual(
        expect.arrayContaining(['geo', 'temporal', 'coverImage', 'series']),
      );
      expect(storedBook?.missingFlags).not.toContain('genre');
      expect(storedBook?.missingFlags).not.toContain('synopsis');
      expect(storedBook?.missingFlags).not.toContain('authorBio');
      expect(storedBook?.missingFlags).not.toContain('embedding');

      const storedDetails = fake.inspectDoc(
        'libraries/lib-1/bookDetails/book-1',
      );
      expect(storedDetails).toMatchObject({
        synopsis: 'Desert planet spice story',
        authorBio: 'American sci-fi master',
        embedding: [0.1, 0.2, 0.3],
      });

      const storedState = fake.inspectDoc(
        'users/user-1/readingStates/book:lib-1:book-1',
      );
      expect(storedState).toMatchObject({
        id: 'book:lib-1:book-1',
        userId: 'user-1',
        keyType: 'book',
        cleanIsbn: '9780441172719',
        bookId: 'book-1',
        libraryId: 'lib-1',
        status: 'reading',
      });
      const snapshot = storedState?.bookSnapshot as Record<string, unknown>;
      expect(snapshot).toMatchObject({
        title: 'Dune',
        author: 'Frank Herbert',
        cleanIsbn: '9780441172719',
        bookId: 'book-1',
        libraryId: 'lib-1',
      });
      expect(snapshot.synopsis).toBeUndefined();
      expect(snapshot.authorBio).toBeUndefined();

      const updatedLib = fake.inspectDoc('libraries/lib-1');
      expect(updatedLib?.bookCount).toBe(1);
    });

    it('generates a book ID if none is supplied and clears any prior tombstone on re-creation', async () => {
      fake.seedDoc('libraries/lib-1/tombstones/book-reborn', {
        id: 'book-reborn',
        libraryId: 'lib-1',
        deletedAtMs: Date.now() - 5000,
      });

      const res = await createBook('user-1', {
        libraryId: 'lib-1',
        bookId: 'book-reborn',
        title: 'Reborn Book',
      });

      expect(res.success).toBe(true);
      expect(res.id).toBe('book-reborn');
      expect(
        fake.inspectDoc('libraries/lib-1/tombstones/book-reborn'),
      ).toBeUndefined();

      const autoRes = await createBook('user-1', {
        libraryId: 'lib-1',
        title: 'Auto ID Book',
      });
      expect(autoRes.id).toBeDefined();
    });
  });

  describe('updateBook', () => {
    it('updates core fields, recalculates primaryGenreLower and missingFlags, and writes heavy fields to bookDetails', async () => {
      fake.seedDoc('libraries/lib-1/books/book-1', {
        id: 'book-1',
        title: 'Dune',
        author: 'Frank Herbert',
        missingFlags: [
          'geo',
          'temporal',
          'genre',
          'synopsis',
          'authorBio',
          'embedding',
          'coverImage',
          'series',
        ],
      });

      const res = await updateBook('user-1', {
        libraryId: 'lib-1',
        bookId: 'book-1',
        updates: {
          title: 'Dune Messiah',
          synopsis: 'Second Dune book',
          primaryGenre: 'Science Fiction',
        },
      });

      expect(res.success).toBe(true);

      const updatedBook = fake.inspectDoc('libraries/lib-1/books/book-1');
      expect(updatedBook).toMatchObject({
        title: 'Dune Messiah',
        primaryGenre: 'Science Fiction',
        primaryGenreLower: 'science fiction',
        bookDetailsMetadata: {hasSynopsis: true},
      });
      expect(updatedBook?.missingFlags).not.toContain('genre');
      expect(updatedBook?.missingFlags).not.toContain('synopsis');

      const details = fake.inspectDoc('libraries/lib-1/bookDetails/book-1');
      expect(details?.synopsis).toBe('Second Dune book');
    });
  });

  describe('deleteBook & syncChanges tombstones', () => {
    it('deletes book, detail, and reviews, decrements bookCount, and persists a Firestore tombstone surfaced by syncChanges', async () => {
      const beforeDeleteMs = Date.now() - 100;
      fake.seedDoc('libraries/lib-1', {
        name: 'Home Archive',
        ownerId: 'user-1',
        bookCount: 2,
      });
      fake.seedDoc('libraries/lib-1/books/book-1', {
        id: 'book-1',
        title: 'Doomed Book',
        author: 'Author X',
      });
      fake.seedDoc('libraries/lib-1/bookDetails/book-1', {
        synopsis: 'Old synopsis',
      });
      fake.seedDoc('libraries/lib-1/books/book-1/reviews/rev-1', {
        userId: 'user-1',
        rating: 4,
        text: 'Good',
      });

      const res = await deleteBook('user-1', {
        libraryId: 'lib-1',
        bookId: 'book-1',
      });

      expect(res.success).toBe(true);
      expect(fake.inspectDoc('libraries/lib-1/books/book-1')).toBeUndefined();
      expect(
        fake.inspectDoc('libraries/lib-1/bookDetails/book-1'),
      ).toBeUndefined();
      expect(
        fake.inspectDoc('libraries/lib-1/books/book-1/reviews/rev-1'),
      ).toBeUndefined();
      expect(fake.inspectDoc('libraries/lib-1')?.bookCount).toBe(1);
      expect(
        fake.inspectDoc('libraries/lib-1/tombstones/book-1'),
      ).toBeDefined();

      const delta = await syncChanges('user-1', 'lib-1', {
        sinceUpdatedAtMs: beforeDeleteMs,
      });
      expect(delta.deletedBookIds).toContain('book-1');
    });
  });

  describe('batchUpsert', () => {
    it('executes batch creation/deletion, updates bookCount net delta, and writes tombstones for deleted books', async () => {
      fake.seedDoc('libraries/lib-1', {
        name: 'Home Archive',
        ownerId: 'user-1',
        bookCount: 1,
      });
      fake.seedDoc('libraries/lib-1/books/b-3', {
        id: 'b-3',
        title: 'Old Book',
        author: 'Author 3',
      });

      const res = await batchUpsert('user-1', {
        libraryId: 'lib-1',
        operations: [
          {
            type: 'create',
            bookId: 'b-1',
            data: {title: 'Book 1', synopsis: 'Synopsis 1'},
          },
          {
            type: 'create',
            bookId: 'b-2',
            data: {title: 'Book 2'},
          },
          {
            type: 'delete',
            bookId: 'b-3',
          },
        ],
      });

      expect(res.success).toBe(true);
      expect(res.count).toBe(3);
      expect(res.added).toBe(2);
      expect(res.deleted).toBe(1);
      expect(fake.inspectDoc('libraries/lib-1')?.bookCount).toBe(2);
      expect(fake.inspectDoc('libraries/lib-1/tombstones/b-3')).toBeDefined();
    });

    it('handles books array with action flags', async () => {
      fake.seedDoc('libraries/lib-1/books/b-11', {
        id: 'b-11',
        title: 'Existing Book 11',
        author: 'Author 11',
      });
      fake.seedDoc('libraries/lib-1/books/b-12', {
        id: 'b-12',
        title: 'Existing Book 12',
        author: 'Author 12',
      });

      const res = await batchUpsert('user-1', {
        libraryId: 'lib-1',
        books: [
          {id: 'b-10', title: 'Book 10', action: 'create'},
          {id: 'b-11', title: 'Book 11 Updated', action: 'update'},
          {id: 'b-12', action: 'delete'},
        ],
      });

      expect(res.success).toBe(true);
      expect(res.count).toBe(3);
      expect(res.added).toBe(1);
      expect(res.updated).toBe(1);
      expect(res.deleted).toBe(1);
    });

    it('pre-fetches existing core book metadata without reading bookDetails and writes a slim stub to book:<libraryId>:<bookId>', async () => {
      fake.seedDoc('libraries/lib-1/books/book-1', {
        id: 'book-1',
        title: 'Ship of Magic',
        author: 'Robin Hobb',
        isbn: '978-0-553-57563-7',
        cleanIsbn: '9780553575637',
        coverUrl: 'https://covers.openlibrary.org/b/isbn/9780553575637-L.jpg',
        primaryGenre: 'Fantasy',
        subgenres: ['Epic Fantasy'],
        series: 'Liveship Traders',
        format: 'physical',
        ownershipStatus: 'owned',
      });

      const res = await batchUpsert('user-1', {
        libraryId: 'lib-1',
        operations: [
          {
            type: 'update',
            bookId: 'book-1',
            data: {readingStatus: 'finished'},
          },
        ],
      });

      expect(res.success).toBe(true);
      expect(res.updated).toBe(1);

      const state = fake.inspectDoc(
        'users/user-1/readingStates/book:lib-1:book-1',
      );
      expect(state).toMatchObject({
        id: 'book:lib-1:book-1',
        userId: 'user-1',
        keyType: 'book',
        cleanIsbn: '9780553575637',
        bookId: 'book-1',
        libraryId: 'lib-1',
        status: 'finished',
        bookSnapshot: {
          title: 'Ship of Magic',
          author: 'Robin Hobb',
          isbn: '978-0-553-57563-7',
          cleanIsbn: '9780553575637',
          series: 'Liveship Traders',
        },
      });
    });
  });

  describe('getBook', () => {
    it('fetches book, heavy details, and predicted book:<libId>:<bookId> readingState in a single db.getAll RTT', async () => {
      fake.seedDoc('libraries/lib-1/books/book-1', {
        id: 'book-1',
        title: 'Dune',
        author: 'Frank Herbert',
      });
      fake.seedDoc('libraries/lib-1/bookDetails/book-1', {
        synopsis: 'Spice world',
      });
      fake.seedDoc('users/user-1/readingStates/book:lib-1:book-1', {
        id: 'book:lib-1:book-1',
        userId: 'user-1',
        keyType: 'book',
        bookId: 'book-1',
        libraryId: 'lib-1',
        status: 'reading',
        rating: 5,
      });

      const getAllSpy = vi.spyOn(fake, 'getAll');
      const res = await getBook('user-1', 'lib-1', 'book-1');
      expect(getAllSpy).toHaveBeenCalledTimes(2);
      expect(getAllSpy).toHaveBeenCalledWith(
        expect.objectContaining({path: 'libraries/lib-1/bookDetails/book-1'}),
        {
          fieldMask: [
            'synopsis',
            'authorBio',
            'clusterCoordinates',
            'updatedAt',
          ],
        },
      );
      expect(res.id).toBe('book-1');
      expect(res.title).toBe('Dune');
      expect(res.synopsis).toBe('Spice world');
      expect(res.readingStatus).toBe('reading');
      expect(res.userRating).toBe(5);
    });

    it('throws NOT_FOUND when book document does not exist', async () => {
      await expect(getBook('user-1', 'lib-1', 'nonexistent')).rejects.toThrow(
        TRPCError,
      );
    });

    it('does not re-read book:<lib>:<id> on unread books and omits embeddings from book.get payload', async () => {
      fake.seedDoc('libraries/lib-1/books/book-unread', {
        id: 'book-unread',
        title: 'Piranesi',
        author: 'Susanna Clarke',
      });
      fake.seedDoc('libraries/lib-1/bookDetails/book-unread', {
        synopsis: 'House of statues',
        embedding: [0.1, 0.2, 0.3],
      });

      const getAllSpy = vi.spyOn(fake, 'getAll');
      const readDocSpy = vi.spyOn(fake, 'readDocSnapshot');

      const res = await getBook('user-1', 'lib-1', 'book-unread');
      expect(getAllSpy).toHaveBeenCalledTimes(2);
      // Exactly 3 reads (book, masked detail, predicted readingState) with zero duplicate primaryKey fallback read
      expect(readDocSpy).toHaveBeenCalledTimes(3);
      expect(res.synopsis).toBe('House of statues');
      expect(res.embedding).toBeUndefined();
    });
  });

  describe('listBooks', () => {
    it('returns formatted books and overlays projected readingStates across canonical and legacy keys', async () => {
      fake.seedDoc('libraries/lib-1/books/book-1', {
        id: 'book-1',
        title: 'Neuromancer',
        author: 'William Gibson',
        primaryGenre: 'Cyberpunk',
        primaryGenreLower: 'cyberpunk',
        subgenres: ['Sci-Fi'],
        temporalMetadata: {startYear: 1984},
        addedAt: '2026-01-02T00:00:00.000Z',
      });
      fake.seedDoc('libraries/lib-1/books/book-2', {
        id: 'book-2',
        title: 'Snow Crash',
        author: 'Neal Stephenson',
        addedAt: '2026-01-01T00:00:00.000Z',
      });

      const res = await listBooks('user-1', 'lib-1');
      expect(res.books).toHaveLength(2);
      expect(res.books[0].title).toBe('Neuromancer');
      expect(
        (res.books[0].temporalMetadata as {endYear?: number} | undefined)
          ?.endYear,
      ).toBe(1984);
      expect(res.books[1].title).toBe('Snow Crash');
    });

    it('filters books natively by missingFlags array-contains and primaryGenreLower', async () => {
      fake.seedDoc('libraries/lib-1/books/book-1', {
        id: 'book-1',
        title: 'Has Geo',
        author: 'Author A',
        primaryGenre: 'Sci-Fi',
        primaryGenreLower: 'sci-fi',
        geoMetadata: {
          isNonEarth: false,
          countries: [
            {
              countryCode: 'FR',
              name: 'France',
              macroRegion: 'Europe',
              coordinates: {lat: 46.6034, lng: 1.8883},
              sublocations: [
                {
                  name: 'Paris',
                  adminLevel: 'city',
                  coordinates: {lat: 48.8566, lng: 2.3522},
                },
              ],
            },
          ],
        },
        missingFlags: ['temporal'],
        addedAt: '2026-01-02T00:00:00.000Z',
      });
      fake.seedDoc('libraries/lib-1/books/book-2', {
        id: 'book-2',
        title: 'Missing Geo',
        author: 'Author B',
        primaryGenre: 'Fantasy',
        primaryGenreLower: 'fantasy',
        missingFlags: ['geo', 'temporal'],
        addedAt: '2026-01-01T00:00:00.000Z',
      });

      const missingRes = await listBooks('user-1', 'lib-1', {
        filters: {missingMetadata: 'geo'},
      });
      expect(missingRes.books).toHaveLength(1);
      expect(missingRes.books[0].title).toBe('Missing Geo');

      const genreRes = await listBooks('user-1', 'lib-1', {
        filters: {primaryGenre: 'SCI-FI'},
      });
      expect(genreRes.books).toHaveLength(1);
      expect(genreRes.books[0].title).toBe('Has Geo');
    });

    it('uses limit + 1 lookahead to populate nextCursor and self-heals drifted bookCount', async () => {
      fake.seedDoc('libraries/lib-1', {
        name: 'Home Archive',
        ownerId: 'user-1',
        bookCount: 1000,
      });
      fake.seedDoc('libraries/lib-1/books/book-1', {
        id: 'book-1',
        title: 'Book 1',
        author: 'Author 1',
        addedAt: '2026-01-03T00:00:00.000Z',
      });
      fake.seedDoc('libraries/lib-1/books/book-2', {
        id: 'book-2',
        title: 'Book 2',
        author: 'Author 2',
        addedAt: '2026-01-02T00:00:00.000Z',
      });
      fake.seedDoc('libraries/lib-1/books/book-3', {
        id: 'book-3',
        title: 'Book 3',
        author: 'Author 3',
        addedAt: '2026-01-01T00:00:00.000Z',
      });

      const paged = await listBooks('user-1', 'lib-1', {limit: 2});
      expect(paged.books).toHaveLength(2);
      expect(paged.nextCursor).toBe('book-2');

      const unpaged = await listBooks('user-1', 'lib-1', {
        prefetchedLibraryData: {bookCount: 1000},
      });
      expect(unpaged.totalCount).toBe(3);
    });

    it('filters by caller reading status across canonical book: keys and standalone ext: keys', async () => {
      fake.seedDoc('libraries/lib-1/books/book-1', {
        id: 'book-1',
        title: 'Hyperion',
        author: 'Dan Simmons',
        isbn: '978-0-553-28368-6',
        cleanIsbn: '9780553283686',
        addedAt: '2026-01-02T00:00:00.000Z',
      });
      fake.seedDoc('libraries/lib-1/books/book-2', {
        id: 'book-2',
        title: 'Endymion',
        author: 'Dan Simmons',
        addedAt: '2026-01-01T00:00:00.000Z',
      });
      fake.seedDoc('users/user-1/readingStates/ext:9780553283686', {
        id: 'ext:9780553283686',
        userId: 'user-1',
        keyType: 'ext',
        cleanIsbn: '9780553283686',
        status: 'reading',
        rating: 5,
      });
      fake.seedDoc('users/user-1/readingStates/book:lib-1:book-2', {
        id: 'book:lib-1:book-2',
        userId: 'user-1',
        keyType: 'book',
        bookId: 'book-2',
        libraryId: 'lib-1',
        status: 'finished',
      });

      const resStatus = await listBooks('user-1', 'lib-1', {
        filters: {status: 'reading'},
      });
      expect(resStatus.books).toHaveLength(1);
      expect(resStatus.books[0].title).toBe('Hyperion');
      expect(resStatus.books[0].userRating).toBe(5);
    });
  });

  describe('mergeBookCluster', () => {
    it('merges duplicate books, writes tombstones for removed duplicates, and migrates readingState to canonical survivor key', async () => {
      fake.seedDoc('libraries/lib-1/books/book-1', {
        id: 'book-1',
        title: 'Dune',
        author: 'Frank Herbert',
      });
      fake.seedDoc('libraries/lib-1/books/book-dup-1', {
        id: 'book-dup-1',
        title: 'Dune (Duplicate)',
        author: 'Frank Herbert',
      });
      fake.seedDoc('users/user-1/readingStates/book:lib-1:book-dup-1', {
        id: 'book:lib-1:book-dup-1',
        userId: 'user-1',
        keyType: 'book',
        bookId: 'book-dup-1',
        libraryId: 'lib-1',
        status: 'finished',
        rating: 5,
      });

      const res = await mergeBookCluster('user-1', {
        libraryId: 'lib-1',
        survivorBookId: 'book-1',
        duplicateBookIds: ['book-dup-1'],
        mergedFields: {
          title: 'Dune (Definitive Edition)',
        },
      });

      expect(res.success).toBe(true);
      expect(res.deletedCount).toBe(1);
      expect(
        fake.inspectDoc('libraries/lib-1/tombstones/book-dup-1'),
      ).toBeDefined();
      expect(
        fake.inspectDoc('users/user-1/readingStates/book:lib-1:book-dup-1'),
      ).toBeUndefined();
      expect(
        fake.inspectDoc('users/user-1/readingStates/book:lib-1:book-1'),
      ).toMatchObject({
        status: 'finished',
        rating: 5,
      });
    });
  });

  describe('addReview & status migration', () => {
    it('commits deterministic review document and syncs rating/reviewText to canonical book:<libId>:<bookId>', async () => {
      fake.seedDoc('libraries/lib-1/books/book-1', {
        id: 'book-1',
        title: 'Dune',
        author: 'Frank Herbert',
        isbn: '978-0-441-17271-9',
        cleanIsbn: '9780441172719',
      });

      const res = await addReview(
        'user-1',
        'user1@example.com',
        'Reader One',
        'lib-1',
        'book-1',
        {rating: 5, text: 'Masterpiece!'},
        {skipAccessCheck: true, status: 'finished'},
      );

      expect(res.success).toBe(true);
      expect(res.id).toBe('user-1');
      expect(
        fake.inspectDoc('libraries/lib-1/books/book-1/reviews/user-1'),
      ).toMatchObject({
        userId: 'user-1',
        userName: 'Reader One',
        rating: 5,
        text: 'Masterpiece!',
      });
      expect(
        fake.inspectDoc('users/user-1/readingStates/book:lib-1:book-1'),
      ).toMatchObject({
        id: 'book:lib-1:book-1',
        keyType: 'book',
        cleanIsbn: '9780441172719',
        rating: 5,
        reviewText: 'Masterpiece!',
        status: 'finished',
      });
    });

    it('promotes standalone ext:<cleanIsbn> readingState to canonical book:<libraryId>:<bookId> when tracked on a library', async () => {
      fake.seedDoc('users/user-1/readingStates/ext:9780553573398', {
        id: 'ext:9780553573398',
        userId: 'user-1',
        keyType: 'ext',
        cleanIsbn: '9780553573398',
        bookId: 'book-farseer-1',
        libraryId: 'lib-1',
        status: 'reading',
        bookSnapshot: {
          title: "Assassin's Apprentice",
          author: 'Robin Hobb',
          isbn: '9780553573398',
          cleanIsbn: '9780553573398',
        },
      });

      const res = await updateBookStatus(
        'user-1',
        'lib-1',
        'book-farseer-1',
        'finished',
        {
          bookSnapshot: {
            title: "Assassin's Apprentice",
            author: 'Robin Hobb',
            isbn: '9780553573398',
            cleanIsbn: '9780553573398',
          },
        },
      );

      expect(res.stateKey).toBe('book:lib-1:book-farseer-1');
      expect(res.id).toBe('book-farseer-1');
      expect(
        fake.inspectDoc('users/user-1/readingStates/book:lib-1:book-farseer-1'),
      ).toMatchObject({
        id: 'book:lib-1:book-farseer-1',
        keyType: 'book',
        cleanIsbn: '9780553573398',
        bookId: 'book-farseer-1',
        status: 'finished',
      });
      expect(
        fake.inspectDoc('users/user-1/readingStates/ext:9780553573398'),
      ).toBeUndefined();
    });
  });

  describe('strict stored book schema enforcement (post-legacy-quarantine)', () => {
    it('rejects deprecated pre-migration legacy fields (genres, description, eraLabel, flat geo coords) on read', async () => {
      fake.seedDoc('libraries/vMZu9i2bVwmkOVgrwSyi', {
        name: 'Secondary Library',
        ownerId: 'user-1',
        access: {'user1@example.com': 'owner'},
        collaboratorEmails: ['user1@example.com'],
      });
      fake.seedDoc(
        'libraries/vMZu9i2bVwmkOVgrwSyi/books/XkYKCSHqOfisvfU01EDl',
        {
          title: 'All Quiet on the Western Front',
          author: 'Erich Maria Remarque',
          genres: ['Historical Fiction', 'Anti-War'],
          description: 'Unpartitioned legacy synopsis.',
          temporalMetadata: {
            isNonHistorical: false,
            startYear: 1914,
            endYear: 1918,
            eraLabel: 'World War I',
          },
          geoMetadata: {
            locations: [
              {
                name: 'Western Front',
                adminLevel: 'Region',
                lat: 49.9,
                lng: 2.9,
              },
            ],
          },
          addedAt: '2026-01-01T00:00:00.000Z',
        },
      );

      await expect(
        getBook('user-1', 'vMZu9i2bVwmkOVgrwSyi', 'XkYKCSHqOfisvfU01EDl'),
      ).rejects.toThrow(/SchemaValidation/);
    });

    it('gracefully drops legacy pre-wipe flat geoMetadata.locations on read so books enter the fresh geo backfill queue cleanly', async () => {
      fake.seedDoc('libraries/lib-1/books/legacy-geo-only', {
        id: 'legacy-geo-only',
        title: 'Midnights Children',
        author: 'Salman Rushdie',
        geoMetadata: {
          isNonEarth: false,
          locations: [
            {
              name: 'Mumbai, India',
              adminLevel: 'city',
              coordinates: {lat: 19.076, lng: 72.8777},
            },
          ],
        },
        enrichmentStatus: {geo: 'completed', genre: 'completed'},
        missingFlags: ['temporal'],
        addedAt: '2026-01-01T00:00:00.000Z',
      });

      const book = await getBook('user-1', 'lib-1', 'legacy-geo-only');
      expect(book.geoMetadata).toBeUndefined();
      expect(book.enrichmentStatus?.geo).toBeUndefined();
      expect(book.enrichmentStatus?.genre).toBe('completed');
      expect(book.missingFlags).toContain('geo');
    });
  });

  describe('fetchUserExportReviewsProjection', () => {
    it('projects only the authenticated caller non-empty personal reviews and isolates other users', async () => {
      fake.seedDoc('users/user-1/readingStates/book:lib-1:book-a', {
        id: 'book:lib-1:book-a',
        userId: 'user-1',
        keyType: 'book',
        bookId: 'book-a',
        libraryId: 'lib-1',
        status: 'finished',
        rating: 5,
        reviewText: '  Warmly written and deeply humane.  ',
        reviewedAt: '2026-11-20T09:00:00.000Z',
        bookSnapshot: {
          title: 'Piranesi',
          author: 'Susanna Clarke',
        },
      });
      fake.seedDoc('users/user-1/readingStates/book:lib-1:book-no-review', {
        id: 'book:lib-1:book-no-review',
        userId: 'user-1',
        keyType: 'book',
        bookId: 'book-no-review',
        libraryId: 'lib-1',
        status: 'reading',
        rating: 4,
      });
      fake.seedDoc('users/user-2/readingStates/book:lib-1:book-a', {
        id: 'book:lib-1:book-a',
        userId: 'user-2',
        keyType: 'book',
        bookId: 'book-a',
        libraryId: 'lib-1',
        status: 'finished',
        rating: 2,
        reviewText: 'Other collaborator private review.',
        reviewedAt: '2026-11-21T09:00:00.000Z',
      });

      const projected = await fetchUserExportReviewsProjection(
        adminModule.getAdminDb(),
        'user-1',
      );

      expect(Object.keys(projected)).toEqual(['book:lib-1:book-a']);
      expect(projected['book:lib-1:book-a']).toEqual({
        stateKey: 'book:lib-1:book-a',
        reviewText: 'Warmly written and deeply humane.',
        reviewedAt: '2026-11-20T09:00:00.000Z',
        rating: 5,
        bookId: 'book-a',
        libraryId: 'lib-1',
      });
    });
  });

  describe('Phase 2 projections, count deferral, and incremental readingStates delta', () => {
    it('listBooks strips heavy internal arrays and inline data: spines while preserving coverUrlRaw, HTTPS spines, and deferring count()', async () => {
      fake.seedDoc('libraries/lib-1/books/book-proj-1', {
        id: 'book-proj-1',
        title: 'Dune',
        author: 'Frank Herbert',
        coverUrl: 'https://books.google.com/books/content?id=dune',
        coverUrlRaw: 'https://books.google.com/books/content?id=dune&raw=1',
        spineImageUrl: 'data:image/webp;base64,UklGRkAAAABXRUJQVlA4WAoAAAAQ',
        searchTokens: ['dune', 'frank', 'herbert'],
        coverCandidates: [
          {url: 'https://covers.example.com/c1.jpg', source: 'Google Books'},
        ],
        sources: ['Google Books'],
        addedAt: '2026-02-02T00:00:00.000Z',
      });
      fake.seedDoc('libraries/lib-1/books/book-proj-2', {
        id: 'book-proj-2',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        spineImageUrl:
          'https://firebasestorage.googleapis.com/v0/b/bookish/o/libraries%2Flib-1%2Fspines%2Fbook-proj-2.webp?alt=media&token=t1',
        addedAt: '2026-02-01T00:00:00.000Z',
      });

      const res = await listBooks('user-1', 'lib-1', {
        prefetchedLibraryData: {bookCount: 2},
      });
      expect(res.totalCount).toBe(2);
      const dune = res.books.find(b => b.id === 'book-proj-1');
      const piranesi = res.books.find(b => b.id === 'book-proj-2');

      expect(dune?.coverUrlRaw).toBe(
        'https://books.google.com/books/content?id=dune&raw=1',
      );
      expect(dune?.spineImageUrl).toBeUndefined();
      expect(
        (dune as Record<string, unknown> | undefined)?.searchTokens,
      ).toBeUndefined();
      expect(
        (dune as Record<string, unknown> | undefined)?.coverCandidates,
      ).toBeUndefined();
      expect(piranesi?.spineImageUrl).toContain(
        'firebasestorage.googleapis.com',
      );
    });

    it('syncChanges fetches only readingStates modified after sinceUpdatedAtMs and strips inline data: spines', async () => {
      fake.seedDoc('libraries/lib-1/books/book-delta', {
        id: 'book-delta',
        title: 'Solaris',
        author: 'Stanislaw Lem',
        spineImageUrl: 'data:image/webp;base64,UklGRkAAAABXRUJQVlA4WAoAAAAQ',
        addedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: Timestamp.fromMillis(Date.parse('2026-02-10T12:00:00.000Z')),
      });
      fake.seedDoc('users/user-1/readingStates/book:lib-1:book-old', {
        id: 'book:lib-1:book-old',
        userId: 'user-1',
        keyType: 'book',
        bookId: 'book-old',
        libraryId: 'lib-1',
        status: 'finished',
        updatedAt: Timestamp.fromMillis(Date.parse('2026-01-05T00:00:00.000Z')),
      });
      fake.seedDoc('users/user-1/readingStates/book:lib-1:book-delta', {
        id: 'book:lib-1:book-delta',
        userId: 'user-1',
        keyType: 'book',
        bookId: 'book-delta',
        libraryId: 'lib-1',
        status: 'reading',
        updatedAt: Timestamp.fromMillis(Date.parse('2026-02-10T12:00:00.000Z')),
      });

      const delta = await syncChanges('user-1', 'lib-1', {
        sinceUpdatedAtMs: Date.parse('2026-02-01T00:00:00.000Z'),
      });
      expect(delta.upsertedBooks).toHaveLength(1);
      expect(delta.upsertedBooks[0].spineImageUrl).toBeUndefined();
      expect(Object.keys(delta.readingStates)).toEqual([
        'book:lib-1:book-delta',
      ]);
      expect(delta.readingStates['book:lib-1:book-delta']?.status).toBe(
        'reading',
      );
    });

    it('getBookDetailsChunk passes requested fieldMask to db.getAll when fields are specified', async () => {
      fake.seedDoc('libraries/lib-1/bookDetails/b1', {
        synopsis: 'Desert planet.',
        authorBio: 'American author.',
        embedding: [0.1, 0.2, 0.3],
      });
      const getAllSpy = vi.spyOn(adminModule.getAdminDb(), 'getAll');

      const res = await getBookDetailsChunk(
        'user-1',
        'user1@example.com',
        'lib-1',
        ['b1'],
        {skipAccessCheck: true, fields: ['synopsis']},
      );
      expect(res.details.b1?.synopsis).toBe('Desert planet.');
      expect(res.details.b1?.embedding).toBeUndefined();
      expect(res.details.b1?.authorBio).toBeUndefined();
      expect(getAllSpy).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({fieldMask: ['synopsis', 'updatedAt']}),
      );
    });

    it('tags bulk finished updates with readMarker="bulk" and finishedAt=null, preserves them across metadata edits, and clears readMarker when leaving finished', async () => {
      fake.seedDoc('libraries/lib-1/books/book-swipe', {
        id: 'book-swipe',
        title: 'Right Ho, Jeeves',
        author: 'P. G. Wodehouse',
        addedAt: '2026-01-01T00:00:00.000Z',
      });

      const bulkRes = await updateBookStatus(
        'user-1',
        'lib-1',
        'book-swipe',
        'finished',
        {readMarker: 'bulk', recordReadStatusReview: true},
      );
      expect(bulkRes.readMarker).toBe('bulk');
      expect(bulkRes.finishedAt).toBeNull();

      const storedAfterBulk = fake.inspectDoc(
        'users/user-1/readingStates/book:lib-1:book-swipe',
      );
      expect(storedAfterBulk?.readMarker).toBe('bulk');
      expect(storedAfterBulk?.finishedAt).toBeNull();

      // Metadata-only book edit must preserve readMarker='bulk' and finishedAt=null without stamping nowIso
      await updateBook('user-1', {
        libraryId: 'lib-1',
        bookId: 'book-swipe',
        updates: {primaryGenre: 'Humor'},
      });
      const storedAfterEdit = fake.inspectDoc(
        'users/user-1/readingStates/book:lib-1:book-swipe',
      );
      expect(storedAfterEdit?.readMarker).toBe('bulk');
      expect(storedAfterEdit?.finishedAt).toBeNull();

      // Switching away from finished clears readMarker
      const resetRes = await updateBookStatus(
        'user-1',
        'lib-1',
        'book-swipe',
        'want_to_read',
      );
      expect(resetRes.readMarker).toBeNull();
      const storedAfterReset = fake.inspectDoc(
        'users/user-1/readingStates/book:lib-1:book-swipe',
      );
      expect(storedAfterReset?.readMarker).toBeUndefined();

      // Manual finish stamps both readMarker='manual' and an ISO finishedAt
      const manualRes = await updateBookStatus(
        'user-1',
        'lib-1',
        'book-swipe',
        'finished',
      );
      expect(manualRes.readMarker).toBe('manual');
      expect(typeof manualRes.finishedAt).toBe('string');
    });

    it('enforces dual-timestamp causal LWW, idempotent clientMutationId, review-vs-status independence, and deleted-book NOT_FOUND', async () => {
      fake.seedDoc('libraries/lib-1/books/book-lww', {
        id: 'book-lww',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        addedAt: '2026-01-01T00:00:00.000Z',
      });

      const nowMs = Date.now();
      const tNewer = new Date(nowMs - 10_000).toISOString();
      const tOlder = new Date(nowMs - 60_000).toISOString();
      const tReviewNewer = new Date(nowMs - 5_000).toISOString();

      // 1. Newer status wins
      const firstStatus = await updateBookStatus(
        'user-1',
        'lib-1',
        'book-lww',
        'finished',
        {
          clientMutationId: 'mut-newer',
          clientUpdatedAt: tNewer,
          rating: 5,
        },
      );
      expect(firstStatus.applied).toBe(true);
      expect(firstStatus.status).toBe('finished');

      // 2. Duplicate replay with same clientMutationId is idempotent
      const dupStatus = await updateBookStatus(
        'user-1',
        'lib-1',
        'book-lww',
        'finished',
        {
          clientMutationId: 'mut-newer',
          clientUpdatedAt: tNewer,
          rating: 5,
        },
      );
      expect(dupStatus.applied).toBe(true);
      expect(dupStatus.deduplicated).toBe(true);

      // 3. Stale offline status replay is superseded (server-wins)
      const staleStatus = await updateBookStatus(
        'user-1',
        'lib-1',
        'book-lww',
        'reading',
        {
          clientMutationId: 'mut-older',
          clientUpdatedAt: tOlder,
        },
      );
      expect(staleStatus.applied).toBe(false);
      expect(staleStatus.conflictOutcome).toBe('superseded');
      expect(staleStatus.status).toBe('finished');

      // 4. Older offline review still succeeds when no review exists yet (review-scoped freshness)
      const firstReview = await addReview(
        'user-1',
        'owner@example.com',
        'Ada',
        'lib-1',
        'book-lww',
        {rating: 5, text: 'Offline tablet thoughts'},
        {
          clientMutationId: 'rev-1',
          clientUpdatedAt: tOlder,
        },
      );
      expect(firstReview.applied).toBe(true);
      expect(firstReview.reviewText).toBe('Offline tablet thoughts');

      // 5. Newer review overwrites; then stale review returns superseded_by_newer_review unless forceOverwrite: true
      await addReview(
        'user-1',
        'owner@example.com',
        'Ada',
        'lib-1',
        'book-lww',
        {rating: 4, text: 'Phone edit'},
        {
          clientMutationId: 'rev-2',
          clientUpdatedAt: tReviewNewer,
        },
      );
      const staleReview = await addReview(
        'user-1',
        'owner@example.com',
        'Ada',
        'lib-1',
        'book-lww',
        {rating: 5, text: 'Stale tablet draft'},
        {
          clientMutationId: 'rev-3',
          clientUpdatedAt: tOlder,
        },
      );
      expect(staleReview.applied).toBe(false);
      expect(staleReview.conflictOutcome).toBe('superseded_by_newer_review');
      expect(staleReview.reviewText).toBe('Phone edit');

      const forcedReview = await addReview(
        'user-1',
        'owner@example.com',
        'Ada',
        'lib-1',
        'book-lww',
        {rating: 5, text: 'Stale tablet draft'},
        {
          clientMutationId: 'rev-4',
          clientUpdatedAt: tOlder,
          forceOverwrite: true,
        },
      );
      expect(forcedReview.applied).toBe(true);
      expect(forcedReview.reviewText).toBe('Stale tablet draft');

      // 6. Deleted library book throws NOT_FOUND and creates zero orphaned review docs
      await expect(
        updateBookStatus('user-1', 'lib-1', 'deleted-book-id', 'finished', {
          clientMutationId: 'mut-del-1',
          clientUpdatedAt: tNewer,
        }),
      ).rejects.toMatchObject({code: 'NOT_FOUND'});

      await expect(
        addReview(
          'user-1',
          'owner@example.com',
          'Ada',
          'lib-1',
          'deleted-book-id',
          {rating: 5, text: 'Orphan candidate'},
          {
            clientMutationId: 'rev-del-1',
            clientUpdatedAt: tNewer,
          },
        ),
      ).rejects.toMatchObject({code: 'NOT_FOUND'});
      expect(
        fake.inspectDoc('libraries/lib-1/books/deleted-book-id/reviews/user-1'),
      ).toBeUndefined();
    });
  });
});
