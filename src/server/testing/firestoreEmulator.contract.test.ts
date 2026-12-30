// @vitest-environment node
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {deleteApp, getApps, initializeApp, type App} from 'firebase-admin/app';
import {
  FieldValue,
  getFirestore,
  Timestamp,
  type Firestore,
} from 'firebase-admin/firestore';
import * as adminModule from '../services/firebaseAdmin';
import {addReview, createBook, updateBookStatus} from '../services/book';
import {listBooks, syncChanges} from '../services/book/bookReadService';
import {bookTombstoneConverter} from '../services/book/bookTombstoneLedger';
import {mergeAuthorCluster} from '../services/deduplication';
import {libraryMetadataCache} from '../services/library/libraryMetadataCache';
import {enrichmentJobConverter} from '../services/enrichment-job-coordinator/jobStore';
import {
  oauthAuthCodeDocConverter,
  oauthTokenDocConverter,
} from '../services/oauth/oauthConverters';
import {
  checkUsernameAvailability,
  claimUsername,
  getUserProfile,
} from '../services/userService';

const HAS_EMULATOR = Boolean(process.env.FIRESTORE_EMULATOR_HOST?.trim());
const EMULATOR_PROJECT_ID =
  process.env.GCLOUD_PROJECT ||
  process.env.FIREBASE_PROJECT_ID ||
  'demo-shelfspace';

