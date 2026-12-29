// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {computeAuthorCanonicalKey} from '../../../lib/authorNormalization';
import {computeBookDedupeKey} from '../../../lib/catalogNormalization';
import {
  buildValidStoredBookDetailsFixture,
  buildValidStoredBookFixture,
  buildValidStoredLibraryFixture,
  buildValidStoredReviewFixture,
} from '../../../schemas/schemaCompliance';
import type {StoredBookDoc} from '../../../types';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';
import {createBook} from '../book';
import * as firebaseAdmin from '../firebaseAdmin';
import * as geminiModule from '../gemini';
import {libraryMetadataCache} from '../library';
import {detectAuthorClusters} from './authorClusterEngine';
import {detectBookClusters} from './bookClusterEngine';
import {
  batchResolveDuplicatesWithProgress,
  dismissDuplicateCluster,
  mergeAuthorCluster,
  mergeBookCluster,
  resolveDuplicateCluster,
  scanLibraryDuplicatesWithProgress,
  type ScanStreamEvent,
  undoDismissDuplicateCluster,
} from './index';

function buildBookNoIsbn(overrides: Partial<StoredBookDoc>): StoredBookDoc {
  return buildValidStoredBookFixture({
    isbn: undefined,
    cleanIsbn: undefined,
    ...overrides,
  });
}

