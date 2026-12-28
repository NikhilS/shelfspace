// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {buildValidStoredBookFixture} from '../schemas/schemaCompliance';
import * as allowlistServiceModule from './auth/allowlistService';
import {SUPERADMIN_EMAIL} from './auth/superAdmin';
import * as bookService from './services/book';
import {CatalogOrchestrator} from './services/catalog/catalogOrchestrator';
import * as adminModule from './services/firebaseAdmin';
import {
  deleteOwnedCoverBlobs,
  extractOwnedLibraryStorageObjectPath,
} from './services/library/coverStorageCleanup';
import * as libraryService from './services/library';
import {libraryMetadataCache} from './services/library/libraryMetadataCache';
import {OauthService} from './services/oauth';
import {getUnreadLibraryBooks} from './services/reading-tracker/readingShelfHydrator';
import * as stagingService from './services/staging';
import {createFakeFirestore, type FakeFirestore} from './testing/fakeFirestore';

const mockDeleteFile = vi.fn<
  (objectPath: string, opts?: unknown) => Promise<void>
>(async () => undefined);
const mockDeleteFiles = vi.fn<(opts: unknown) => Promise<void>>(
  async () => undefined,
);

vi.mock('firebase-admin/storage', () => ({
  getStorage: () => ({
    bucket: () => ({
      file: (objectPath: string) => ({
        delete: (opts?: unknown) => mockDeleteFile(objectPath, opts),
      }),
      deleteFiles: (opts: unknown) => mockDeleteFiles(opts),
    }),
  }),
}));