describe.runIf(HAS_EMULATOR)(
  'Real Firebase Firestore Emulator Contract Suite',
  () => {
    let app: App;
    let db: Firestore;
    let runNamespace: string;

    beforeAll(() => {
      runNamespace = `emu_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      app = initializeApp(
        {projectId: EMULATOR_PROJECT_ID},
        `emulator-contract-${runNamespace}`,
      );
      db = getFirestore(app);
      db.settings({ignoreUndefinedProperties: true});
    });

    beforeEach(() => {
      vi.restoreAllMocks();
      libraryMetadataCache.clear();
      vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(db);
    });

    afterAll(async () => {
      if (app) {
        await deleteApp(app).catch(() => undefined);
      } else {
        for (const existing of getApps()) {
          if (existing.name.startsWith('emulator-contract-')) {
            await deleteApp(existing).catch(() => undefined);
          }
        }
      }
    });

    it('executes firestore.indexes.json composite filtered listBooks queries with native addedAt DESC ordering and cursor pagination', async () => {
      const libId = `${runNamespace}_list`;
      const libRef = db.collection('libraries').doc(libId);
      await libRef.set({
        name: 'Emulator Composite Index Shelf',
        ownerId: 'u-emu',
        access: {'emu@example.com': 'owner'},
        collaboratorEmails: ['emu@example.com'],
        bookCount: 4,
      });

      const booksCol = libRef.collection('books');
      await Promise.all([
        booksCol.doc('b1').set({
          id: 'b1',
          title: 'Dune',
          author: 'Frank Herbert',
          primaryGenre: 'Science Fiction',
          primaryGenreLower: 'science fiction',
          missingFlags: ['geo', 'temporal'],
          addedAt: '2026-01-01T00:00:00.000Z',
          updatedAt: Timestamp.fromMillis(1_700_000_001_000),
        }),
        booksCol.doc('b2').set({
          id: 'b2',
          title: 'Neuromancer',
          author: 'William Gibson',
          primaryGenre: 'Science Fiction',
          primaryGenreLower: 'science fiction',
          missingFlags: ['geo'],
          addedAt: '2026-02-01T00:00:00.000Z',
          updatedAt: Timestamp.fromMillis(1_700_000_002_000),
        }),
        booksCol.doc('b3').set({
          id: 'b3',
          title: 'Hyperion',
          author: 'Dan Simmons',
          primaryGenre: 'Science Fiction',
          primaryGenreLower: 'science fiction',
          missingFlags: ['temporal'],
          addedAt: '2026-03-01T00:00:00.000Z',
          updatedAt: Timestamp.fromMillis(1_700_000_003_000),
        }),
        booksCol.doc('b4').set({
          id: 'b4',
          title: 'Piranesi',
          author: 'Susanna Clarke',
          primaryGenre: 'Fantasy',
          primaryGenreLower: 'fantasy',
          missingFlags: ['geo'],
          addedAt: '2026-04-01T00:00:00.000Z',
          updatedAt: Timestamp.fromMillis(1_700_000_004_000),
        }),
      ]);

      // 1. primaryGenreLower + addedAt DESC + cursor pagination
      const genrePage1 = await listBooks('u-emu', libId, {
        filters: {primaryGenre: 'Science Fiction'},
        limit: 2,
      });
      expect(genrePage1.books.map(b => b.id)).toEqual(['b3', 'b2']);
      expect(genrePage1.nextCursor).toBe('b2');

      const genrePage2 = await listBooks('u-emu', libId, {
        filters: {primaryGenre: 'Science Fiction'},
        limit: 2,
        cursor: genrePage1.nextCursor,
      });
      expect(genrePage2.books.map(b => b.id)).toEqual(['b1']);
      expect(genrePage2.nextCursor).toBeUndefined();

      // 2. missingFlags array-contains + addedAt DESC
      const missingGeo = await listBooks('u-emu', libId, {
        filters: {missingMetadata: 'geo'},
        limit: 10,
      });
      expect(missingGeo.books.map(b => b.id)).toEqual(['b4', 'b2', 'b1']);

      // 3. Combined primaryGenreLower + missingFlags + addedAt DESC
      const combined = await listBooks('u-emu', libId, {
        filters: {primaryGenre: 'Science Fiction', missingMetadata: 'geo'},
        limit: 10,
      });
      expect(combined.books.map(b => b.id)).toEqual(['b2', 'b1']);
    });

    it('drains >500 books via syncChanges cursor pagination without truncation or drops', async () => {
      const libId = `${runNamespace}_sync520`;
      const libRef = db.collection('libraries').doc(libId);
      await libRef.set({
        name: 'Large Sync Shelf',
        ownerId: 'u-emu',
        access: {'emu@example.com': 'owner'},
        collaboratorEmails: ['emu@example.com'],
        bookCount: 520,
      });

      const baseMs = 1_750_000_000_000;
      const booksCol = libRef.collection('books');
      for (let start = 0; start < 520; start += 400) {
        const batch = db.batch();
        const end = Math.min(520, start + 400);
        for (let i = start; i < end; i++) {
          const id = `bk_${String(i).padStart(4, '0')}`;
          batch.set(booksCol.doc(id), {
            id,
            title: `Volume ${i}`,
            author: 'Archive Author',
            addedAt: new Date(baseMs + i * 1000).toISOString(),
            updatedAt: Timestamp.fromMillis(baseMs + (i + 1) * 1000),
          });
        }
        await batch.commit();
      }

      const page1 = await syncChanges('u-emu', libId, {
        sinceUpdatedAtMs: baseMs,
        exactCursor: true,
      });
      expect(page1.upsertedBooks).toHaveLength(500);
      expect(page1.hasMore).toBe(true);
      expect(typeof page1.nextCursorMs).toBe('number');

      const page2 = await syncChanges('u-emu', libId, {
        sinceUpdatedAtMs: page1.nextCursorMs!,
        exactCursor: true,
      });
      expect(page2.upsertedBooks).toHaveLength(20);
      expect(page2.hasMore).toBe(false);

      const allIds = new Set([
        ...page1.upsertedBooks.map(b => b.id),
        ...page2.upsertedBooks.map(b => b.id),
      ]);
      expect(allIds.size).toBe(520);
    }, 30_000);

    it('enforces real Firestore atomic batch NOT_FOUND failure, collectionGroup(readingStates), .count() aggregation, and native Timestamp TTLs', async () => {
      const libId = `${runNamespace}_atomic`;
      const libRef = db.collection('libraries').doc(libId);
      const existingRef = libRef.collection('books').doc('exists-1');
      const missingRef = libRef.collection('books').doc('missing-1');

      await existingRef.set({
        id: 'exists-1',
        title: 'Existing Book',
        author: 'Author A',
        addedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: FieldValue.serverTimestamp(),
      });

      // 1. Atomic WriteBatch with update() on missing doc MUST reject the entire batch
      const badBatch = db.batch();
      badBatch.update(existingRef, {primaryGenre: 'ShouldRollBack'});
      badBatch.update(missingRef, {primaryGenre: 'Ghost'});
      await expect(badBatch.commit()).rejects.toThrow();

      const afterFailedBatch = await existingRef.get();
      expect(afterFailedBatch.data()?.primaryGenre).toBeUndefined();

      // 2. collectionGroup('readingStates') query matches collaborator state
      const stateRef = db
        .collection('users')
        .doc(`u_collab_${runNamespace}`)
        .collection('readingStates')
        .doc(`book:${libId}:exists-1`);
      await stateRef.set({
        userId: `u_collab_${runNamespace}`,
        keyType: 'book',
        libraryId: libId,
        bookId: 'exists-1',
        status: 'reading',
        updatedAt: FieldValue.serverTimestamp(),
      });

      const groupSnap = await db
        .collectionGroup('readingStates')
        .where('libraryId', '==', libId)
        .where('bookId', 'in', ['exists-1'])
        .get();
      expect(groupSnap.size).toBe(1);
      expect(groupSnap.docs[0]?.id).toBe(`book:${libId}:exists-1`);

      // 3. OAuth token .count() aggregation & native Timestamp `expiresAt` TTL fields
      const clientId = `cli_${runNamespace}`;
      const nowMs = Date.now();
      const activeHash = 'a'.repeat(64);
      const revokedHash = 'b'.repeat(64);
      await db
        .collection('oauthTokens')
        .doc(activeHash)
        .set(
          oauthTokenDocConverter.toFirestoreWrite(activeHash, {
            id: activeHash,
            tokenType: 'access',
            grantId: 'g1',
            grantType: 'client_credentials',
            clientId,
            userId: 'u-emu',
            userEmail: 'emu@example.com',
            scopes: ['staging:write'],
            active: true,
            expiresAtMs: nowMs + 3_600_000,
            createdAt: new Date(nowMs).toISOString(),
          }),
        );
      await db
        .collection('oauthTokens')
        .doc(revokedHash)
        .set(
          oauthTokenDocConverter.toFirestoreWrite(revokedHash, {
            id: revokedHash,
            tokenType: 'access',
            grantId: 'g2',
            grantType: 'client_credentials',
            clientId,
            userId: 'u-emu',
            userEmail: 'emu@example.com',
            scopes: ['staging:write'],
            active: false,
            revokedAt: new Date(nowMs).toISOString(),
            expiresAtMs: nowMs + 3_600_000,
            createdAt: new Date(nowMs).toISOString(),
          }),
        );

      const countSnap = await db
        .collection('oauthTokens')
        .where('clientId', '==', clientId)
        .where('active', '==', true)
        .where('expiresAtMs', '>', nowMs)
        .count()
        .get();
      expect(countSnap.data().count).toBe(1);

      const storedToken = await db
        .collection('oauthTokens')
        .doc(activeHash)
        .get();
      expect(storedToken.data()?.expiresAt).toBeInstanceOf(Timestamp);

      // Verify auth code, tombstone, and job TTL timestamps persist as genuine Firestore Timestamps
      const codeHash = 'c'.repeat(64);
      await db
        .collection('oauthAuthCodes')
        .doc(codeHash)
        .set(
          oauthAuthCodeDocConverter.toFirestoreWrite(codeHash, {
            id: codeHash,
            clientId,
            userId: 'u-emu',
            userEmail: 'emu@example.com',
            redirectUri: 'https://example.com/cb',
            scopes: ['staging:write'],
            codeChallenge: 'A'.repeat(43),
            codeChallengeMethod: 'S256',
            expiresAtMs: nowMs + 300_000,
            createdAt: new Date(nowMs).toISOString(),
          }),
        );
      expect(
        (await db.collection('oauthAuthCodes').doc(codeHash).get()).data()
          ?.expiresAt,
      ).toBeInstanceOf(Timestamp);

      const tombRef = libRef.collection('tombstones').doc('deleted-1');
      await tombRef.set(
        bookTombstoneConverter.toFirestoreWrite(libId, 'deleted-1', {
          deletedAtMs: nowMs,
          deletedBy: 'u-emu',
        }),
      );
      expect((await tombRef.get()).data()?.expiresAt).toBeInstanceOf(Timestamp);

      const jobRef = libRef.collection('jobs').doc('job-ttl-1');
      await jobRef.set(
        enrichmentJobConverter.toFirestoreWrite(libId, 'job-ttl-1', {
          enrichmentTypes: ['genre'],
          status: 'completed',
          totalBooks: 1,
          completedBooks: 1,
          checkedBooks: 0,
          failedBooks: 0,
          settledBooks: 1,
          taskCounters: {
            totalTasks: 1,
            settledTasks: 1,
            enrichedTasks: 1,
            notApplicableTasks: 0,
            unresolvedTasks: 0,
            failedTasks: 0,
          },
          dagStages: [
            {
              stageIndex: 0,
              kinds: ['genre'],
              status: 'completed',
              totalTasks: 1,
              settledTasks: 1,
              enrichedTasks: 1,
            },
          ],
          lockedBookIds: [],
          overwrite: false,
          startedAt: nowMs,
          completedAt: nowMs,
          updatedAtMs: nowMs,
        }),
      );
      expect((await jobRef.get()).data()?.expiresAt).toBeInstanceOf(Timestamp);
    });

    it('executes transactional lease takeover, zombie worker write fencing, and settledTaskKeys continuation on real Firestore Emulator', async () => {
      const {
        JOB_LEASE_TTL_MS,
        persistJobSnapshotToFirestore,
        tryClaimExpiredRemoteJob,
      } = await import('../services/enrichment-job-coordinator');
      const {globalProviderGovernor} = await import('../services/scheduler');

      const libId = `${runNamespace}_lease_takeover`;
      const jobId = 'job-emu-crash-1';
      const nowMs = Date.now();
      await db.collection('libraries').doc(libId).set({
        name: 'Lease Takeover Emulator Shelf',
        ownerId: 'u-emu',
        bookCount: 2,
      });

      // Worker 1 persists Stage 0 completion, then crashes (leaseExpiresAtMs in the past)
      await persistJobSnapshotToFirestore(
        {
          jobId,
          libraryId: libId,
          status: 'running',
          enrichmentTypes: ['synopsis', 'genre'],
          totalBooks: 2,
          completedBooks: 0,
          checkedBooks: 0,
          failedBooks: 0,
          settledBooks: 0,
          taskCounters: {
            totalTasks: 4,
            settledTasks: 2,
            enrichedTasks: 2,
            notApplicableTasks: 0,
            unresolvedTasks: 0,
            failedTasks: 0,
          },
          dagStages: [
            {
              stageIndex: 0,
              kinds: ['synopsis'],
              status: 'completed',
              totalTasks: 2,
              settledTasks: 2,
              enrichedTasks: 2,
            },
            {
              stageIndex: 1,
              kinds: ['genre'],
              status: 'running',
              totalTasks: 2,
              settledTasks: 0,
              enrichedTasks: 0,
            },
          ],
          lockedBookIds: ['b1', 'b2'],
          backpressure: [],
          overwrite: false,
          leaseOwnerId: 'worker-crashed-1',
          leaseExpiresAtMs: nowMs - 15_000,
          commitSeq: 1,
          stageIndex: 1,
          startedAt: nowMs - 45_000,
          updatedAt: nowMs - 15_000,
          perBookStates: {
            b1: {
              bookId: 'b1',
              stage: 'running',
              locked: true,
              updatedAt: nowMs,
            },
            b2: {
              bookId: 'b2',
              stage: 'running',
              locked: true,
              updatedAt: nowMs,
            },
          },
          providerTelemetry:
            globalProviderGovernor.getTelemetrySummary('BATCH'),
          results: [],
        },
        {
          pendingBookIds: ['b1', 'b2'],
          completedBookIds: [],
          settledTaskKeys: ['b1:synopsis', 'b2:synopsis'],
        },
      );

      // Concurrent takeover race after lease TTL expires: strictly ONE worker wins the transaction!
      const afterLeaseExpiryMs = Date.now() + JOB_LEASE_TTL_MS + 1_000;
      const [claim2, claim3] = await Promise.all([
        tryClaimExpiredRemoteJob(libId, jobId, 'worker-2', afterLeaseExpiryMs),
        tryClaimExpiredRemoteJob(libId, jobId, 'worker-3', afterLeaseExpiryMs),
      ]);
      const winners = [claim2, claim3].filter(Boolean);
      expect(winners).toHaveLength(1);
      const winningOwner = winners[0]!.claimedDoc.leaseOwnerId!;
      expect(['worker-2', 'worker-3']).toContain(winningOwner);
      expect(winners[0]!.settledTaskKeys).toEqual([
        'b1:synopsis',
        'b2:synopsis',
      ]);

      // Zombie write from crashed Worker 1 is fenced by Firestore transaction!
      const fenced = await persistJobSnapshotToFirestore(
        {
          jobId,
          libraryId: libId,
          status: 'failed',
          enrichmentTypes: ['synopsis', 'genre'],
          totalBooks: 2,
          completedBooks: 0,
          checkedBooks: 0,
          failedBooks: 2,
          settledBooks: 2,
          taskCounters: {
            totalTasks: 4,
            settledTasks: 4,
            enrichedTasks: 2,
            notApplicableTasks: 0,
            unresolvedTasks: 0,
            failedTasks: 2,
          },
          dagStages: [],
          lockedBookIds: [],
          backpressure: [],
          overwrite: false,
          commitSeq: 2,
          stageIndex: 1,
          leaseOwnerId: 'worker-crashed-1',
          leaseExpiresAtMs: nowMs + 30_000,
          startedAt: nowMs - 45_000,
          updatedAt: nowMs,
          perBookStates: {},
          providerTelemetry:
            globalProviderGovernor.getTelemetrySummary('BATCH'),
          results: [],
        },
        {verifyLeaseOwnerId: 'worker-crashed-1'},
      );
      expect(fenced.fenced).toBe(true);

      const finalDoc = (
        await db
          .collection('libraries')
          .doc(libId)
          .collection('jobs')
          .doc(jobId)
          .get()
      ).data();
      expect(finalDoc?.leaseOwnerId).toBe(winningOwner);
      expect(finalDoc?.status).toBe('running');
    });

    it('drains 550 books sharing an identical sub-ms Timestamp across the 500-doc syncChanges page boundary with zero drops or loops', async () => {
      const libId = `${runNamespace}_ties`;
      const libRef = db.collection('libraries').doc(libId);
      await libRef.set({
        name: 'Tie Boundary Emulator Shelf',
        ownerId: 'u-emu',
        bookCount: 550,
      });

      const tiedTs = new Timestamp(1_760_000_000, 456_789_000);
      for (let start = 1; start <= 550; start += 250) {
        const batch = db.batch();
        const end = Math.min(550, start + 249);
        for (let i = start; i <= end; i++) {
          const id = `tie_${String(i).padStart(4, '0')}`;
          batch.set(libRef.collection('books').doc(id), {
            id,
            title: `Tied Book ${i}`,
            author: 'Tie Author',
            updatedAt: tiedTs,
          });
        }
        await batch.commit();
      }

      const page1 = await syncChanges('u-emu', libId, {
        sinceUpdatedAtMs: tiedTs.toMillis() - 10_000,
      });
      expect(page1.upsertedBooks).toHaveLength(500);
      expect(page1.hasMore).toBe(true);
      expect(page1.nextCursorDocId).toBe('tie_0500');
      expect(page1.nextCursorSeconds).toBe(1_760_000_000);
      expect(page1.nextCursorNanos).toBe(456_789_000);

      const page2 = await syncChanges('u-emu', libId, {
        sinceUpdatedAtMs: page1.nextCursorMs!,
        exactCursor: true,
        cursorDocId: page1.nextCursorDocId,
        cursorUpdatedAtSeconds: page1.nextCursorSeconds,
        cursorUpdatedAtNanos: page1.nextCursorNanos,
      });
      expect(page2.upsertedBooks).toHaveLength(50);
      expect(page2.hasMore).toBe(false);

      const allIds = new Set([
        ...page1.upsertedBooks.map(b => b.id),
        ...page2.upsertedBooks.map(b => b.id),
      ]);
      expect(allIds.size).toBe(550);
      expect(allIds.has('tie_0501')).toBe(true);
      expect(allIds.has('tie_0550')).toBe(true);
    });

    it('executes (authorKey ASC, addedAt DESC) composite index queries for listBooks(filters.author), mergeAuthorCluster, and write-time preventative author canonicalization', async () => {
      const libId = `${runNamespace}_author_idx`;
      const libRef = db.collection('libraries').doc(libId);
      await libRef.set({
        name: 'Emulator Author Index Shelf',
        ownerId: 'u-emu',
        access: {'emu@example.com': 'owner'},
        collaboratorEmails: ['emu@example.com'],
        bookCount: 3,
      });

      const booksCol = libRef.collection('books');
      await Promise.all([
        booksCol.doc('w1').set({
          id: 'w1',
          title: 'Right Ho, Jeeves',
          author: 'PG Wodehouse',
          authorKey: 'p g wodehouse',
          dedupeKey: 'right ho jeeves::p g wodehouse',
          addedAt: '2026-01-01T00:00:00.000Z',
          updatedAt: Timestamp.fromMillis(1_700_000_001_000),
        }),
        booksCol.doc('w2').set({
          id: 'w2',
          title: 'The Code of the Woosters',
          author: 'P. G. Wodehouse',
          authorKey: 'p g wodehouse',
          dedupeKey: 'the code of the woosters::p g wodehouse',
          bookDetailsMetadata: {hasAuthorBio: true},
          enrichmentStatus: {authorBio: 'completed'},
          addedAt: '2026-02-01T00:00:00.000Z',
          updatedAt: Timestamp.fromMillis(1_700_000_002_000),
        }),
        booksCol.doc('other').set({
          id: 'other',
          title: 'Solaris',
          author: 'Stanisław Lem',
          authorKey: 'stanislaw lem',
          dedupeKey: 'solaris::stanislaw lem',
          addedAt: '2026-03-01T00:00:00.000Z',
          updatedAt: Timestamp.fromMillis(1_700_000_003_000),
        }),
        libRef.collection('bookDetails').doc('w2').set({
          authorBio: 'P. G. Wodehouse was an English comic novelist.',
        }),
      ]);

      // 1. Native `(authorKey ASC, addedAt DESC)` listBooks filter matches variant input "Wodehouse, P.G."
      const authorPage1 = await listBooks('u-emu', libId, {
        filters: {author: 'Wodehouse, P.G.'},
        limit: 1,
      });
      expect(authorPage1.books.map(b => b.id)).toEqual(['w2']);
      expect(authorPage1.nextCursor).toBe('w2');

      const authorPage2 = await listBooks('u-emu', libId, {
        filters: {author: 'Wodehouse, P.G.'},
        limit: 2,
        cursor: authorPage1.nextCursor,
      });
      expect(authorPage2.books.map(b => b.id)).toEqual(['w1']);
      expect(authorPage2.nextCursor).toBeUndefined();

      // 2. Bulk `where('authorKey', 'in', [...]).orderBy('addedAt', 'desc')` inside mergeAuthorCluster
      const mergeRes = await mergeAuthorCluster('u-emu', {
        libraryId: libId,
        canonicalAuthor: 'P. G. Wodehouse',
        variantAuthors: ['PG Wodehouse'],
      });
      expect(mergeRes.updatedBookIds).toContain('w1');
      expect(mergeRes.propagatedAuthorBioCount).toBe(1);
      expect((await booksCol.doc('w1').get()).data()?.author).toBe(
        'P. G. Wodehouse',
      );
      expect(
        (await libRef.collection('bookDetails').doc('w1').get()).data()
          ?.authorBio,
      ).toContain('English comic novelist');

      // 3. Preventative write-time author canonicalization & sibling bio inheritance on real Firestore Emulator
      const created = await createBook('u-emu', {
        libraryId: libId,
        title: 'Joy in the Morning',
        author: 'PG Wodehouse',
        format: 'physical',
      });
      expect(created.book?.author).toBe('P. G. Wodehouse');
      expect(
        (await libRef.collection('bookDetails').doc(created.id).get()).data()
          ?.authorBio,
      ).toContain('English comic novelist');
    });

    it('piggybacks pendingInvites onto getUserLibraries(["owned", "shared"]) without leaking pending shelves into libraries', async () => {
      const {getUserLibraries, upsertCollaborator, acceptLibraryInvite} =
        await import('../services/library');

      const activeSharedId = `${runNamespace}_shared_active`;
      const pendingSharedId = `${runNamespace}_shared_pending`;
      const inviteeEmail = 'invitee@bookish.test';

      await Promise.all([
        db
          .collection('libraries')
          .doc(activeSharedId)
          .set({
            name: 'Accepted Family Shelf',
            ownerId: 'u-owner-1',
            ownerName: 'Ada Owner',
            access: {
              'ada@bookish.test': 'owner',
              [inviteeEmail]: 'viewer',
            },
            collaboratorEmails: ['ada@bookish.test', inviteeEmail],
            collaboratorInvites: {
              [inviteeEmail]: {
                status: 'active',
                invitedAt: '2026-12-01T00:00:00.000Z',
              },
            },
            bookCount: 12,
          }),
        db
          .collection('libraries')
          .doc(pendingSharedId)
          .set({
            name: 'Pending Salon Shelf',
            ownerId: 'u-owner-2',
            ownerName: 'Bertram Host',
            access: {'bertram@bookish.test': 'owner'},
            collaboratorEmails: ['bertram@bookish.test'],
            bookCount: 42,
          }),
      ]);

      await upsertCollaborator(
        'u-owner-2',
        'bertram@bookish.test',
        pendingSharedId,
        inviteeEmail,
        'editor',
        {
          skipAccessCheck: true,
          callerIsAdmin: true,
          callerDisplayName: 'Bertram',
        },
      );

      const initialList = await getUserLibraries(
        'u-invitee-1',
        inviteeEmail,
        ['owned', 'shared'],
        false,
      );
      expect(initialList.libraries.map(l => l.id)).toEqual([activeSharedId]);
      expect(initialList.pendingInvites?.map(l => l.id)).toEqual([
        pendingSharedId,
      ]);

      await acceptLibraryInvite('u-invitee-1', inviteeEmail, pendingSharedId);
      const afterAccept = await getUserLibraries(
        'u-invitee-1',
        inviteeEmail,
        ['owned', 'shared'],
        false,
      );
      expect(afterAccept.libraries.map(l => l.id).sort()).toEqual(
        [activeSharedId, pendingSharedId].sort(),
      );
      expect(afterAccept.pendingInvites).toEqual([]);
    });

    it('enforces atomic one-time Unicode username claims with shared accent-folded reservations', async () => {
      const suffix = runNamespace.replace(/[^a-z0-9]/g, '').slice(-8);
      const userA = `u_handle_a_${suffix}`;
      const userB = `u_handle_b_${suffix}`;
      const userC = `u_handle_c_${suffix}`;
      const accentedHandle = `josé_${suffix}`;
      const plainHandle = `jose_${suffix}`;
      const devanagariHandle = `निखिल_${suffix}`;

      // Concurrent race between accented and unaccented forms sharing the same reservation key
      const [resA, resB] = await Promise.allSettled([
        claimUsername({
          uid: userA,
          email: `${userA}@bookish.test`,
          displayName: 'José Reader',
          username: accentedHandle,
        }),
        claimUsername({
          uid: userB,
          email: `${userB}@bookish.test`,
          displayName: 'Jose Reader',
          username: plainHandle,
        }),
      ]);

      const fulfilled = [resA, resB].filter(r => r.status === 'fulfilled');
      const rejected = [resA, resB].filter(r => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const winnerUid = resA.status === 'fulfilled' ? userA : userB;
      const winnerExpectedHandle =
        resA.status === 'fulfilled' ? accentedHandle : plainHandle;

      // Availability now reports taken for both accented and plain variants
      const availAccented = await checkUsernameAvailability(accentedHandle);
      const availPlain = await checkUsernameAvailability(plainHandle);
      expect(availAccented.available).toBe(false);
      expect(availPlain.available).toBe(false);

      // Winner cannot change their claimed username (one-time immutability)
      await expect(
        claimUsername({
          uid: winnerUid,
          username: `other_${suffix}`,
        }),
      ).rejects.toMatchObject({code: 'PRECONDITION_FAILED'});

      // Persisted profile reflects claimed handle & accent-folded key
      const winnerProfile = await getUserProfile(winnerUid);
      expect(winnerProfile?.username).toBe(winnerExpectedHandle);
      expect(winnerProfile?.usernameKey).toBe(plainHandle);

      // Non-Latin Unicode (Devanagari) persists cleanly as a Firestore /usernames doc ID
      const devanagariRes = await claimUsername({
        uid: userC,
        email: `${userC}@bookish.test`,
        username: devanagariHandle,
      });
      expect(devanagariRes.username).toBe(devanagariHandle);
      expect(devanagariRes.usernameKey).toBe(devanagariHandle);
      const devProfile = await getUserProfile(userC);
      expect(devProfile?.username).toBe(devanagariHandle);
    });

    it('enforces real Firestore transactional LWW, idempotent clientMutationId, deleted-book NOT_FOUND, and syncChanges visibility for late-arriving offline replays', async () => {
      const libId = `${runNamespace}_offline_lww`;
      const uid = `u_lww_${runNamespace}`;
      const email = `${uid}@bookish.test`;
      await db
        .collection('libraries')
        .doc(libId)
        .set({
          name: 'Offline Sync Library',
          ownerId: uid,
          access: {[email]: 'owner'},
          collaboratorEmails: [email],
          bookCount: 1,
        });
      await db
        .collection('libraries')
        .doc(libId)
        .collection('books')
        .doc('book-1')
        .set({
          id: 'book-1',
          title: 'Piranesi',
          author: 'Susanna Clarke',
          addedAt: '2026-01-01T00:00:00.000Z',
          updatedAt: Timestamp.fromMillis(Date.now() - 120_000),
        });

      const syncCursorBeforeReplayMs = Date.now() - 2_000;
      const tOffline = new Date(Date.now() - 45_000).toISOString();
      const tNewer = new Date(Date.now() - 5_000).toISOString();

      // Late-arriving offline mutation with past clientUpdatedAt still gets serverTimestamp() updatedAt
      // so another device calling syncChanges sees it immediately!
      const appliedOffline = await updateBookStatus(
        uid,
        libId,
        'book-1',
        'reading',
        {
          skipAccessCheck: true,
          clientMutationId: 'emu-mut-1',
          clientUpdatedAt: tOffline,
          startedAt: tOffline,
        },
      );
      expect(appliedOffline.applied).toBe(true);
      expect(appliedOffline.status).toBe('reading');

      const syncDelta = await syncChanges(uid, libId, {
        sinceUpdatedAtMs: syncCursorBeforeReplayMs,
        exactCursor: true,
      });
      expect(syncDelta.readingStates[`book:${libId}:book-1`]?.status).toBe(
        'reading',
      );

      // Idempotent duplicate replay returns deduplicated: true
      const dupReplay = await updateBookStatus(
        uid,
        libId,
        'book-1',
        'reading',
        {
          skipAccessCheck: true,
          clientMutationId: 'emu-mut-1',
          clientUpdatedAt: tOffline,
        },
      );
      expect(dupReplay.applied).toBe(true);
      expect(dupReplay.deduplicated).toBe(true);

      // Newer write wins; stale offline write after it is superseded
      await updateBookStatus(uid, libId, 'book-1', 'finished', {
        skipAccessCheck: true,
        clientMutationId: 'emu-mut-2',
        clientUpdatedAt: tNewer,
      });
      const staleReplay = await updateBookStatus(
        uid,
        libId,
        'book-1',
        'want_to_read',
        {
          skipAccessCheck: true,
          clientMutationId: 'emu-mut-stale',
          clientUpdatedAt: tOffline,
        },
      );
      expect(staleReplay.applied).toBe(false);
      expect(staleReplay.conflictOutcome).toBe('superseded');
      expect(staleReplay.status).toBe('finished');

      // Deleted book throws NOT_FOUND and writes zero orphan reviews
      await expect(
        addReview(
          uid,
          email,
          'Ada',
          libId,
          'missing-book',
          {rating: 5, text: 'Must not orphan'},
          {
            skipAccessCheck: true,
            clientMutationId: 'emu-rev-orphan',
            clientUpdatedAt: tNewer,
          },
        ),
      ).rejects.toMatchObject({code: 'NOT_FOUND'});

      const orphanReviewSnap = await db
        .collection('libraries')
        .doc(libId)
        .collection('books')
        .doc('missing-book')
        .collection('reviews')
        .doc(uid)
        .get();
      expect(orphanReviewSnap.exists).toBe(false);
    });
  },
);
