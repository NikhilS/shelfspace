import {describe, it, expect, vi, beforeEach} from 'vitest';
import {
  bookDocConverter,
  partitionCreatePayload,
  partitionUpdatePayload,
  mergeBookAndDetails,
} from './bookPartitioner';
import {
  captureLibraryAccess,
  verifyLibraryAccess,
} from '../library/libraryShareService';
import {
  clearAllowlistCache,
  getAllowlistPermissions,
  addAllowlistUser,
  removeAllowlistUser,
} from '../../auth/allowlistService';
import {metadataRouter} from '../../trpc/routers/metadata';
import {authRouter} from '../../trpc/routers/auth';
import {SUPERADMIN_EMAIL} from '../../auth/superAdmin';
import type {SecurityContext} from '../../auth/types';

const mockLibGet = vi.fn<(libId: string) => Promise<unknown>>();
const mockAllowlistDocGet = vi.fn();
const mockAllowlistDocSet = vi.fn();
const mockAllowlistDocDelete = vi.fn();

vi.mock('../firebaseAdmin', () => ({
  getAdminApp: () => ({}),
  FieldValue: {
    serverTimestamp: () => 'SERVER_TIMESTAMP',
  },
  formatFirestoreAdminError: (err: unknown) =>
    err instanceof Error ? err.message : String(err),
  getAdminDb: () => ({
    doc: vi.fn(() => ({
      get: mockAllowlistDocGet,
      set: mockAllowlistDocSet,
    })),
    collection: vi.fn((colPath: string) => {
      if (colPath === 'libraries') {
        return {
          doc: vi.fn((id: string) => ({
            id,
            get: () => mockLibGet(id),
          })),
        };
      }
      if (colPath === 'appSettings/allowlist/users') {
        return {
          doc: vi.fn(() => ({
            get: mockAllowlistDocGet,
            set: mockAllowlistDocSet,
            delete: mockAllowlistDocDelete,
          })),
        };
      }
      return {
        doc: vi.fn(() => ({
          get: vi.fn(),
          set: vi.fn(),
        })),
      };
    }),
  }),
}));

