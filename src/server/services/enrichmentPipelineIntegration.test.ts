import {beforeEach, describe, expect, it, vi} from 'vitest';
import {buildValidStoredBookFixture} from '../../schemas/schemaCompliance';
import {MetadataKey, type MetadataProvider} from '../../types/metadata';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../testing/fakeFirestore';
import {syncChanges} from './book';
import {
  EnrichmentJobCoordinatorService,
  type EnrichmentSseEvent,
} from './enrichment-job-coordinator';
import {triggerBatchEnrichment} from './enrichmentService';
import * as adminModule from './firebaseAdmin';
import {libraryMetadataCache} from './library/libraryMetadataCache';
import {MetadataRegistry} from './metadata';

function createStubProvider(
  key: MetadataKey,
  bulkFetchImpl: MetadataProvider['bulkFetch'],
): MetadataProvider {
  return {
    getKey: () => key,
    isAvailable: () => true,
    shouldFetchOnCreate: () => false,
    fetch: async () => null,
    bulkFetch: bulkFetchImpl,
  };
}

describe('Unmocked Enrichment Pipeline Integration (Coordinator -> EnrichmentService -> WriteBuilder -> syncChanges)', () => {
  let fake: FakeFirestore;
  let coordinator: EnrichmentJobCoordinatorService;

  beforeEach(() => {
    vi.restoreAllMocks();
    libraryMetadataCache.clear();
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);
    coordinator = new EnrichmentJobCoordinatorService('worker_integration_1');

    fake.seedDoc('libraries/lib-int', {
      name: 'Integration Archive',
      ownerId: 'uid-owner',
      ownerName: 'Ada Lovelace',
      access: {'ada@example.com': 'owner'},
      collaboratorEmails: ['ada@example.com'],
      bookCount: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('writes serverTimestamp updatedAt, preserves sibling map fields via dot-notation across sequential dimensions, and surfaces changes via BookService.syncChanges', async () => {
    const baseUpdatedAtMs = Date.now() - 60_000;
    const baseBook = buildValidStoredBookFixture({
      id: 'b-1',
      title: 'Dune',
      author: 'Frank Herbert',
      enrichmentStatus: {coverImage: 'completed'},
      bookDetailsMetadata: {
        hasSynopsis: false,
        hasAuthorBio: true,
        hasEmbedding: false,
        hasClusterCoordinates: false,
      },
      missingFlags: ['geo', 'temporal', 'synopsis'],
    });
    fake.seedDoc('libraries/lib-int/books/b-1', {
      ...baseBook,
      updatedAt: new Date(baseUpdatedAtMs),
    });

    const geoProvider = createStubProvider(MetadataKey.GEO, async books => {
      const out: Record<string, unknown> = {};
      for (const b of books) {
        out[b.id] = {
          isNonEarth: false,
          countries: [
            {
              countryCode: 'GB',
              name: 'United Kingdom',
              macroRegion: 'Europe',
              coordinates: {lat: 54.2361, lng: -2.5479},
              sublocations: [
                {
                  name: 'London',
                  adminLevel: 'city',
                  coordinates: {lat: 51.5072, lng: -0.1276},
                },
              ],
            },
          ],
        };
      }
      return out;
    });
    const synopsisProvider = createStubProvider(
      MetadataKey.SYNOPSIS,
      async books => {
        const out: Record<string, unknown> = {};
        for (const b of books) {
          out[b.id] = 'Paul Atreides navigates desert politics on Arrakis.';
        }
        return out;
      },
    );

    vi.spyOn(MetadataRegistry.getInstance(), 'getProvider').mockImplementation(
      key => {
        if (key === MetadataKey.GEO) {
          return geoProvider;
        }
        if (key === MetadataKey.SYNOPSIS) {
          return synopsisProvider;
        }
        return undefined;
      },
    );

    const committedSeqs: number[] = [];
    const completedTypes: string[] = [];
    const bothCompleted = new Promise<void>(resolve => {
      const unsub = coordinator.subscribeToLibrary('lib-int', evt => {
        if (evt.type === 'batch:committed' && evt.payload.commitSeq) {
          committedSeqs.push(evt.payload.commitSeq);
        }
        if (evt.type === 'job:completed') {
          completedTypes.push(evt.payload.enrichmentType);
          if (completedTypes.length === 2) {
            unsub();
            resolve();
          }
        }
      });
    });

    const syncBeforeMs = Date.now() - 10;

    // Kick off geo and queue synopsis immediately behind it
    await coordinator.startJob(
      'uid-owner',
      'ada@example.com',
      {
        libraryId: 'lib-int',
        enrichmentType: 'geo',
        bookIds: ['b-1'],
        allowAiFallback: true,
      },
      {skipAccessCheck: true},
    );
    await coordinator.startJob(
      'uid-owner',
      'ada@example.com',
      {
        libraryId: 'lib-int',
        enrichmentType: 'synopsis',
        bookIds: ['b-1'],
        allowAiFallback: true,
      },
      {skipAccessCheck: true},
    );

    await bothCompleted;

    expect(completedTypes).toEqual(['geo', 'synopsis']);
    expect(committedSeqs.length).toBeGreaterThanOrEqual(2);

    // Dot-notation updates preserved existing coverImage + hasAuthorBio while setting geo + synopsis
    const storedBook = fake.inspectDoc('libraries/lib-int/books/b-1');
    expect(storedBook?.enrichmentStatus).toMatchObject({
      coverImage: 'completed',
      geo: 'completed',
      synopsis: 'completed',
    });
    expect(storedBook?.bookDetailsMetadata).toMatchObject({
      hasSynopsis: true,
      hasAuthorBio: true,
    });
    expect(storedBook?.missingFlags).not.toContain('geo');
    expect(storedBook?.missingFlags).not.toContain('synopsis');
    expect(storedBook?.updatedAt).toBeDefined();

    // Heavy `/bookDetails/{id}` also has updatedAt stamped
    const storedDetails = fake.inspectDoc('libraries/lib-int/bookDetails/b-1');
    expect(storedDetails?.synopsis).toBe(
      'Paul Atreides navigates desert politics on Arrakis.',
    );
    expect(storedDetails?.updatedAt).toBeDefined();

    // Real BookService.syncChanges surfaces the enriched book via its stamped Timestamp updatedAt
    const delta = await syncChanges('uid-owner', 'lib-int', {
      sinceUpdatedAtMs: syncBeforeMs,
    });
    expect(delta.upsertedBooks.map(b => b.id)).toContain('b-1');
    expect(
      delta.upsertedBooks[0]?.geoMetadata?.countries?.[0]?.sublocations?.[0]
        ?.name,
    ).toBe('London');
    expect(delta.upsertedBooks[0]?.enrichmentStatus?.synopsis).toBe(
      'completed',
    );
    expect(delta.hasMore).toBe(false);
  });

  it('recovers via per-book NOT_FOUND fallback when a book is deleted mid-batch, skipping detailRef writes for the deleted book', async () => {
    fake.seedDoc(
      'libraries/lib-int/books/b-alive',
      buildValidStoredBookFixture({
        id: 'b-alive',
        title: 'Surviving Volume',
        author: 'Author A',
      }),
    );
    fake.seedDoc(
      'libraries/lib-int/books/b-deleted',
      buildValidStoredBookFixture({
        id: 'b-deleted',
        title: 'Deleted Mid-Flight',
        author: 'Author B',
      }),
    );

    const synopsisProvider = createStubProvider(
      MetadataKey.SYNOPSIS,
      async books => {
        // Delete `b-deleted` while the provider is in-flight so batch.commit hits NOT_FOUND!
        await adminModule
          .getAdminDb()
          .collection('libraries')
          .doc('lib-int')
          .collection('books')
          .doc('b-deleted')
          .delete();

        const out: Record<string, unknown> = {};
        for (const b of books) {
          out[b.id] = `Enriched synopsis for ${b.title}`;
        }
        return out;
      },
    );

    vi.spyOn(MetadataRegistry.getInstance(), 'getProvider').mockReturnValue(
      synopsisProvider,
    );

    const result = await triggerBatchEnrichment(
      'uid-owner',
      'ada@example.com',
      {
        libraryId: 'lib-int',
        enrichmentType: 'synopsis',
        bookIds: ['b-alive', 'b-deleted'],
        allowAiFallback: true,
      },
      {skipAccessCheck: true},
    );

    expect(result.status).toBe('success');
    // Surviving book was fully persisted
    expect(
      fake.inspectDoc('libraries/lib-int/bookDetails/b-alive')?.synopsis,
    ).toBe('Enriched synopsis for Surviving Volume');
    // Deleted book was NOT resurrected and its orphan detailRef was NOT written
    expect(
      fake.inspectDoc('libraries/lib-int/books/b-deleted'),
    ).toBeUndefined();
    expect(
      fake.inspectDoc('libraries/lib-int/bookDetails/b-deleted'),
    ).toBeUndefined();
  });

  it('enforces per-book overwrite=false vs overwriteBookIds against live Firestore documents', async () => {
    fake.seedDoc(
      'libraries/lib-int/books/b-existing',
      buildValidStoredBookFixture({
        id: 'b-existing',
        title: 'Already Mapped',
        author: 'Author A',
        geoMetadata: {
          isNonEarth: false,
          countries: [
            {
              countryCode: 'GB',
              name: 'United Kingdom',
              macroRegion: 'Europe',
              coordinates: {lat: 54.2361, lng: -2.5479},
              sublocations: [
                {
                  name: 'London',
                  adminLevel: 'city',
                  coordinates: {lat: 51.5072, lng: -0.1276},
                },
              ],
            },
          ],
        },
        enrichmentStatus: {geo: 'completed'},
      }),
    );
    fake.seedDoc(
      'libraries/lib-int/books/b-force',
      buildValidStoredBookFixture({
        id: 'b-force',
        title: 'Forced Remap',
        author: 'Author B',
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
                  name: 'Old Place',
                  adminLevel: 'city',
                  coordinates: {lat: 48.8566, lng: 2.3522},
                },
              ],
            },
          ],
        },
        enrichmentStatus: {geo: 'completed'},
      }),
    );

    const fetchedIds: string[] = [];
    const geoProvider = createStubProvider(MetadataKey.GEO, async books => {
      const out: Record<string, unknown> = {};
      for (const b of books) {
        fetchedIds.push(b.id);
        out[b.id] = {
          isNonEarth: true,
          countries: [],
        };
      }
      return out;
    });

    vi.spyOn(MetadataRegistry.getInstance(), 'getProvider').mockReturnValue(
      geoProvider,
    );

    await triggerBatchEnrichment(
      'uid-owner',
      'ada@example.com',
      {
        libraryId: 'lib-int',
        enrichmentType: 'geo',
        bookIds: ['b-existing', 'b-force'],
        overwrite: false,
        allowAiFallback: true,
      },
      {
        skipAccessCheck: true,
        overwriteBookIds: new Set(['b-force']),
      },
    );

    expect(fetchedIds).toEqual(['b-force']);
    // b-existing kept United Kingdom / London untouched; b-force was overwritten
    const existingGeo = fake.inspectDoc('libraries/lib-int/books/b-existing')
      ?.geoMetadata as {
      isNonEarth?: boolean;
      countries?: Array<{name: string; sublocations: Array<{name: string}>}>;
    };
    expect(existingGeo?.countries?.[0]?.sublocations?.[0]?.name).toBe('London');
    const forcedGeo = fake.inspectDoc('libraries/lib-int/books/b-force')
      ?.geoMetadata as {isNonEarth?: boolean};
    expect(forcedGeo?.isNonEarth).toBe(true);
  });

  it('paginates >500 updated books via BookService.syncChanges hasMore + exactCursor without losing ties', async () => {
    const startMs = Date.now() - 10_000;
    const totalBooks = 520;
    fake.seedDoc('libraries/lib-int', {
      name: 'Large Shelf',
      ownerId: 'uid-owner',
      bookCount: totalBooks,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    for (let i = 0; i < totalBooks; i++) {
      const id = `b-${String(i).padStart(4, '0')}`;
      // Give groups of 5 identical updatedAt timestamps to exercise cursor-tie safety
      const ts = new Date(startMs + 1000 + Math.floor(i / 5) * 10);
      fake.seedDoc(`libraries/lib-int/books/${id}`, {
        ...buildValidStoredBookFixture({
          id,
          title: `Volume ${i}`,
          author: 'Author',
        }),
        updatedAt: ts,
      });
    }

    const collectedIds = new Set<string>();
    let cursorMs = startMs;
    let exactCursor = false;
    let pages = 0;

    while (pages < 5) {
      pages++;
      const pageRes = await syncChanges('uid-owner', 'lib-int', {
        sinceUpdatedAtMs: cursorMs,
        exactCursor,
      });
      for (const b of pageRes.upsertedBooks) {
        collectedIds.add(b.id);
      }
      if (!pageRes.hasMore) {
        break;
      }
      expect(pageRes.nextCursorMs).toBeGreaterThan(0);
      cursorMs = pageRes.nextCursorMs!;
      exactCursor = true;
    }

    expect(pages).toBe(2);
    expect(collectedIds.size).toBe(totalBooks);

    // Ensure no leaked active event listeners
    const events: EnrichmentSseEvent[] = [];
    const unsub = coordinator.subscribeToLibrary('lib-int', e =>
      events.push(e),
    );
    unsub();
    coordinator.clearLocalJobsForTesting();
  });
});
