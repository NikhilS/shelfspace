import type * as libraryServiceModule from '../../services/library';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {libraryRouter} from './library';
import {
  getUserLibraries,
  upsertCollaborator,
  listAllowedDuplicates,
  allowDuplicateGroup,
  resetMetadata,
  renderLibraryHero,
  updateLibrary,
} from '../../services/library';
import {assertLibraryAccess} from '../../auth/permissions';
import type {SecurityContext} from '../../auth/types';
import {SUPERADMIN_EMAIL} from '../../auth/superAdmin';

vi.mock('../../services/library', async importOriginal => {
  const actual = await importOriginal<typeof libraryServiceModule>();
  return {
    ...actual,
    getUserLibraries: vi.fn(),
    updateLibrary: vi.fn(),
    renderLibraryHero: vi.fn(),
    resetMetadata: vi.fn(),
    upsertCollaborator: vi.fn(),
    removeCollaborator: vi.fn(),
    getCollaboratorStatuses: vi.fn(),
    listAllowedDuplicates: vi.fn(),
    allowDuplicateGroup: vi.fn(),
  };
});

vi.mock('../../auth/permissions', () => ({
  assertLibraryAccess: vi.fn(),
}));

describe('libraryRouter', () => {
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
    vi.mocked(getUserLibraries).mockResolvedValue({
      libraries: mockLibraries,
    });

    const caller = libraryRouter.createCaller(mockCtx);
    const res = await caller.list({});

    expect(getUserLibraries).toHaveBeenCalledWith(
      'user-123',
      SUPERADMIN_EMAIL,
      ['owned', 'shared'],
      true,
    );
    expect(res).toEqual({libraries: mockLibraries});
  });

  it('passes specific scopes to LibraryService.getUserLibraries', async () => {
    vi.mocked(getUserLibraries).mockResolvedValue({
      libraries: [],
    });

    const caller = libraryRouter.createCaller(mockCtx);
    await caller.list({scopes: ['all']});

    expect(getUserLibraries).toHaveBeenCalledWith(
      'user-123',
      SUPERADMIN_EMAIL,
      ['all'],
      true,
    );
  });

  it('calls LibraryService.upsertCollaborator with owner role check', async () => {
    vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
      role: 'owner',
      userId: 'user-123',
    });
    vi.mocked(upsertCollaborator).mockResolvedValueOnce({
      success: true,
      email: 'friend@example.com',
      role: 'viewer',
      allowlistStatus: 'pending_approval',
    });

    const caller = libraryRouter.createCaller(mockCtx);
    const res = await caller.upsertCollaborator({
      libraryId: 'lib-1',
      email: 'friend@example.com',
      role: 'viewer',
    });

    expect(assertLibraryAccess).toHaveBeenCalledWith(
      mockCtx.user,
      'lib-1',
      'owner',
      {allowAdminOverride: true},
    );
    expect(upsertCollaborator).toHaveBeenCalledWith(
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
    vi.mocked(assertLibraryAccess).mockResolvedValue({
      role: 'editor',
      userId: 'user-123',
    });
    vi.mocked(listAllowedDuplicates).mockResolvedValueOnce({
      allowedDuplicateGroups: [],
    });
    vi.mocked(allowDuplicateGroup).mockResolvedValueOnce({
      success: true,
      id: 'dup-1',
    });

    const caller = libraryRouter.createCaller(mockCtx);
    await caller.listAllowedDuplicates({libraryId: 'lib-1'});
    expect(listAllowedDuplicates).toHaveBeenCalledWith('lib-1');

    await caller.allowDuplicateGroup({
      libraryId: 'lib-1',
      bookIds: ['b1', 'b2'],
    });
    expect(allowDuplicateGroup).toHaveBeenCalledWith('lib-1', ['b1', 'b2']);
  });

  it('calls LibraryService.resetMetadata with canonical metadataType and editor role check', async () => {
    vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
      role: 'editor',
      userId: 'user-123',
    });
    vi.mocked(resetMetadata).mockResolvedValueOnce({
      count: 7,
    });

    const caller = libraryRouter.createCaller(mockCtx);
    const res = await caller.resetMetadata({
      libraryId: 'lib-1',
      metadataType: 'series',
    });

    expect(resetMetadata).toHaveBeenCalledWith(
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
    vi.mocked(assertLibraryAccess).mockResolvedValue({
      role: 'editor',
      userId: 'editor-1',
    });
    vi.mocked(resetMetadata).mockResolvedValueOnce({count: 3});
    vi.mocked(allowDuplicateGroup).mockResolvedValueOnce({
      success: true,
      id: 'dup-1',
    });
    const editorCaller = libraryRouter.createCaller({
      ...nonAdminEditorCtx,
      libraryAccessCache: new Map(),
    });
    await expect(
      editorCaller.resetMetadata({libraryId: 'lib-1', metadataType: 'series'}),
    ).resolves.toEqual({count: 3});
    const editorCallerDup = libraryRouter.createCaller({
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

  it('calls renderLibraryHero with hasAiPlan and updateLibrary with heroConfig', async () => {
    vi.mocked(assertLibraryAccess).mockResolvedValue({
      role: 'editor',
      userId: 'user-123',
    });
    const mockHeroConfig = {
      style: 'duotone_press' as const,
      seed: 19,
      source: 'rendered' as const,
      renderId: 'r_duotone_19',
      renditions: {
        panorama: 'https://storage.example.com/duotone-panorama.webp',
        standard: 'https://storage.example.com/duotone-standard.webp',
        compact: 'https://storage.example.com/duotone-compact.webp',
      },
      featured: [
        {
          bookId: 'b1',
          title: 'Ways of Seeing',
          coverUrl: 'https://covers.example.com/seeing.jpg',
        },
      ],
    };
    vi.mocked(renderLibraryHero).mockResolvedValueOnce({
      heroConfig: mockHeroConfig,
    });
    vi.mocked(updateLibrary).mockResolvedValueOnce({
      success: true,
    });

    const caller = libraryRouter.createCaller(mockCtx);
    const rendered = await caller.renderHero({
      libraryId: 'lib-1',
      style: 'duotone_press',
      reshuffle: true,
    });

    expect(renderLibraryHero).toHaveBeenCalledWith('lib-1', {
      style: 'duotone_press',
      reshuffle: true,
      hasAiPlan: true,
    });
    expect(rendered.heroConfig).toEqual(mockHeroConfig);

    await caller.update({
      libraryId: 'lib-1',
      heroConfig: mockHeroConfig,
    });
    expect(updateLibrary).toHaveBeenCalledWith(
      'user-123',
      SUPERADMIN_EMAIL,
      'lib-1',
      {heroConfig: mockHeroConfig},
      {skipAccessCheck: true, callerRole: 'editor'},
    );
  });
});