describe('Unified Server-Side Author & Book Deduplication Engine', () => {
  let fake: FakeFirestore;
  let db: FirebaseFirestore.Firestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    const created = createFakeFirestore();
    fake = created.fake;
    db = created.db;
    libraryMetadataCache.clear();
    vi.spyOn(firebaseAdmin, 'getAdminDb').mockReturnValue(db);
  });

  describe('detectAuthorClusters & detectBookClusters anti-false-positive invariants', () => {
    it('clusters Wodehouse / Lem / Le Guin variants, synthesizes spaced dotted initials when absent, and blocks false-positive bridges', () => {
      const books = [
        buildBookNoIsbn({
          id: 'w1',
          title: 'Right Ho, Jeeves',
          author: 'PG Wodehouse',
          bookDetailsMetadata: {hasAuthorBio: true},
        }),
        buildBookNoIsbn({
          id: 'w2',
          title: 'The Code of the Woosters',
          author: 'P. G. Wodehouse',
        }),
        buildBookNoIsbn({
          id: 'w3',
          title: 'Carry On, Jeeves',
          author: 'Wodehouse, P. G.',
        }),
        buildBookNoIsbn({
          id: 'l1',
          title: 'Solaris',
          author: 'Stanislaw Lem',
        }),
        buildBookNoIsbn({
          id: 'l2',
          title: 'The Cyberiad',
          author: 'Stanisław Lem',
        }),
        // Anti-bridging triad: "J. Smith" could match John or Jane individually,
        // but complete-linkage prevents merging John Smith and Jane Smith together!
        buildBookNoIsbn({
          id: 's1',
          title: 'History A',
          author: 'John Smith',
        }),
        buildBookNoIsbn({
          id: 's2',
          title: 'History B',
          author: 'Jane Smith',
        }),
        buildBookNoIsbn({
          id: 's3',
          title: 'History C',
          author: 'J. Smith',
        }),
        // Shared surname with distinct given names & co-author pairs must never merge
        buildBookNoIsbn({
          id: 'k1',
          title: 'The Shining',
          author: 'Stephen King',
        }),
        buildBookNoIsbn({
          id: 'k2',
          title: 'Sleeping Beauties',
          author: 'Stephen King & Owen King',
        }),
      ];

      const detected = detectAuthorClusters({
        books,
        allowedAuthorSets: [],
      });

      const allAuthorClusters = [
        ...detected.deterministicClusters,
        ...detected.ambiguousClustersForAi,
      ];

      const wodehouse = allAuthorClusters.find(c =>
        c.candidates.some(cand => cand.rawName === 'PG Wodehouse'),
      );
      expect(wodehouse).toBeDefined();
      expect(wodehouse?.recommendedCanonical).toBe('P. G. Wodehouse');
      expect(wodehouse?.willPropagateAuthorBio).toBe(true);
      expect(wodehouse?.bioRecipientCount).toBe(2);
      expect(wodehouse?.totalBooks).toBe(3);

      const lem = allAuthorClusters.find(c =>
        c.candidates.some(cand => cand.rawName === 'Stanislaw Lem'),
      );
      expect(lem).toBeDefined();
      expect(lem?.recommendedCanonical).toBe('Stanisław Lem');

      // Ensure John Smith and Jane Smith never end up in the same cluster
      for (const cluster of allAuthorClusters) {
        const names = cluster.candidates.map(c => c.rawName);
        expect(
          names.includes('John Smith') && names.includes('Jane Smith'),
        ).toBe(false);
        expect(
          names.includes('Stephen King') &&
            names.includes('Stephen King & Owen King'),
        ).toBe(false);
      }

      // When only "PG Wodehouse" and "P G Wodehouse" exist, synthesizes "P. G. Wodehouse"
      const synthOnly = detectAuthorClusters({
        books: [
          buildBookNoIsbn({
            id: 'sw1',
            title: 'Psmith, Journalist',
            author: 'PG Wodehouse',
          }),
          buildBookNoIsbn({
            id: 'sw2',
            title: 'Leave It to Psmith',
            author: 'P G Wodehouse',
          }),
        ],
        allowedAuthorSets: [],
      });
      expect(synthOnly.deterministicClusters[0]?.recommendedCanonical).toBe(
        'P. G. Wodehouse',
      );
      expect(
        synthOnly.deterministicClusters[0]?.candidates.some(
          c => c.isSynthesized && c.rawName === 'P. G. Wodehouse',
        ),
      ).toBe(true);
    });

    it('vetoes Jeeves Omnibus #2..#5, Box Sets, and Study Guides while tagging cross-format duplicates', () => {
      const books = [
        buildBookNoIsbn({
          id: 'jo2',
          title: 'Jeeves Omnibus #2',
          author: 'P. G. Wodehouse',
        }),
        buildBookNoIsbn({
          id: 'jo3',
          title: 'Jeeves Omnibus #3',
          author: 'P. G. Wodehouse',
        }),
        buildBookNoIsbn({
          id: 'jo4',
          title: 'Jeeves Omnibus #4',
          author: 'P. G. Wodehouse',
        }),
        buildBookNoIsbn({
          id: 'jo5',
          title: 'Jeeves Omnibus #5',
          author: 'PG Wodehouse',
        }),
        buildBookNoIsbn({
          id: 'dune-1',
          title: 'Dune',
          author: 'Frank Herbert',
          format: 'physical',
        }),
        buildBookNoIsbn({
          id: 'dune-box',
          title: 'Dune 3-Book Box Set',
          author: 'Frank Herbert',
          format: 'physical',
        }),
        buildBookNoIsbn({
          id: 'dune-guide',
          title: 'Study Guide: Dune',
          author: 'Frank Herbert',
          format: 'physical',
        }),
        buildValidStoredBookFixture({
          id: 'pir-phys',
          title: 'Piranesi',
          author: 'Susanna Clarke',
          isbn: '9781635575637',
          cleanIsbn: '9781635575637',
          format: 'physical',
        }),
        buildValidStoredBookFixture({
          id: 'pir-dig',
          title: 'Piranesi',
          author: 'Susanna Clarke',
          isbn: '9781635575637',
          cleanIsbn: '9781635575637',
          format: 'digital',
        }),
      ];

      const detected = detectBookClusters({
        books,
        allowedBookSets: [],
      });
      const allBookClusters = [
        ...detected.deterministicClusters,
        ...detected.ambiguousClustersForAi,
      ];

      // Zero Jeeves Omnibus #2..#5 or Box Set / Study Guide false positives
      expect(allBookClusters).toHaveLength(1);
      expect(allBookClusters[0]?.candidates.map(c => c.id).sort()).toEqual([
        'pir-dig',
        'pir-phys',
      ]);
      expect(allBookClusters[0]?.isCrossFormat).toBe(true);
      expect(allBookClusters[0]?.isAutoResolvable).toBe(false);
    });
  });

  describe('Progressive SSE Scan, Warm Cache Bypass, Adjudication Ledger Memoization & Single-Flight Fan-Out', () => {
    it('streams deterministic clusters before AI ticks, bypasses cold scan on warm cache, memoizes AI verdicts when 1 book is added, and coalesces concurrent scans', async () => {
      fake.seedDoc(
        'libraries/lib-prog',
        buildValidStoredLibraryFixture({
          id: 'lib-prog',
          name: 'Sterling Place',
          ownerId: 'u-1',
          bookCount: 4,
          updatedAt: '2026-12-28T10:00:00.000Z',
        }),
      );

      // Deterministic author cluster ("PG Wodehouse" + "P. G. Wodehouse")
      fake.seedDoc(
        'libraries/lib-prog/books/b1',
        buildBookNoIsbn({
          id: 'b1',
          title: 'Right Ho, Jeeves',
          author: 'PG Wodehouse',
        }),
      );
      fake.seedDoc(
        'libraries/lib-prog/books/b2',
        buildBookNoIsbn({
          id: 'b2',
          title: 'The Inimitable Jeeves',
          author: 'P. G. Wodehouse',
        }),
      );

      // Fuzzy borderline book pair without shared ISBN (triggers AI adjudication)
      fake.seedDoc(
        'libraries/lib-prog/books/b3',
        buildBookNoIsbn({
          id: 'b3',
          title: 'Meditations on First Philosophy',
          author: 'René Descartes',
        }),
      );
      fake.seedDoc(
        'libraries/lib-prog/books/b4',
        buildBookNoIsbn({
          id: 'b4',
          title: 'Meditations on First Philosophy in Which are Demonstrated',
          author: 'René Descartes',
        }),
      );

      vi.spyOn(
        geminiModule.geminiDecisionProvider,
        'isAvailable',
      ).mockReturnValue(true);

      const adjudicateSpy = vi
        .spyOn(geminiModule, 'adjudicateDeduplicationClusters')
        .mockImplementation(async (clusters, options) => {
          await new Promise<void>(resolve => {
            setTimeout(resolve, 15);
          });
          const results = clusters.map(c => ({
            clusterSignature: c.clusterSignature,
            kind: c.kind,
            isDuplicate: true,
            calibratedConfidence: 91,
            preferredWinner: c.kind === 'book' ? 'b3' : undefined,
          }));
          options?.onSubBatchProgress?.({
            verifiedCount: results.length,
            totalCount: results.length,
            batchResults: results,
          });
          return results;
        });

      const eventsA: ScanStreamEvent[] = [];
      const eventsB: ScanStreamEvent[] = [];

      // 1. Concurrent cold scans coalesce into a single execution (single-flight fan-out)
      const [reportA, reportB] = await Promise.all([
        scanLibraryDuplicatesWithProgress({
          userId: 'u-1',
          libraryId: 'lib-prog',
          allowAiAdjudication: true,
          onEvent: evt => eventsA.push(evt),
        }),
        scanLibraryDuplicatesWithProgress({
          userId: 'u-1',
          libraryId: 'lib-prog',
          allowAiAdjudication: true,
          onEvent: evt => eventsB.push(evt),
        }),
      ]);

      expect(reportA.clusters).toHaveLength(2);
      expect(reportB.clusters).toHaveLength(2);
      expect(adjudicateSpy).toHaveBeenCalledTimes(1);

      // Verify exact progressive event sequence
      const eventTypes = eventsA.map(e => e.type);
      expect(eventTypes[0]).toBe('scan:stage');
      expect(eventTypes).toContain('scan:deterministic_ready');
      expect(eventTypes).toContain('scan:ai_progress');
      expect(eventTypes[eventTypes.length - 1]).toBe('scan:complete');

      const detEvent = eventsA.find(e => e.type === 'scan:deterministic_ready');
      expect(detEvent?.type === 'scan:deterministic_ready').toBe(true);
      if (detEvent?.type === 'scan:deterministic_ready') {
        expect(detEvent.payload.clusters).toHaveLength(1);
        expect(detEvent.payload.clusters[0]?.kind).toBe('author');
        expect(detEvent.payload.pendingAiCount).toBe(1);
      }

      // 2. Warm scan hits `/libraries/lib-prog/computed/duplicates` directly (single scan:complete frame, fromCache: true)
      const warmEvents: ScanStreamEvent[] = [];
      const warmReport = await scanLibraryDuplicatesWithProgress({
        userId: 'u-1',
        libraryId: 'lib-prog',
        allowAiAdjudication: true,
        onEvent: evt => warmEvents.push(evt),
      });
      expect(warmEvents).toHaveLength(1);
      expect(warmEvents[0]?.type).toBe('scan:complete');
      if (warmEvents[0]?.type === 'scan:complete') {
        expect(warmEvents[0].payload.fromCache).toBe(true);
      }
      expect(warmReport.clusters).toHaveLength(2);
      expect(adjudicateSpy).toHaveBeenCalledTimes(1);

      // 3. Adding 1 unrelated book invalidates catalogFingerprint, re-scans, and reuses memoized adjudicationLedger (0 new Gemini calls!)
      fake.seedDoc(
        'libraries/lib-prog',
        buildValidStoredLibraryFixture({
          id: 'lib-prog',
          name: 'Sterling Place',
          ownerId: 'u-1',
          bookCount: 5,
          updatedAt: '2026-12-28T11:00:00.000Z',
        }),
      );
      fake.seedDoc(
        'libraries/lib-prog/books/b5',
        buildBookNoIsbn({
          id: 'b5',
          title: 'Invisible Cities',
          author: 'Italo Calvino',
        }),
      );

      const postAddReport = await scanLibraryDuplicatesWithProgress({
        userId: 'u-1',
        libraryId: 'lib-prog',
        allowAiAdjudication: true,
      });
      expect(postAddReport.clusters).toHaveLength(2);
      expect(adjudicateSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('mergeAuthorCluster, >140-book batch fallback & write-time preventative author canonicalization', () => {
    it('atomically canonicalizes author spellings, propagates donor authorBio, updates heroConfig.featured & readingStates, and canonicalizes future createBook writes', async () => {
      fake.seedDoc(
        'libraries/lib-auth',
        buildValidStoredLibraryFixture({
          id: 'lib-auth',
          name: 'Wodehouse Archive',
          ownerId: 'u-1',
          bookCount: 2,
          heroConfig: {
            style: 'cover_mosaic',
            seed: 1,
            source: 'rendered',
            renderedAt: '2026-12-28T00:00:00.000Z',
            renditions: {
              panorama: 'https://storage.googleapis.com/demo/p.webp',
              standard: 'https://storage.googleapis.com/demo/s.webp',
              compact: 'https://storage.googleapis.com/demo/c.webp',
            },
            placeholder: {
              color: '#2c2520',
              lqip: 'data:image/webp;base64,UklGRg==',
            },
            featured: [
              {
                bookId: 'b-pg',
                title: 'Carry On, Jeeves',
                author: 'PG Wodehouse',
                coverUrl: 'https://example.com/jeeves.jpg',
              },
            ],
          },
        }),
      );

      fake.seedDoc(
        'libraries/lib-auth/books/b-pg',
        buildBookNoIsbn({
          id: 'b-pg',
          title: 'Carry On, Jeeves',
          author: 'PG Wodehouse',
          authorKey: computeAuthorCanonicalKey('PG Wodehouse'),
          dedupeKey: computeBookDedupeKey('Carry On, Jeeves', 'PG Wodehouse'),
          missingFlags: ['authorBio'],
          addedAt: '2026-12-01T00:00:00.000Z',
        }),
      );
      fake.seedDoc(
        'libraries/lib-auth/books/b-canon',
        buildBookNoIsbn({
          id: 'b-canon',
          title: 'Heavy Weather',
          author: 'P. G. Wodehouse',
          authorKey: computeAuthorCanonicalKey('P. G. Wodehouse'),
          dedupeKey: computeBookDedupeKey('Heavy Weather', 'P. G. Wodehouse'),
          bookDetailsMetadata: {hasAuthorBio: true},
          enrichmentStatus: {authorBio: 'completed'},
          addedAt: '2026-12-02T00:00:00.000Z',
        }),
      );
      fake.seedDoc(
        'libraries/lib-auth/bookDetails/b-canon',
        buildValidStoredBookDetailsFixture({
          authorBio:
            'Sir Pelham Grenville Wodehouse was an English humorist and creator of Jeeves.',
        }),
      );
      fake.seedDoc('users/u-1/readingStates/book:lib-auth:b-pg', {
        id: 'book:lib-auth:b-pg',
        userId: 'u-1',
        keyType: 'book',
        libraryId: 'lib-auth',
        bookId: 'b-pg',
        status: 'reading',
        bookSnapshot: {
          title: 'Carry On, Jeeves',
          author: 'PG Wodehouse',
        },
        updatedAt: '2026-12-01T00:00:00.000Z',
      });

      const merged = await mergeAuthorCluster('u-1', {
        libraryId: 'lib-auth',
        canonicalAuthor: 'P. G. Wodehouse',
        variantAuthors: ['PG Wodehouse'],
        bookIds: ['b-pg', 'b-canon'],
      });

      expect(merged.canonicalAuthor).toBe('P. G. Wodehouse');
      expect(merged.updatedBookIds).toContain('b-pg');
      expect(merged.propagatedAuthorBioCount).toBe(1);

      const updatedPg = fake.inspectDoc('libraries/lib-auth/books/b-pg');
      expect(updatedPg?.author).toBe('P. G. Wodehouse');
      expect(updatedPg?.authorKey).toBe('p g wodehouse');
      expect(
        (updatedPg?.bookDetailsMetadata as {hasAuthorBio?: boolean})
          ?.hasAuthorBio,
      ).toBe(true);
      expect(updatedPg?.missingFlags).not.toContain('authorBio');

      const propagatedDetail = fake.inspectDoc(
        'libraries/lib-auth/bookDetails/b-pg',
      );
      expect(propagatedDetail?.authorBio).toContain(
        'Sir Pelham Grenville Wodehouse',
      );

      const updatedLib = fake.inspectDoc('libraries/lib-auth');
      const heroFeatured = (
        updatedLib?.heroConfig as {featured?: Array<{author?: string}>}
      )?.featured;
      expect(heroFeatured?.[0]?.author).toBe('P. G. Wodehouse');

      const updatedState = fake.inspectDoc(
        'users/u-1/readingStates/book:lib-auth:b-pg',
      );
      expect((updatedState?.bookSnapshot as {author?: string})?.author).toBe(
        'P. G. Wodehouse',
      );

      // Preventative write-time canonicalization on createBook:
      // Adding a new book with external metadata "Wodehouse, P.G." automatically adopts "P. G. Wodehouse" and inherits authorBio!
      const created = await createBook('u-1', {
        libraryId: 'lib-auth',
        title: 'Summer Lightning',
        author: 'Wodehouse, P.G.',
        format: 'physical',
      });
      expect(created.book?.author).toBe('P. G. Wodehouse');
      expect(
        fake.inspectDoc(`libraries/lib-auth/bookDetails/${created.id}`)
          ?.authorBio,
      ).toContain('Sir Pelham Grenville Wodehouse');
    });

    it('falls back to chunked WriteBatches cleanly when merging >140 books for a prolific author', async () => {
      fake.seedDoc(
        'libraries/lib-prolific',
        buildValidStoredLibraryFixture({
          id: 'lib-prolific',
          name: 'Prolific Shelf',
          ownerId: 'u-1',
          bookCount: 150,
        }),
      );

      const bookIds: string[] = [];
      for (let i = 1; i <= 150; i++) {
        const id = `bk_${i}`;
        bookIds.push(id);
        fake.seedDoc(
          `libraries/lib-prolific/books/${id}`,
          buildBookNoIsbn({
            id,
            title: `Story ${i}`,
            author: i === 1 ? 'Isaac Asimov' : 'Asimov, Isaac',
            authorKey: 'isaac asimov',
          }),
        );
      }

      const res = await mergeAuthorCluster('u-1', {
        libraryId: 'lib-prolific',
        canonicalAuthor: 'Isaac Asimov',
        variantAuthors: ['Asimov, Isaac'],
        bookIds,
      });

      expect(res.updatedBookIds).toHaveLength(149);
      expect(
        fake.inspectDoc('libraries/lib-prolific/books/bk_150')?.author,
      ).toBe('Isaac Asimov');
    });
  });

  describe('mergeBookCluster zero-loss coalescing, reading-status precedence, dismiss & undo, and batch resolution', () => {
    it('coalesces 100% of core + bookDetails fields and enforces finished > reading > abandoned > want_to_read precedence', async () => {
      fake.seedDoc(
        'libraries/lib-book',
        buildValidStoredLibraryFixture({
          id: 'lib-book',
          name: 'Edition Merge Shelf',
          ownerId: 'u-1',
          bookCount: 2,
        }),
      );

      // Survivor has cover + title, but lacks pageCount, geoMetadata, temporalMetadata, synopsis, authorBio, embedding
      fake.seedDoc(
        'libraries/lib-book/books/surv',
        buildBookNoIsbn({
          id: 'surv',
          title: 'The Left Hand of Darkness',
          author: 'Ursula K. Le Guin',
          coverUrl: 'https://example.com/lhod.jpg',
          pageCount: undefined,
          geoMetadata: undefined,
          temporalMetadata: undefined,
        }),
      );

      // Duplicate has pageCount, geoMetadata, temporalMetadata, synopsis, authorBio, embedding, clusterCoordinates, and a social review
      fake.seedDoc(
        'libraries/lib-book/books/dup',
        buildValidStoredBookFixture({
          id: 'dup',
          title: 'Left Hand of Darkness',
          author: 'Ursula K. Le Guin',
          isbn: '9780441478125',
          cleanIsbn: '9780441478125',
          pageCount: 304,
          primaryGenre: 'Science Fiction',
          subgenres: ['Speculative Fiction'],
          series: 'Hainish Cycle #4',
          geoMetadata: {
            isNonEarth: true,
            countries: [],
            lastSyncedAt: '2026-12-01T00:00:00.000Z',
          },
          temporalMetadata: {
            eraName: 'Far Future',
            startYear: 4870,
            endYear: 4871,
            rationale: 'Ekumenical calendar year 1490-97.',
            lastSyncedAt: '2026-12-01T00:00:00.000Z',
          },
          enrichmentStatus: {
            geo: 'completed',
            temporal: 'completed',
            synopsis: 'completed',
            authorBio: 'completed',
            embedding: 'completed',
          },
        }),
      );
      fake.seedDoc(
        'libraries/lib-book/bookDetails/dup',
        buildValidStoredBookDetailsFixture({
          synopsis: 'Genly Ai is sent as an envoy to the winter planet Gethen.',
          authorBio: 'Ursula K. Le Guin was an American author.',
          embedding: [0.12, 0.34, 0.56],
          clusterCoordinates: {x: 14.2, y: -8.5},
        }),
      );
      fake.seedDoc(
        'libraries/lib-book/books/dup/reviews/u-2',
        buildValidStoredReviewFixture({
          id: 'u-2',
          userId: 'u-2',
          userName: 'Collaborator',
          rating: 5,
          text: 'Masterpiece of anthropological SF.',
        }),
      );

      // Survivor has want_to_read; duplicate has finished + rating 5 -> merged state MUST keep finished!
      fake.seedDoc('users/u-1/readingStates/book:lib-book:surv', {
        id: 'book:lib-book:surv',
        userId: 'u-1',
        keyType: 'book',
        libraryId: 'lib-book',
        bookId: 'surv',
        status: 'want_to_read',
        startedAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      });
      fake.seedDoc('users/u-1/readingStates/book:lib-book:dup', {
        id: 'book:lib-book:dup',
        userId: 'u-1',
        keyType: 'book',
        libraryId: 'lib-book',
        bookId: 'dup',
        status: 'finished',
        rating: 5,
        reviewText: 'Unforgettable journey across the Gobrin Ice.',
        finishedAt: '2026-12-10T00:00:00.000Z',
        updatedAt: '2026-12-10T00:00:00.000Z',
      });

      const res = await mergeBookCluster('u-1', {
        libraryId: 'lib-book',
        survivorBookId: 'surv',
        duplicateBookIds: ['dup'],
      });

      expect(res.deletedCount).toBe(1);
      expect(fake.inspectDoc('libraries/lib-book/books/dup')).toBeUndefined();
      expect(
        fake.inspectDoc('libraries/lib-book/tombstones/dup'),
      ).toBeDefined();
      expect(fake.inspectDoc('libraries/lib-book')?.bookCount).toBe(1);

      const survCore = fake.inspectDoc('libraries/lib-book/books/surv');
      expect(survCore?.pageCount).toBe(304);
      expect(survCore?.geoMetadata).toBeDefined();
      expect(survCore?.temporalMetadata).toBeDefined();

      const survHeavy = fake.inspectDoc('libraries/lib-book/bookDetails/surv');
      expect(survHeavy?.synopsis).toContain('Genly Ai');
      expect(survHeavy?.authorBio).toContain('Ursula K. Le Guin');
      expect(survHeavy?.embedding).toEqual([0.12, 0.34, 0.56]);
      expect(survHeavy?.clusterCoordinates).toEqual({x: 14.2, y: -8.5});

      const migratedReview = fake.inspectDoc(
        'libraries/lib-book/books/surv/reviews/u-2',
      );
      expect(migratedReview?.text).toContain('anthropological SF');

      // Because coalescing backfilled `cleanIsbn: '9780441478125'` onto `surv`, verify the canonical state key!
      const survState = fake.inspectDoc(
        'users/u-1/readingStates/book:lib-book:surv',
      );
      expect(survState?.status).toBe('finished');
      expect(survState?.rating).toBe(5);
      expect(survState?.startedAt).toBe('2026-11-01T00:00:00.000Z');
      expect(survState?.finishedAt).toBe('2026-12-10T00:00:00.000Z');
      expect(
        fake.inspectDoc('users/u-1/readingStates/book:lib-book:dup'),
      ).toBeUndefined();
    });

    it('preserves manual readMarker over bulk when merging duplicate books and retains bulk + finishedAt=null for bulk-only merges', async () => {
      fake.seedDoc(
        'libraries/lib-rm',
        buildValidStoredLibraryFixture({
          id: 'lib-rm',
          name: 'Marker Merge Shelf',
          ownerId: 'u-1',
          bookCount: 4,
        }),
      );
      fake.seedDoc(
        'libraries/lib-rm/books/b1',
        buildBookNoIsbn({id: 'b1', title: 'Dune', author: 'Frank Herbert'}),
      );
      fake.seedDoc(
        'libraries/lib-rm/books/b2',
        buildBookNoIsbn({id: 'b2', title: 'Dune', author: 'Frank Herbert'}),
      );
      fake.seedDoc('users/u-1/readingStates/book:lib-rm:b1', {
        id: 'book:lib-rm:b1',
        userId: 'u-1',
        keyType: 'book',
        bookId: 'b1',
        libraryId: 'lib-rm',
        status: 'finished',
        readMarker: 'bulk',
        finishedAt: null,
      });
      fake.seedDoc('users/u-1/readingStates/book:lib-rm:b2', {
        id: 'book:lib-rm:b2',
        userId: 'u-1',
        keyType: 'book',
        bookId: 'b2',
        libraryId: 'lib-rm',
        status: 'finished',
        readMarker: 'manual',
        finishedAt: '2026-04-02T00:00:00.000Z',
      });

      await mergeBookCluster('u-1', {
        libraryId: 'lib-rm',
        survivorBookId: 'b1',
        duplicateBookIds: ['b2'],
      });
      const mergedManual = fake.inspectDoc(
        'users/u-1/readingStates/book:lib-rm:b1',
      );
      expect(mergedManual?.readMarker).toBe('manual');
      expect(mergedManual?.finishedAt).toBe('2026-04-02T00:00:00.000Z');

      // Now merge two bulk-only finished copies -> must remain bulk with finishedAt: null
      fake.seedDoc(
        'libraries/lib-rm/books/b3',
        buildBookNoIsbn({
          id: 'b3',
          title: 'Piranesi',
          author: 'Susanna Clarke',
        }),
      );
      fake.seedDoc(
        'libraries/lib-rm/books/b4',
        buildBookNoIsbn({
          id: 'b4',
          title: 'Piranesi',
          author: 'Susanna Clarke',
        }),
      );
      fake.seedDoc('users/u-1/readingStates/book:lib-rm:b3', {
        id: 'book:lib-rm:b3',
        userId: 'u-1',
        keyType: 'book',
        bookId: 'b3',
        libraryId: 'lib-rm',
        status: 'finished',
        readMarker: 'bulk',
        finishedAt: null,
      });
      fake.seedDoc('users/u-1/readingStates/book:lib-rm:b4', {
        id: 'book:lib-rm:b4',
        userId: 'u-1',
        keyType: 'book',
        bookId: 'b4',
        libraryId: 'lib-rm',
        status: 'finished',
        readMarker: 'bulk',
        finishedAt: null,
      });

      await mergeBookCluster('u-1', {
        libraryId: 'lib-rm',
        survivorBookId: 'b3',
        duplicateBookIds: ['b4'],
      });
      const mergedBulk = fake.inspectDoc(
        'users/u-1/readingStates/book:lib-rm:b3',
      );
      expect(mergedBulk?.readMarker).toBe('bulk');
      expect(mergedBulk?.finishedAt).toBeNull();
    });

    it('supports dismiss + undoDismiss for both Author and Book clusters and streams batchResolveDuplicatesWithProgress', async () => {
      fake.seedDoc(
        'libraries/lib-flow',
        buildValidStoredLibraryFixture({
          id: 'lib-flow',
          name: 'Flow Shelf',
          ownerId: 'u-1',
          bookCount: 4,
        }),
      );
      fake.seedDoc(
        'libraries/lib-flow/books/a1',
        buildBookNoIsbn({
          id: 'a1',
          title: 'Blandings Castle',
          author: 'PG Wodehouse',
        }),
      );
      fake.seedDoc(
        'libraries/lib-flow/books/a2',
        buildBookNoIsbn({
          id: 'a2',
          title: 'Uncle Fred in the Springtime',
          author: 'P. G. Wodehouse',
        }),
      );
      fake.seedDoc(
        'libraries/lib-flow/books/d1',
        buildValidStoredBookFixture({
          id: 'd1',
          title: 'Solaris',
          author: 'Stanisław Lem',
          isbn: '9780156027601',
          cleanIsbn: '9780156027601',
        }),
      );
      fake.seedDoc(
        'libraries/lib-flow/books/d2',
        buildValidStoredBookFixture({
          id: 'd2',
          title: 'Solaris',
          author: 'Stanisław Lem',
          isbn: '9780156027601',
          cleanIsbn: '9780156027601',
        }),
      );

      // 1. Dismiss Author cluster -> disappears from report
      const dismissed = await dismissDuplicateCluster({
        userId: 'u-1',
        allowAiAdjudication: false,
        input: {
          libraryId: 'lib-flow',
          kind: 'author',
          authorVariants: ['PG Wodehouse', 'P. G. Wodehouse'],
        },
      });
      expect(dismissed.report.clusters.some(c => c.kind === 'author')).toBe(
        false,
      );
      expect(dismissed.report.clusters).toHaveLength(1);

      // 2. Undo dismiss -> Author cluster returns immediately
      const restored = await undoDismissDuplicateCluster({
        userId: 'u-1',
        allowAiAdjudication: false,
        libraryId: 'lib-flow',
        allowedId: dismissed.allowedId,
      });
      expect(restored.report.clusters).toHaveLength(2);

      // 3. Batch resolve both clusters with live progress events
      const progressTicks: number[] = [];
      const batchRes = await batchResolveDuplicatesWithProgress({
        userId: 'u-1',
        allowAiAdjudication: false,
        input: {
          libraryId: 'lib-flow',
          items: [
            {
              clusterId: 'book-c1',
              kind: 'book',
              survivorBookId: 'd1',
              duplicateBookIds: ['d2'],
            },
            {
              clusterId: 'auth-c1',
              kind: 'author',
              canonicalAuthor: 'P. G. Wodehouse',
              variantAuthors: ['PG Wodehouse'],
              bookIds: ['a1', 'a2'],
            },
          ],
        },
        onProgress: evt => {
          progressTicks.push(evt.completedCount);
        },
      });

      expect(progressTicks).toEqual([1, 2]);
      expect(batchRes.resolvedCount).toBe(2);
      expect(batchRes.report.clusters).toHaveLength(0);

      // Also verify single resolveDuplicateCluster wrapper returns refreshed report
      fake.seedDoc(
        'libraries/lib-flow',
        buildValidStoredLibraryFixture({
          id: 'lib-flow',
          name: 'Flow Shelf',
          ownerId: 'u-1',
          bookCount: 4,
          updatedAt: '2026-12-28T12:00:00.000Z',
        }),
      );
      fake.seedDoc(
        'libraries/lib-flow/books/d3',
        buildValidStoredBookFixture({
          id: 'd3',
          title: 'Solaris',
          author: 'Stanisław Lem',
          isbn: '9780156027601',
          cleanIsbn: '9780156027601',
        }),
      );
      const singleRes = await resolveDuplicateCluster({
        userId: 'u-1',
        allowAiAdjudication: false,
        input: {
          libraryId: 'lib-flow',
          kind: 'book',
          survivorBookId: 'd1',
          duplicateBookIds: ['d3'],
        },
      });
      expect(singleRes.kind).toBe('book');
      expect(singleRes.report.clusters).toHaveLength(0);
    });
  });
});
