import type * as libraryServiceModule from '../../services/library';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {libraryApiRouter} from './libraryApi';
import {LibraryService} from '../../services/library';
import {PermissionService} from '../../auth/permissions';
import type {SecurityContext} from '../../auth/types';
import {SUPERADMIN_EMAIL} from '../../auth/superAdmin';

vi.mock('../../services/library', async importOriginal => {
  const actual = await importOriginal<typeof libraryServiceModule>();
  return {
    ...actual,
    LibraryService: {
      getUserLibraries: vi.fn(),
      updateLibrary: vi.fn(),
      curateLibraryHero: vi.fn(),
      resetMetadata: vi.fn(),
      upsertCollaborator: vi.fn(),
      removeCollaborator: vi.fn(),
      getCollaboratorStatuses: vi.fn(),
      listAllowedDuplicates: vi.fn(),
      allowDuplicateGroup: vi.fn(),
    },
  };
});

vi.mock('../../auth/permissions', () => ({
  PermissionService: {
    verifyLibraryAccess: vi.fn(),
  },
}));

vi.mock('../../services/enrichmentService', () => ({
  EnrichmentService: {
    triggerBatchEnrichment: vi.fn(),
  },
}));

describe('libraryApiRouter', () => {
  const mockCtx: SecurityContext = {
    req: {} as SecurityContext['req'],
    res: {} as SecurityContext['res'],
    user: {
      uid: 'user-123',
      email: SUPERADMIN_EMAIL,
    },
    isAppAllowed: true,
    isAdmin: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls LibraryService.getUserLibraries and returns libraries', async () => {
    const mockLibraries = [
      {
        id: 'lib-1',
        name: 'My Library',
        ownerId: 'user-123',
        callerRole: 'owner' as const,
      },
    ];
    vi.mocked(LibraryService.getUserLibraries).mockResolvedValue({
      libraries: mockLibraries,
    });

    const caller = libraryApiRouter.createCaller(mockCtx);
    const res = await caller.list({});

    expect(LibraryService.getUserLibraries).toHaveBeenCalledWith(
      'user-123',
      SUPERADMIN_EMAIL,
      ['owned', 'shared'],
      true,
    );
    expect(res).toEqual({libraries: mockLibraries});
  });

  it('passes specific scopes to LibraryService.getUserLibraries', async () => {
    vi.mocked(LibraryService.getUserLibraries).mockResolvedValue({
      libraries: [],
    });

    const caller = libraryApiRouter.createCaller(mockCtx);
    await caller.list({scopes: ['all']});

    expect(LibraryService.getUserLibraries).toHaveBeenCalledWith(
      'user-123',
      SUPERADMIN_EMAIL,
      ['all'],
      true,
    );
  });

  it('calls LibraryService.upsertCollaborator with owner role check', async () => {
    vi.mocked(PermissionService.verifyLibraryAccess).mockResolvedValueOnce({
      role: 'owner',
      userId: 'user-123',
    });
    vi.mocked(LibraryService.upsertCollaborator).mockResolvedValueOnce({
      success: true,
      email: 'friend@example.com',
      role: 'viewer',
      allowlistStatus: 'pending_approval',
    });

    const caller = libraryApiRouter.createCaller(mockCtx);
    const res = await caller.upsertCollaborator({
      libraryId: 'lib-1',
      email: 'friend@example.com',
      role: 'viewer',
    });

    expect(PermissionService.verifyLibraryAccess).toHaveBeenCalledWith(
      mockCtx.user,
      'lib-1',
      'owner',
      {allowAdminOverride: true},
    );
    expect(LibraryService.upsertCollaborator).toHaveBeenCalledWith(
      'user-123',
      SUPERADMIN_EMAIL,
      'lib-1',
      'friend@example.com',
      'viewer',
      {skipAccessCheck: true},
    );
    expect(res.allowlistStatus).toBe('pending_approval');
  });

  it('calls LibraryService.listAllowedDuplicates and allowDuplicateGroup with correct libraryId and bookIds', async () => {
    vi.mocked(PermissionService.verifyLibraryAccess).mockResolvedValue({
      role: 'editor',
      userId: 'user-123',
    });
    vi.mocked(LibraryService.listAllowedDuplicates).mockResolvedValueOnce({
      allowedDuplicateGroups: [],
    });
    vi.mocked(LibraryService.allowDuplicateGroup).mockResolvedValueOnce({
      success: true,
      id: 'dup-1',
    });

    const caller = libraryApiRouter.createCaller(mockCtx);
    await caller.listAllowedDuplicates({libraryId: 'lib-1'});
    expect(LibraryService.listAllowedDuplicates).toHaveBeenCalledWith('lib-1');

    await caller.allowDuplicateGroup({
      libraryId: 'lib-1',
      bookIds: ['b1', 'b2'],
    });
    expect(LibraryService.allowDuplicateGroup).toHaveBeenCalledWith('lib-1', [
      'b1',
      'b2',
    ]);
  });

  it('calls LibraryService.resetMetadata with canonical metadataType and editor role check', async () => {
    vi.mocked(PermissionService.verifyLibraryAccess).mockResolvedValueOnce({
      role: 'editor',
      userId: 'user-123',
    });
    vi.mocked(LibraryService.resetMetadata).mockResolvedValueOnce({
      count: 7,
    });

    const caller = libraryApiRouter.createCaller(mockCtx);
    const res = await caller.resetMetadata({
      libraryId: 'lib-1',
      metadataType: 'series',
    });

    expect(LibraryService.resetMetadata).toHaveBeenCalledWith(
      'user-123',
      SUPERADMIN_EMAIL,
      'lib-1',
      'series',
      {skipAccessCheck: true},
    );
    expect(res).toEqual({
      count: 7,
    });

    // Policy 1: non-admin library editors can also run Shelf Care resetMetadata & allowDuplicateGroup
    const nonAdminEditorCtx: SecurityContext = {
      ...mockCtx,
      user: {uid: 'editor-1', email: 'editor@example.com'},
      isAdmin: false,
      allowAdminOverride: false,
      hasAiPlan: false,
      libraryAccessCache: new Map(),
    };
    vi.mocked(PermissionService.verifyLibraryAccess).mockResolvedValue({
      role: 'editor',
      userId: 'editor-1',
    });
    vi.mocked(LibraryService.resetMetadata).mockResolvedValueOnce({count: 3});
    vi.mocked(LibraryService.allowDuplicateGroup).mockResolvedValueOnce({
      success: true,
      id: 'dup-1',
    });
    const editorCaller = libraryApiRouter.createCaller({
      ...nonAdminEditorCtx,
      libraryAccessCache: new Map(),
    });
    await expect(
      editorCaller.resetMetadata({libraryId: 'lib-1', metadataType: 'series'}),
    ).resolves.toEqual({count: 3});
    const editorCallerDup = libraryApiRouter.createCaller({
      ...nonAdminEditorCtx,
      libraryAccessCache: new Map(),
    });
    await expect(
      editorCallerDup.allowDuplicateGroup({
        libraryId: 'lib-1',
        bookIds: ['b1', 'b2'],
      }),
    ).resolves.toEqual({success: true, id: 'dup-1'});
  });

  it('calls LibraryService.curateLibraryHero and updateLibrary with heroConfig', async () => {
    vi.mocked(PermissionService.verifyLibraryAccess).mockResolvedValue({
      role: 'editor',
      userId: 'user-123',
    });
    const mockHeroConfig = {
      style: 'studio_knolling' as const,
      items: [
        {
          bookId: 'b1',
          title: 'Ways of Seeing',
          coverUrl: 'https://covers.example.com/seeing.jpg',
          accentHex: '#2C3E50',
          clusterId: 0,
        },
      ],
      totalClusters: 2,
      seed: 19,
    };
    vi.mocked(LibraryService.curateLibraryHero).mockResolvedValueOnce({
      heroConfig: mockHeroConfig,
      heroImageUrl: null,
      sampledThemes: ['Art & Design'],
    });
    vi.mocked(LibraryService.updateLibrary).mockResolvedValueOnce({
      success: true,
    });

    const caller = libraryApiRouter.createCaller(mockCtx);
    const curated = await caller.curateHero({
      libraryId: 'lib-1',
      style: 'studio_knolling',
      reshuffle: true,
    });

    expect(LibraryService.curateLibraryHero).toHaveBeenCalledWith('lib-1', {
      style: 'studio_knolling',
      reshuffle: true,
    });
    expect(curated.heroConfig).toEqual(mockHeroConfig);

    await caller.update({
      libraryId: 'lib-1',
      heroConfig: mockHeroConfig,
    });
    expect(LibraryService.updateLibrary).toHaveBeenCalledWith(
      'user-123',
      SUPERADMIN_EMAIL,
      'lib-1',
      {heroConfig: mockHeroConfig},
      {skipAccessCheck: true, callerRole: 'editor'},
    );
  });
});
