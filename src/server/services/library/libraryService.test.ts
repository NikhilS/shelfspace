import {describe, it, expect, vi, beforeEach} from 'vitest';
import {TRPCError} from '@trpc/server';
import {
  acceptLibraryInvite,
  libraryMetadataCache,
  verifyLibraryAccess,
  getUserLibraries,
  updateLibrary,
  createLibrary,
  upsertCollaborator,
  removeCollaborator,
  leaveLibrary,
  listKnownCollaborators,
  resetShareRateLimitForTests,
  getLibrary,
  resetMetadata,
  uploadImage,
  getCollaboratorStatuses,
  deleteLibrary,
} from './index';
import {clearAllowlistCache} from '../../auth/allowlistService';
import * as adminModule from '../firebaseAdmin';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';

describe('LibraryService — FakeFirestore Integration & Collaborator Indexes', () => {
  let fake: FakeFirestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    libraryMetadataCache.clear();
    clearAllowlistCache();
    resetShareRateLimitForTests();
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);
  });

  describe('verifyLibraryAccess', () => {
    it('always reads Firestore for admins (404 on missing ID) and resolves interactive admin override even when listed as viewer', async () => {
      await expect(
        verifyLibraryAccess(
          'admin_uid',
          'nikhil.singhal@gmail.com',
          'missing_lib',
          'owner',
        ),
      ).rejects.toMatchObject({code: 'NOT_FOUND'});

      fake.seedDoc('libraries/private_lib', {
        name: 'Private Shelf',
        ownerId: 'alice_uid',
        ownerName: 'Alice',
        access: {
          'alice@example.com': 'owner',
          'nikhil.singhal@gmail.com': 'viewer',
        },
        collaboratorEmails: ['alice@example.com', 'nikhil.singhal@gmail.com'],
      });

      // Interactive admin override elevates even when listed as viewer
      await expect(
        verifyLibraryAccess(
          'admin_uid',
          'nikhil.singhal@gmail.com',
          'private_lib',
          'owner',
          {allowAdminOverride: true},
        ),
      ).resolves.toBe(true);

      // OAuth mode (allowAdminOverride: false) strictly respects explicit viewer role (403 on editor)
      await expect(
        verifyLibraryAccess(
          'admin_uid',
          'nikhil.singhal@gmail.com',
          'private_lib',
          'editor',
          {allowAdminOverride: false},
        ),
      ).rejects.toMatchObject({code: 'FORBIDDEN'});

      // Test with L1 LibraryMetadataCache explicitly enabled (parity with production)
      libraryMetadataCache.setEnabledForTests(true);
      try {
        fake.seedDoc('libraries/uninvited_lib', {
          name: 'Uninvited Private Shelf',
          ownerId: 'bob_uid',
          ownerName: 'Bob',
          access: {'bob@example.com': 'owner'},
          collaboratorEmails: ['bob@example.com'],
        });
        await expect(
          verifyLibraryAccess(
            'admin_uid',
            'nikhil.singhal@gmail.com',
            'uninvited_lib',
            'owner',
            {allowAdminOverride: true},
          ),
        ).resolves.toBe(true);
        // Cached doc must still reject OAuth / non-override caller
        await expect(
          verifyLibraryAccess(
            'admin_uid',
            'nikhil.singhal@gmail.com',
            'uninvited_lib',
            'viewer',
            {allowAdminOverride: false},
          ),
        ).rejects.toMatchObject({code: 'FORBIDDEN'});
      } finally {
        libraryMetadataCache.setEnabledForTests(false);
        libraryMetadataCache.clear();
      }
    });

    it('preserves Shared ownershipType while elevating interactive admins and never injects support admins into library.access on updateLibrary', async () => {
      fake.seedDoc('libraries/shared_lib', {
        name: 'Book Club',
        ownerId: 'alice_uid',
        ownerName: 'Alice',
        access: {
          'alice@example.com': 'owner',
          'admin@example.com': 'viewer',
        },
        collaboratorEmails: ['alice@example.com', 'admin@example.com'],
      });

      const listedInteractive = await getUserLibraries(
        'admin_uid',
        'admin@example.com',
        ['owned', 'shared'],
        true,
      );
      expect(listedInteractive.libraries).toHaveLength(1);
      expect(listedInteractive.libraries[0]?.callerRole).toBe('owner');
      expect(listedInteractive.libraries[0]?.ownershipType).toBe('shared');

      const listedOauth = await getUserLibraries(
        'admin_uid',
        'admin@example.com',
        ['owned', 'shared'],
        false,
      );
      expect(listedOauth.libraries).toHaveLength(1);
      expect(listedOauth.libraries[0]?.callerRole).toBe('viewer');
      expect(listedOauth.libraries[0]?.ownershipType).toBe('shared');

      // Support admin updating access map on Alice's library must not inject themselves
      await updateLibrary(
        'admin_uid',
        'admin@example.com',
        'shared_lib',
        {
          access: {
            'alice@example.com': 'owner',
            'charlie@example.com': 'editor',
          },
        },
        {skipAccessCheck: true, callerRole: 'owner'},
      );
      const updatedDoc = (await fake.doc('libraries/shared_lib').get()).data();
      expect(updatedDoc?.access).toEqual({
        'alice@example.com': 'owner',
        'charlie@example.com': 'editor',
      });
    });

    it('throws INTERNAL_SERVER_ERROR when Firestore throws PERMISSION_DENIED', async () => {
      vi.spyOn(fake, 'readDocSnapshot').mockImplementationOnce(() => {
        throw new Error(
          '7 PERMISSION_DENIED: Missing or insufficient permissions.',
        );
      });

      await expect(
        verifyLibraryAccess('u1', 'regular@example.com', 'lib1', 'editor'),
      ).rejects.toThrow(TRPCError);
    });

    it('throws UNAUTHORIZED if userId is empty', async () => {
      await expect(
        verifyLibraryAccess('', 'test@example.com', 'lib1', 'viewer'),
      ).rejects.toThrow(TRPCError);
    });

    it('throws NOT_FOUND if library document does not exist', async () => {
      await expect(
        verifyLibraryAccess('u1', 'test@example.com', 'nonexistent', 'viewer'),
      ).rejects.toThrow("Library 'nonexistent' not found");
    });

    it('grants access to library owner and case-insensitive collaborators, and enforces role hierarchy', async () => {
      fake.seedDoc('libraries/lib1', {
        name: 'Shared Archive',
        ownerId: 'owner_123',
        access: {
          'editor@example.com': 'editor',
          'viewer@example.com': 'viewer',
        },
        collaboratorEmails: ['editor@example.com', 'viewer@example.com'],
      });

      await expect(
        verifyLibraryAccess('owner_123', 'owner@example.com', 'lib1', 'editor'),
      ).resolves.toBe(true);

      await expect(
        verifyLibraryAccess('user_456', 'Editor@Example.com', 'lib1', 'editor'),
      ).resolves.toBe(true);

      libraryMetadataCache.clear();
      await expect(
        verifyLibraryAccess('user_789', 'viewer@example.com', 'lib1', 'editor'),
      ).rejects.toThrow("Required role 'editor', but caller has 'viewer'");

      await expect(
        verifyLibraryAccess(
          'intruder_uid',
          'stranger@example.com',
          'lib1',
          'viewer',
        ),
      ).rejects.toThrow(
        "Access denied: You do not have permission to access library 'lib1'",
      );
    });

    it('auto-provisions virtual_<userId> personal reading shelf without mock guards', async () => {
      const ok = await verifyLibraryAccess(
        'u_virtual',
        'reader@example.com',
        'virtual_u_virtual',
        'owner',
      );
      expect(ok).toBe(true);
      expect(fake.inspectDoc('libraries/virtual_u_virtual')).toMatchObject({
        ownerId: 'u_virtual',
        isVirtual: true,
      });
    });
  });

  describe('createLibrary, upsertCollaborator, removeCollaborator & getUserLibraries', () => {
    it('maintains collaboratorEmails array on create/upsert/remove and queries shared libraries via array-contains', async () => {
      const created = await createLibrary(
        'owner_1',
        'Owner@Example.com',
        'Owner One',
        {name: 'Main Library'},
      );

      const createdDoc = fake.inspectDoc(`libraries/${created.id}`);
      expect(createdDoc?.collaboratorEmails).toEqual(['owner@example.com']);
      expect(createdDoc?.heroConfig).toMatchObject({
        style: 'studio_poster',
        source: 'bundled',
        featured: [],
      });
      expect(typeof (createdDoc?.heroConfig as {seed?: unknown})?.seed).toBe(
        'number',
      );
      expect(created.library.heroConfig?.style).toBe('studio_poster');

      fake.seedDoc('appSettings/allowlist/users/friend@example.com', {
        email: 'friend@example.com',
        role: 'user',
      });

      const upserted = await upsertCollaborator(
        'owner_1',
        'owner@example.com',
        created.id,
        'Friend@Example.com',
        'editor',
      );
      expect(upserted.allowlistStatus).toBe('approved');
      expect(upserted.inviteStatus).toBe('pending');
      expect(
        fake.inspectDoc(`libraries/${created.id}`)?.collaboratorEmails,
      ).toEqual(
        expect.arrayContaining(['owner@example.com', 'friend@example.com']),
      );

      // Pending invite stays out of default ['owned', 'shared'] shelves until accepted
      const friendBeforeAccept = await getUserLibraries(
        'friend_uid',
        'Friend@Example.com',
      );
      expect(friendBeforeAccept.libraries).toHaveLength(0);

      const pendingList = await getUserLibraries(
        'friend_uid',
        'Friend@Example.com',
        ['pending_invites'],
      );
      expect(pendingList.libraries).toHaveLength(1);
      expect(pendingList.libraries[0]).toMatchObject({
        id: created.id,
        callerRole: 'editor',
        inviteStatus: 'pending',
      });

      // Read-only direct-link preview works while pending, but editor writes are blocked
      await expect(
        verifyLibraryAccess(
          'friend_uid',
          'Friend@Example.com',
          created.id,
          'viewer',
        ),
      ).resolves.toBe(true);
      await expect(
        verifyLibraryAccess(
          'friend_uid',
          'Friend@Example.com',
          created.id,
          'editor',
        ),
      ).rejects.toMatchObject({code: 'FORBIDDEN'});

      await acceptLibraryInvite('friend_uid', 'Friend@Example.com', created.id);

      const friendLibs = await getUserLibraries(
        'friend_uid',
        'Friend@Example.com',
      );
      expect(friendLibs.libraries).toHaveLength(1);
      expect(friendLibs.libraries[0]).toMatchObject({
        id: created.id,
        callerRole: 'editor',
        ownershipType: 'shared',
        inviteStatus: 'active',
      });

      await expect(
        verifyLibraryAccess(
          'friend_uid',
          'Friend@Example.com',
          created.id,
          'editor',
        ),
      ).resolves.toBe(true);

      await removeCollaborator(
        'owner_1',
        'owner@example.com',
        created.id,
        'friend@example.com',
      );
      const afterRemove = await getUserLibraries(
        'friend_uid',
        'friend@example.com',
      );
      expect(afterRemove.libraries).toHaveLength(0);
    });

    it('returns all system libraries with global_admin type for super admin with scope all', async () => {
      fake.seedDoc('libraries/lib_owned', {
        name: 'Owned Library',
        ownerId: 'superadmin_id',
        access: {},
      });
      fake.seedDoc('libraries/lib_other', {
        name: 'Other User Library',
        ownerId: 'stranger_id',
        access: {},
      });

      const result = await getUserLibraries(
        'superadmin_id',
        'nikhil.singhal@gmail.com',
        ['all'],
        true,
      );

      expect(result.libraries.length).toBe(2);
      expect(
        result.libraries.find(l => l.id === 'lib_other')?.ownershipType,
      ).toBe('global_admin');
    });

    it('strictly rejects deprecated sharedWith and arbitrary unknown shadow fields on Firestore library snapshots', async () => {
      fake.seedDoc('libraries/7Y8kXlJv96sjul1bXVT9', {
        name: 'Primary Library',
        ownerId: 'owner_1',
        access: {'owner@example.com': 'owner'},
        collaboratorEmails: ['owner@example.com'],
        sharedWith: ['legacy-collab@example.com'],
      });

      await expect(
        getUserLibraries('owner_1', 'owner@example.com'),
      ).rejects.toThrow(/Unrecognized key/);

      fake.seedDoc('libraries/lib_shadow_drift', {
        name: 'Drifted Library',
        ownerId: 'owner_1',
        unexpectedShadowField: 'should-fail',
      });

      await expect(
        getUserLibraries('owner_1', 'owner@example.com'),
      ).rejects.toThrow(/Unrecognized key/);
    });
  });

  describe('getLibrary with prefetched context data', () => {
    it('reuses prefetched library data and callerRole without extra Firestore reads', async () => {
      const readSpy = vi.spyOn(fake, 'readDocSnapshot');
      const lib = await getLibrary('u1', 'u1@example.com', 'lib1', {
        skipAccessCheck: true,
        prefetchedData: {
          name: 'Prefetched Archive',
          ownerId: 'u1',
          ownerName: 'Archivist',
          bookCount: 42,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        callerRole: 'owner',
      });

      expect(readSpy).not.toHaveBeenCalled();
      expect(lib.name).toBe('Prefetched Archive');
      expect(lib.canEdit).toBe(true);
    });
  });

  describe('resetMetadata & uploadImage', () => {
    it('resets genre taxonomy fields only on books that include genre, clears stale provenance, and stamps updatedAt', async () => {
      fake.seedDoc('libraries/lib1', {
        name: 'Test Lib',
        ownerId: 'u1',
      });
      fake.seedDoc('libraries/lib1/books/b1', {
        id: 'b1',
        title: 'Book 1',
        author: 'Author 1',
        primaryGenre: 'Science Fiction',
        primaryGenreLower: 'science fiction',
        subgenres: ['Cyberpunk'],
        fieldSources: {genre: 'Google Books', primaryGenre: 'Google Books'},
        skippedProviders: ['Open Library'],
        missingFlags: ['geo'],
      });
      fake.seedDoc('libraries/lib1/books/b2', {
        id: 'b2',
        title: 'Book 2 Without Genre',
        author: 'Author 2',
        missingFlags: ['genre', 'geo'],
      });

      const result = await resetMetadata(
        'u1',
        'u1@example.com',
        'lib1',
        'genre',
      );

      expect(result.count).toBe(1);
      const b1 = fake.inspectDoc('libraries/lib1/books/b1');
      expect(b1?.primaryGenre).toBeUndefined();
      expect(b1?.primaryGenreLower).toBeUndefined();
      expect(b1?.skippedProviders).toBeUndefined();
      expect(
        (b1?.fieldSources as Record<string, unknown> | undefined)?.genre,
      ).toBeUndefined();
      expect(b1?.updatedAt).toBeDefined();
      expect(b1?.missingFlags).toEqual(
        expect.arrayContaining(['geo', 'genre']),
      );

      const b2 = fake.inspectDoc('libraries/lib1/books/b2');
      expect(b2?.updatedAt).toBeUndefined();
    });

    it('synthesizes missing collaboratorEmails and book index fields in memory on read', async () => {
      const {bookDocConverter} = await import('../book/bookPartitioner');
      fake.seedDoc('libraries/lib_legacy_shared', {
        name: 'Legacy Shared Shelf',
        ownerId: 'owner_99',
        access: {
          'owner99@example.com': 'owner',
          'CollabReader@Example.com': 'editor',
        },
      });
      fake.seedDoc('libraries/lib_legacy_shared/books/b_legacy', {
        title: 'Piranesi',
        author: 'Susanna Clarke',
        isbn: '978-1-63557-563-7',
        primaryGenre: 'Fantasy',
        addedAt: '2025-05-01T00:00:00.000Z',
      });

      const hydratedLib = await getLibrary(
        'owner_99',
        'owner99@example.com',
        'lib_legacy_shared',
      );
      expect(hydratedLib.collaboratorEmails).toEqual(
        expect.arrayContaining([
          'owner99@example.com',
          'collabreader@example.com',
        ]),
      );

      const rawBook =
        fake.inspectDoc('libraries/lib_legacy_shared/books/b_legacy') || {};
      const parsedBook = bookDocConverter.fromFirestore(
        'b_legacy',
        rawBook,
        '/libraries/lib_legacy_shared/books/b_legacy',
      );
      expect(parsedBook.cleanIsbn).toBe('9781635575637');
      expect(parsedBook.dedupeKey).toBeTruthy();
      expect(Array.isArray(parsedBook.searchTokens)).toBe(true);
      expect(parsedBook.primaryGenreLower).toBe('fantasy');
      expect(Array.isArray(parsedBook.missingFlags)).toBe(true);
    });

    it('rejects paths outside the target library directory and returns non-data http URLs directly', async () => {
      fake.seedDoc('libraries/lib1', {
        name: 'Test Lib',
        ownerId: 'u1',
      });

      await expect(
        uploadImage(
          'u1',
          'u1@example.com',
          'lib1',
          'libraries/other_lib/hero.png',
          'data:image/png;base64,iVBORw0KGgo=',
        ),
      ).rejects.toThrow("Invalid storage path 'libraries/other_lib/hero.png'");

      const res = await uploadImage(
        'u1',
        'u1@example.com',
        'lib1',
        'libraries/lib1/hero.png',
        'https://example.com/existing.png',
      );
      expect(res.url).toBe('https://example.com/existing.png');
    });
  });

  describe('getCollaboratorStatuses & deleteLibrary subcollection cleanup', () => {
    it('resolves non-owner collaborator statuses in bulk and deletes books, bookDetails, reviews, allowedDuplicates, jobs, and tombstones on deleteLibrary', async () => {
      fake.seedDoc('appSettings/allowlist/users/approved@example.com', {
        email: 'approved@example.com',
        role: 'user',
      });

      const collabRes = await getCollaboratorStatuses(
        'u1',
        'owner@example.com',
        'lib1',
        {
          skipAccessCheck: true,
          prefetchedData: {
            name: 'Lib 1',
            ownerId: 'u1',
            access: {
              'owner@example.com': 'owner',
              'approved@example.com': 'editor',
              'pending@example.com': 'viewer',
            },
          },
        },
      );
      expect(collabRes.collaborators).toEqual([
        {
          email: 'owner@example.com',
          role: 'owner',
          allowlistStatus: 'approved',
          inviteStatus: 'active',
        },
        {
          email: 'approved@example.com',
          role: 'editor',
          allowlistStatus: 'approved',
          inviteStatus: 'active',
        },
        {
          email: 'pending@example.com',
          role: 'viewer',
          allowlistStatus: 'pending_approval',
          inviteStatus: 'active',
        },
      ]);

      fake.seedDoc('libraries/lib1', {name: 'Lib 1', ownerId: 'u1'});
      fake.seedDoc('libraries/lib1/books/b1', {
        id: 'b1',
        title: 'Book 1',
        author: 'Author 1',
      });
      fake.seedDoc('libraries/lib1/bookDetails/b1', {synopsis: 'Text'});
      fake.seedDoc('libraries/lib1/books/b1/reviews/rev1', {
        userId: 'u1',
        rating: 5,
        text: 'Great',
      });
      fake.seedDoc('libraries/lib1/allowedDuplicates/dup1', {
        bookIds: ['b1', 'b2'],
      });
      fake.seedDoc('libraries/lib1/jobs/job1', {
        libraryId: 'lib1',
        enrichmentType: 'genre',
        status: 'completed',
        totalBooks: 1,
        completedBooks: 1,
        failedBooks: 0,
        skippedBooks: 0,
        overwrite: false,
        startedAt: 1,
        updatedAtMs: 2,
      });
      fake.seedDoc('libraries/lib1/tombstones/old_book', {
        id: 'old_book',
        libraryId: 'lib1',
        deletedAtMs: 100,
      });

      const delRes = await deleteLibrary('u1', 'owner@example.com', 'lib1', {
        skipAccessCheck: true,
      });
      expect(delRes.success).toBe(true);
      expect(fake.inspectDoc('libraries/lib1')).toBeUndefined();
      expect(fake.inspectDoc('libraries/lib1/books/b1')).toBeUndefined();
      expect(fake.inspectDoc('libraries/lib1/bookDetails/b1')).toBeUndefined();
      expect(
        fake.inspectDoc('libraries/lib1/books/b1/reviews/rev1'),
      ).toBeUndefined();
      expect(
        fake.inspectDoc('libraries/lib1/allowedDuplicates/dup1'),
      ).toBeUndefined();
      expect(fake.inspectDoc('libraries/lib1/jobs/job1')).toBeUndefined();
      expect(
        fake.inspectDoc('libraries/lib1/tombstones/old_book'),
      ).toBeUndefined();
    });

    it('uses db.recursiveDelete(libRef) when available on deleteLibrary and caches virtual_<uid> in LibraryMetadataCache', async () => {
      // 1. virtual_<uid> caches in LibraryMetadataCache so second verification performs 0 Firestore reads
      libraryMetadataCache.setEnabledForTests(true);
      libraryMetadataCache.clear();
      try {
        await verifyLibraryAccess(
          'u_cached',
          'cached@example.com',
          'virtual_u_cached',
          'owner',
        );
        const readSpy = vi.spyOn(fake, 'readDocSnapshot');
        const secondCheck = await verifyLibraryAccess(
          'u_cached',
          'cached@example.com',
          'virtual_u_cached',
          'owner',
        );
        expect(secondCheck).toBe(true);
        expect(readSpy).not.toHaveBeenCalled();
      } finally {
        libraryMetadataCache.setEnabledForTests(null);
      }

      // 2. deleteLibrary delegates directly to db.recursiveDelete(libRef) when present
      fake.seedDoc('libraries/lib_recursive', {
        name: 'Recursive Shelf',
        ownerId: 'u1',
      });
      const recursiveDeleteSpy = vi.fn(async () => undefined);
      (
        adminModule.getAdminDb() as unknown as {
          recursiveDelete?: (ref: unknown) => Promise<void>;
        }
      ).recursiveDelete = recursiveDeleteSpy;

      const delRes = await deleteLibrary(
        'u1',
        'owner@example.com',
        'lib_recursive',
        {skipAccessCheck: true},
      );
      expect(delRes.success).toBe(true);
      expect(recursiveDeleteSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('Security & Collaboration Hardening (Redaction, Gmail Canonicalization, Virtual Shelves, Leave, Known Collaborators)', () => {
    it('blocks sharing virtual_<uid> personal reading shelves', async () => {
      await verifyLibraryAccess(
        'u_personal',
        'personal@example.com',
        'virtual_u_personal',
        'owner',
      );

      await expect(
        upsertCollaborator(
          'u_personal',
          'personal@example.com',
          'virtual_u_personal',
          'friend@example.com',
          'viewer',
        ),
      ).rejects.toMatchObject({code: 'BAD_REQUEST'});
    });

    it('redacts peer collaborator emails for both viewers and editors and sanitizes email-shaped ownerName', async () => {
      fake.seedDoc('libraries/lib_redacted', {
        name: 'Family Collection',
        ownerId: 'owner_uid',
        ownerName: 'nikhil.singhal@example.com',
        access: {
          'nikhil.singhal@example.com': 'owner',
          'editor@example.com': 'editor',
          'viewer@example.com': 'viewer',
        },
        collaboratorEmails: [
          'nikhil.singhal@example.com',
          'editor@example.com',
          'viewer@example.com',
        ],
      });

      const viewerLib = await getLibrary(
        'viewer_uid',
        'viewer@example.com',
        'lib_redacted',
      );
      expect(viewerLib.access).toEqual({'viewer@example.com': 'viewer'});
      expect(viewerLib.collaboratorCount).toBe(2);
      expect(viewerLib.ownerName).toBe('nikhil.singhal');

      const editorLib = await getLibrary(
        'editor_uid',
        'editor@example.com',
        'lib_redacted',
      );
      expect(editorLib.access).toEqual({'editor@example.com': 'editor'});
      expect(editorLib.collaboratorCount).toBe(2);
      expect(editorLib.callerRole).toBe('editor');

      const ownerLib = await getLibrary(
        'owner_uid',
        'nikhil.singhal@example.com',
        'lib_redacted',
      );
      expect(ownerLib.access).toEqual({
        'nikhil.singhal@example.com': 'owner',
        'editor@example.com': 'editor',
        'viewer@example.com': 'viewer',
      });
    });

    it('auto-admits invited collaborator when callerIsAdmin is true, matches Gmail dot/googlemail aliases, and allows collaborator to leaveLibrary', async () => {
      const created = await createLibrary(
        'admin_owner',
        'admin@example.com',
        'Admin Curator',
        {name: 'Admin Shared Shelf'},
      );

      const inviteRes = await upsertCollaborator(
        'admin_owner',
        'admin@example.com',
        created.id,
        'friend.reader@gmail.com',
        'editor',
        {callerIsAdmin: true, callerDisplayName: 'Admin Curator'},
      );
      expect(inviteRes.allowlistStatus).toBe('approved');
      expect(
        fake.inspectDoc('appSettings/allowlist/users/friend.reader@gmail.com'),
      ).toMatchObject({
        email: 'friend.reader@gmail.com',
        role: 'user',
      });

      // Sign in as @googlemail.com without dots and accept invite
      const acceptRes = await acceptLibraryInvite(
        'friend_uid',
        'friendreader@googlemail.com',
        created.id,
      );
      expect(acceptRes.inviteStatus).toBe('active');

      await expect(
        verifyLibraryAccess(
          'friend_uid',
          'friendreader@googlemail.com',
          created.id,
          'editor',
        ),
      ).resolves.toBe(true);

      // Owner cannot leave their own library
      await expect(
        leaveLibrary('admin_owner', 'admin@example.com', created.id),
      ).rejects.toMatchObject({code: 'BAD_REQUEST'});

      // Collaborator can leave cleanly
      const leaveRes = await leaveLibrary(
        'friend_uid',
        'friendreader@googlemail.com',
        created.id,
      );
      expect(leaveRes.success).toBe(true);
      await expect(
        verifyLibraryAccess(
          'friend_uid',
          'friendreader@googlemail.com',
          created.id,
          'viewer',
        ),
      ).rejects.toMatchObject({code: 'FORBIDDEN'});
    });

    it('hydrates known collaborators from owned shelves and active shared shelf owners without leaking peer viewers', async () => {
      fake.seedDoc('users/u_partner', {
        email: 'partner@example.com',
        displayName: 'Priya Partner',
        photoURL: 'https://images.example.com/priya.png',
      });
      fake.seedDoc('users/u_club_host', {
        email: 'host@example.com',
        displayName: 'Club Host',
      });
      fake.seedDoc('users/u_secret_peer', {
        email: 'secret-peer@example.com',
        displayName: 'Secret Peer',
      });

      fake.seedDoc('libraries/lib_mine', {
        name: 'Home Library',
        ownerId: 'u_me',
        ownerName: 'Me',
        access: {
          'me@example.com': 'owner',
          'partner@example.com': 'editor',
        },
        collaboratorEmails: ['me@example.com', 'partner@example.com'],
      });

      fake.seedDoc('libraries/lib_club', {
        name: 'Neighborhood Book Club',
        ownerId: 'u_club_host',
        ownerName: 'Club Host',
        access: {
          'host@example.com': 'owner',
          'me@example.com': 'viewer',
          'secret-peer@example.com': 'viewer',
        },
        collaboratorEmails: [
          'host@example.com',
          'me@example.com',
          'secret-peer@example.com',
        ],
      });

      const known = await listKnownCollaborators('u_me', 'me@example.com');
      expect(known.contacts).toEqual([
        {
          email: 'host@example.com',
          displayName: 'Club Host',
        },
        {
          email: 'partner@example.com',
          displayName: 'Priya Partner',
          photoURL: 'https://images.example.com/priya.png',
        },
      ]);
      expect(
        known.contacts.find(c => c.email === 'secret-peer@example.com'),
      ).toBeUndefined();
    });
  });
});