describe('BookPartitioner & Multi-User Privilege Boundaries (SEC-01, SEC-04, SEC-05, SEC-08, SEC-12)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAllowlistCache();
  });

  describe('Caller-Scoped Reading Status & Attribution Protection (SEC-01)', () => {
    it('prevents an Editor from spoofing addedBy/addedAt or writing readingStatus onto core book documents on create', () => {
      const {cleanCore} = partitionCreatePayload(
        {
          title: 'The Left Hand of Darkness',
          author: 'Ursula K. Le Guin',
          addedBy: 'spoofed-owner-uid',
          addedAt: '1999-01-01T00:00:00Z',
          readingStatus: 'reading',
          isAdmin: true,
        },
        'book_123',
        'editor_uid',
        'MOCK_TS',
      );

      expect(cleanCore.addedBy).toBe('editor_uid');
      expect(cleanCore.addedAt).toBe('MOCK_TS');
      expect(cleanCore.readingStatus).toBeUndefined();
      expect(cleanCore.isAdmin).toBeUndefined();
    });

    it('prevents an Editor from overwriting immutable attribution fields or injecting readingStatus onto core book documents on update', () => {
      const {coreUpdates} = partitionUpdatePayload(
        {
          title: 'Updated Title',
          addedBy: 'hijacked_uid',
          addedAt: '2000-01-01',
          readingStatus: 'completed',
          'enrichmentStatus.genre': 'completed',
        },
        'MOCK_TS',
        {callerUserId: 'editor_uid'},
      );

      expect(coreUpdates.title).toBe('Updated Title');
      expect(coreUpdates.addedBy).toBeUndefined();
      expect(coreUpdates.addedAt).toBeUndefined();
      expect(coreUpdates.readingStatus).toBeUndefined();
      expect(coreUpdates['enrichmentStatus.genre']).toBeUndefined();
    });
  });

  describe('Request-Isolated Library Access Resolution (SEC-04)', () => {
    it('isolates concurrent captureLibraryAccess calls without cross-request role bleeding', async () => {
      mockLibGet.mockImplementation(async (libId: string) => {
        if (libId === 'lib_owner') {
          await new Promise<void>(r => {
            setTimeout(r, 15);
          });
          return {
            exists: true,
            data: () => ({
              name: 'Owner Library',
              ownerId: 'u_shared',
              access: {},
            }),
          };
        }
        await new Promise<void>(r => {
          setTimeout(r, 5);
        });
        return {
          exists: true,
          data: () => ({
            name: 'Viewer Library',
            ownerId: 'someone_else',
            access: {'shared@example.com': 'viewer'},
          }),
        };
      });

      const [resOwner, resViewer] = await Promise.all([
        captureLibraryAccess(() =>
          verifyLibraryAccess(
            'u_shared',
            'shared@example.com',
            'lib_owner',
            'viewer',
          ),
        ),
        captureLibraryAccess(() =>
          verifyLibraryAccess(
            'u_shared',
            'shared@example.com',
            'lib_viewer',
            'viewer',
          ),
        ),
      ]);

      expect(resOwner.captured?.role).toBe('owner');
      expect(resOwner.captured?.libraryData?.name).toBe('Owner Library');
      expect(resViewer.captured?.role).toBe('viewer');
      expect(resViewer.captured?.libraryData?.name).toBe('Viewer Library');
    });
  });

  describe('Admin-Only Server Telemetry & Provider Quota Endpoints (SEC-08)', () => {
    it('rejects non-admin allowlisted users on metadata.debugTelemetry and metadata.providerCapacities', async () => {
      const regularCaller = metadataRouter.createCaller({
        user: {uid: 'u_reg', email: 'reader@example.com'},
        isAppAllowed: true,
        isAdmin: false,
      } as SecurityContext);

      await expect(regularCaller.debugTelemetry()).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      await expect(regularCaller.providerCapacities()).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    });

    it('permits system admins to query metadata.debugTelemetry and metadata.providerCapacities', async () => {
      const adminCaller = metadataRouter.createCaller({
        user: {uid: 'u_adm', email: SUPERADMIN_EMAIL},
        isAppAllowed: true,
        isAdmin: true,
      } as SecurityContext);

      const telemetry = await adminCaller.debugTelemetry();
      expect(telemetry).toHaveProperty('entries');
      expect(telemetry).toHaveProperty('providers');
    });
  });

  describe('Allowlist Role Escalation & Superadmin Lockout Prevention (SEC-03, SEC-12)', () => {
    it('returns false without querying Firestore when email contains path traversal', async () => {
      const perms = await getAllowlistPermissions('../../admin@example.com');
      expect(perms).toEqual({
        isAppAllowed: false,
        isAdmin: false,
        hasAiPlan: false,
      });
      expect(mockAllowlistDocGet).not.toHaveBeenCalled();
    });

    it('rejects invalid roles in AllowlistService.addUser and authRouter.addAllowlistUser', async () => {
      await expect(
        addAllowlistUser('user@example.com', 'superadmin'),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      });

      const adminCaller = authRouter.createCaller({
        user: {uid: 'u_adm', email: SUPERADMIN_EMAIL},
        isAppAllowed: true,
        isAdmin: true,
      } as SecurityContext);

      await expect(
        adminCaller.addAllowlistUser({
          email: 'user@example.com',
          role: 'owner' as unknown as 'user',
        }),
      ).rejects.toThrow();
    });

    it('prevents removing SUPERADMIN_EMAIL or self-removal by acting admin', async () => {
      await expect(
        removeAllowlistUser(SUPERADMIN_EMAIL, 'other_admin@example.com'),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });

      await expect(
        removeAllowlistUser('admin2@example.com', 'admin2@example.com'),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      });
    });
  });

  describe('Read-Time Legacy Book Index Synthesis', () => {
    it('synthesizes cleanIsbn, dedupeKey, searchTokens, primaryGenreLower, and missingFlags on full legacy book reads while sparing partial projections', () => {
      const fullParsed = mergeBookAndDetails(
        'legacy_1',
        bookDocConverter.fromFirestore(
          'legacy_1',
          {
            title: 'The Dispossessed',
            author: 'Ursula K. Le Guin',
            isbn: '978-0-06-105488-4',
            primaryGenre: 'Science Fiction',
            addedAt: '2025-01-01T00:00:00.000Z',
          },
          '/libraries/lib_1/books/legacy_1',
          {skipSelfHeal: true},
        ),
      );

      expect(fullParsed.cleanIsbn).toBe('9780061054884');
      expect(fullParsed.dedupeKey).toBeTruthy();
      expect(fullParsed.hasSearchTokens).toBe(true);
      expect(fullParsed.primaryGenreLower).toBe('science fiction');
      expect(fullParsed.missingFlags).toEqual(
        expect.arrayContaining([
          'geo',
          'temporal',
          'synopsis',
          'authorBio',
          'embedding',
          'coverImage',
          'series',
        ]),
      );
      expect(fullParsed.missingFlags).not.toContain('genre');

      const partialParsed = bookDocConverter.fromFirestore(
        'legacy_partial',
        {
          title: 'The Dispossessed',
          author: 'Ursula K. Le Guin',
        },
        '/libraries/lib_1/books/legacy_partial',
        {skipSelfHeal: true, isPartialProjection: true},
      );
      expect(partialParsed.missingFlags).toBeUndefined();
      expect(partialParsed.searchTokens).toBeUndefined();
    });
  });
});