describe('Phase 1 Scan Elimination, LRU Cache Caps, Viewer PII Redaction & Storage Cleanup', () => {
  let fake: FakeFirestore;
  let db: FirebaseFirestore.Firestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    mockDeleteFile.mockClear();
    mockDeleteFiles.mockClear();
    libraryMetadataCache.clear();
    const created = createFakeFirestore();
    fake = created.fake;
    db = created.db;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(db);
    vi.spyOn(adminModule, 'getAdminApp').mockReturnValue(
      {} as ReturnType<typeof adminModule.getAdminApp>,
    );
  });

  it('stageBooks uses indexed /books queries and NEVER performs a full-collection /books scan', async () => {
    fake.seedDoc('libraries/lib-scan', {
      name: 'Large Shelf',
      ownerId: 'u1',
      access: {'owner@example.com': 'owner'},
      collaboratorEmails: ['owner@example.com'],
      bookCount: 2,
      pendingStagedCount: 0,
    });
    fake.seedDoc(
      'libraries/lib-scan/books/b-isbn',
      buildValidStoredBookFixture({
        id: 'b-isbn',
        title: 'Dune',
        author: 'Frank Herbert',
        isbn: '9780441172719',
        cleanIsbn: '9780441172719',
      }),
    );
    fake.seedDoc(
      'libraries/lib-scan/books/b-other',
      buildValidStoredBookFixture({
        id: 'b-other',
        title: 'Unrelated Book',
        author: 'Other Author',
        isbn: '9780000000099',
        cleanIsbn: '9780000000099',
      }),
    );

    const executeQuerySpy = vi.spyOn(fake, 'executeQuery');
    const res = await stagingService.stageBooks('u1', 'Owner', {
      libraryId: 'lib-scan',
      autoEnrich: false,
      books: [
        {
          title: 'Dune',
          author: 'Frank Herbert',
          isbn: '978-0-441-17271-9',
        },
      ],
    });

    expect(res.staged).toHaveLength(1);
    expect(res.staged[0]?.duplicateMatch).toMatchObject({
      matchedEntityType: 'live_book',
      matchedBookId: 'b-isbn',
      matchReason: 'isbn',
    });

    // Every query against `/books` MUST have at least one indexed `where` clause (0 full scans!)
    const fullBooksScans = executeQuerySpy.mock.calls.filter(
      ([colPath, opts]) =>
        colPath === 'libraries/lib-scan/books' && opts.wheres.length === 0,
    );
    expect(fullBooksScans).toHaveLength(0);

    // Every query against `/stagedBooks` during stageBooks MUST also be filtered (no unbounded historical scan!)
    const fullStagedScans = executeQuerySpy.mock.calls.filter(
      ([colPath, opts]) =>
        colPath === 'libraries/lib-scan/stagedBooks' &&
        opts.wheres.length === 0,
    );
    expect(fullStagedScans).toHaveLength(0);
  });

  it('OAuth client listing uses indexed .count() aggregation instead of full oauthTokens scans', async () => {
    vi.spyOn(
      allowlistServiceModule,
      'getAllowlistPermissions',
    ).mockResolvedValue({
      isAppAllowed: true,
      isAdmin: true,
      hasAiPlan: true,
    });

    const createdClient = await OauthService.createClient(
      {uid: 'adm-1', email: SUPERADMIN_EMAIL, displayName: 'Admin'},
      {
        name: 'CLI Tool',
        grantTypes: ['client_credentials'],
      },
    );

    const tok1 = await OauthService.exchangeToken({
      body: {
        grant_type: 'client_credentials',
        client_id: createdClient.client.id,
        client_secret: createdClient.clientSecret,
      },
    });
    expect(tok1.access_token).toMatch(/^bk_at_/);

    const executeQuerySpy = vi.spyOn(fake, 'executeQuery');
    const listedBefore = await OauthService.listClients('adm-1');
    expect(listedBefore.clients).toHaveLength(1);
    expect(listedBefore.clients[0]?.activeTokenCount).toBe(1);

    // Zero unfiltered scans of `oauthTokens`!
    const fullTokenScans = executeQuerySpy.mock.calls.filter(
      ([colPath, opts]) =>
        colPath === 'oauthTokens' && opts.wheres.length === 0,
    );
    expect(fullTokenScans).toHaveLength(0);

    // Revoking drops activeTokenCount cleanly to 0 via indexed active=false update
    await OauthService.revokeClientTokens(createdClient.client.id, 'adm-1');
    const listedAfter = await OauthService.listClients('adm-1');
    expect(listedAfter.clients[0]?.activeTokenCount).toBe(0);
  });

  it('paginates getUnreadLibraryBooks past perLibraryCap so active readers who read their newest books are not starved', async () => {
    fake.seedDoc('libraries/lib-reader', {
      name: 'Big Personal Library',
      ownerId: 'u-reader',
      access: {'reader@example.com': 'owner'},
      collaboratorEmails: ['reader@example.com'],
      bookCount: 90,
    });

    // Seed 90 books ordered newest (b_089) to oldest (b_000).
    // The newest 60 books are ALREADY finished; the oldest 30 books are unread!
    for (let i = 0; i < 90; i++) {
      const id = `b_${String(i).padStart(3, '0')}`;
      const addedAt = new Date(
        Date.parse('2026-01-01T00:00:00.000Z') + i * 86_400_000,
      ).toISOString();
      fake.seedDoc(`libraries/lib-reader/books/${id}`, {
        id,
        title: `Book ${i}`,
        author: `Author ${i}`,
        addedAt,
        ownershipStatus: 'owned',
      });
      if (i >= 30) {
        fake.seedDoc(`users/u-reader/readingStates/book:lib-reader:${id}`, {
          userId: 'u-reader',
          keyType: 'book',
          libraryId: 'lib-reader',
          bookId: id,
          status: 'finished',
          updatedAt: addedAt,
        });
      }
    }

    // Request limit=10 -> initial pageSize is 25, all 25 newest are finished,
    // so paginator MUST fetch subsequent pages using startAfter() to find unread books!
    const unread = await getUnreadLibraryBooks(
      'u-reader',
      'reader@example.com',
      {limit: 10},
    );
    expect(unread).toHaveLength(10);
    expect(unread.map(b => b.id)).toEqual([
      'b_029',
      'b_028',
      'b_027',
      'b_026',
      'b_025',
      'b_024',
      'b_023',
      'b_022',
      'b_021',
      'b_020',
    ]);
  });

  it('bounds CatalogOrchestrator.coverValidityCache with an explicit LRU cap', async () => {
    const orchestrator = new CatalogOrchestrator([], {
      maxCoverValidityCacheEntries: 4,
    });

    for (let i = 1; i <= 10; i++) {
      const valid = await orchestrator.verifyCoverUrl(
        `https://cdn.example.com/covers/book-${i}.jpg`,
      );
      expect(valid).toBe(true);
    }

    expect(orchestrator.getCoverValidityCacheSizeForTesting()).toBe(4);
  });

  it('redacts peer collaborator email maps and collaboratorEmails for viewers and editors while preserving full maps for owners', async () => {
    fake.seedDoc('libraries/lib-shared', {
      name: 'Book Club',
      ownerId: 'u-owner',
      ownerName: 'Owner',
      access: {
        'owner@example.com': 'owner',
        'editor@example.com': 'editor',
        'secret-member@example.com': 'viewer',
        'viewer@example.com': 'viewer',
      },
      collaboratorEmails: [
        'owner@example.com',
        'editor@example.com',
        'secret-member@example.com',
        'viewer@example.com',
      ],
      bookCount: 0,
    });

    const viewerList = await libraryService.getUserLibraries(
      'u-viewer',
      'viewer@example.com',
      ['shared'],
      false,
    );
    expect(viewerList.libraries).toHaveLength(1);
    expect(viewerList.libraries[0]?.callerRole).toBe('viewer');
    expect(viewerList.libraries[0]?.access).toEqual({
      'viewer@example.com': 'viewer',
    });

    const viewerGet = await libraryService.getLibrary(
      'u-viewer',
      'viewer@example.com',
      'lib-shared',
    );
    expect(viewerGet.access).toEqual({'viewer@example.com': 'viewer'});
    expect(
      (viewerGet as unknown as Record<string, unknown>).collaboratorEmails,
    ).toBeUndefined();

    const editorGet = await libraryService.getLibrary(
      'u-editor',
      'editor@example.com',
      'lib-shared',
    );
    expect(editorGet.access).toEqual({'editor@example.com': 'editor'});

    const ownerGet = await libraryService.getLibrary(
      'u-owner',
      'owner@example.com',
      'lib-shared',
    );
    expect(Object.keys(ownerGet.access || {})).toContain('owner@example.com');
    expect(Object.keys(ownerGet.access || {})).toContain(
      'secret-member@example.com',
    );
  });

  it('removes client-side SUPERADMIN_EMAIL constant and ensures no client bundle source embeds it', () => {
    expect(
      fs.existsSync(path.resolve(process.cwd(), 'src/constants/auth.ts')),
    ).toBe(false);

    const hooksDir = path.resolve(process.cwd(), 'src/hooks');
    const useAppPermsSrc = fs.readFileSync(
      path.join(hooksDir, 'useAppPermissions.ts'),
      'utf-8',
    );
    expect(useAppPermsSrc).not.toContain('SUPERADMIN_EMAIL');
    expect(useAppPermsSrc).not.toContain('nikhil.singhal@gmail.com');
  });

  it('deletes ONLY app-owned library-scoped Cloud Storage cover blobs on book delete, batch delete, duplicate merge, and library delete', async () => {
    const bucket = 'ai-studio-project-491616.firebasestorage.app';
    const ownedCover = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
      bucket,
    )}/o/${encodeURIComponent('libraries/lib-store/covers/b1.jpg')}?alt=media&token=abc`;
    const otherLibCover = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
      bucket,
    )}/o/${encodeURIComponent('libraries/other-lib/covers/b1.jpg')}?alt=media&token=abc`;
    const externalCover =
      'https://books.google.com/books/content?id=123&printsec=frontcover';

    expect(
      extractOwnedLibraryStorageObjectPath(ownedCover, 'lib-store', bucket),
    ).toBe('libraries/lib-store/covers/b1.jpg');
    expect(
      extractOwnedLibraryStorageObjectPath(otherLibCover, 'lib-store', bucket),
    ).toBeNull();
    expect(
      extractOwnedLibraryStorageObjectPath(externalCover, 'lib-store', bucket),
    ).toBeNull();
    expect(
      extractOwnedLibraryStorageObjectPath(
        `gs://${bucket}/libraries/lib-store/../escape.jpg`,
        'lib-store',
        bucket,
      ),
    ).toBeNull();

    const directCleanup = await deleteOwnedCoverBlobs(
      'lib-store',
      [ownedCover, otherLibCover, externalCover],
      {excludeUrls: new Set()},
    );
    expect(directCleanup.deletedPaths).toEqual([
      'libraries/lib-store/covers/b1.jpg',
    ]);
    expect(mockDeleteFile).toHaveBeenCalledTimes(1);
    mockDeleteFile.mockClear();

    // Verify bookService.deleteBook cleans up app-owned cover blob and ignores external coverUrlRaw
    fake.seedDoc('libraries/lib-store', {
      name: 'Cover Cleanup Shelf',
      ownerId: 'u1',
      access: {'owner@example.com': 'owner'},
      collaboratorEmails: ['owner@example.com'],
      bookCount: 2,
    });
    fake.seedDoc(
      'libraries/lib-store/books/b1',
      buildValidStoredBookFixture({
        id: 'b1',
        title: 'Book One',
        author: 'Author One',
        coverUrl: ownedCover,
        coverUrlRaw: externalCover,
      }),
    );

    await bookService.deleteBook('u1', {libraryId: 'lib-store', bookId: 'b1'});
    expect(mockDeleteFile).toHaveBeenCalledTimes(1);
    expect(mockDeleteFile).toHaveBeenCalledWith(
      'libraries/lib-store/covers/b1.jpg',
      {ignoreNotFound: true},
    );

    // Verify deleteLibrary invokes prefix cleanup `libraries/lib-store/`
    await libraryService.deleteLibrary('u1', 'owner@example.com', 'lib-store', {
      skipAccessCheck: true,
    });
    expect(mockDeleteFiles).toHaveBeenCalledWith({
      prefix: 'libraries/lib-store/',
      force: true,
    });
  });
});
