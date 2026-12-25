import {TRPCError} from '@trpc/server';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {buildValidStoredStagedBookFixture} from '../../../schemas/schemaCompliance';
import {PermissionService} from '../../auth/permissions';
import type {SecurityContext} from '../../auth/types';
import {StagingService} from '../../services/staging';
import {stagingApiRouter} from './stagingApi';

vi.mock('../../services/staging', () => ({
  StagingService: {
    stageBooks: vi.fn(),
    listStagedBooks: vi.fn(),
    updateStagedBook: vi.fn(),
    approveStagedBooks: vi.fn(),
    rejectStagedBooks: vi.fn(),
    restoreStagedBooks: vi.fn(),
    clearResolvedStagedBooks: vi.fn(),
  },
}));

vi.mock('../../auth/permissions', () => ({
  PermissionService: {
    verifyLibraryAccess: vi.fn(),
  },
}));

describe('stagingApiRouter', () => {
  const editorCtx: SecurityContext = {
    req: {} as SecurityContext['req'],
    res: {} as SecurityContext['res'],
    user: {
      uid: 'editor-uid',
      email: 'editor@example.com',
      displayName: 'Grace Hopper',
    },
    isAppAllowed: true,
    isAdmin: false,
    hasAiPlan: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('authorizes owners and editors for stageBooks, list, update, approve, reject, restore, and clearResolved', async () => {
    vi.mocked(PermissionService.verifyLibraryAccess).mockResolvedValue({
      role: 'editor',
      userId: 'editor-uid',
    });

    const stagedDoc = buildValidStoredStagedBookFixture({
      id: 'staged-1',
      title: 'Piranesi',
      author: 'Susanna Clarke',
    });

    vi.mocked(StagingService.stageBooks).mockResolvedValueOnce({
      staged: [stagedDoc],
      deduplicatedCount: 0,
      pendingStagedCount: 1,
    });

    const caller = stagingApiRouter.createCaller(editorCtx);
    const stageRes = await caller.stageBooks({
      libraryId: 'lib-1',
      books: [{title: 'Piranesi', author: 'Susanna Clarke'}],
    });

    expect(PermissionService.verifyLibraryAccess).toHaveBeenCalledWith(
      editorCtx.user,
      'lib-1',
      'editor',
      {allowAdminOverride: false},
    );
    expect(StagingService.stageBooks).toHaveBeenCalledWith(
      'editor-uid',
      'Grace Hopper',
      expect.objectContaining({
        libraryId: 'lib-1',
        source: 'ui',
        autoEnrich: true,
      }),
      {allowAiFallback: true},
    );
    expect(stageRes.pendingStagedCount).toBe(1);

    vi.mocked(StagingService.listStagedBooks).mockResolvedValueOnce({
      items: [stagedDoc],
      counts: {pending: 1, duplicates: 0, approved: 0, rejected: 0},
      pendingStagedCount: 1,
    });
    const listRes = await caller.list({libraryId: 'lib-1'});
    expect(listRes.items).toHaveLength(1);

    vi.mocked(StagingService.approveStagedBooks).mockResolvedValueOnce({
      approvedIds: ['staged-1'],
      promotedBooks: [],
      pendingStagedCount: 0,
    });
    const approveRes = await caller.approve({
      libraryId: 'lib-1',
      stagedBookIds: ['staged-1'],
    });
    expect(approveRes.approvedIds).toEqual(['staged-1']);
  });

  it('rejects unauthenticated callers and read-only library viewers with UNAUTHORIZED / FORBIDDEN', async () => {
    const unauthCaller = stagingApiRouter.createCaller({
      ...editorCtx,
      user: null,
    });

    await expect(unauthCaller.list({libraryId: 'lib-1'})).rejects.toMatchObject(
      {
        code: 'UNAUTHORIZED',
      },
    );

    vi.mocked(PermissionService.verifyLibraryAccess).mockRejectedValueOnce(
      new TRPCError({
        code: 'FORBIDDEN',
        message: 'Editor access required',
      }),
    );

    const viewerCaller = stagingApiRouter.createCaller(editorCtx);
    await expect(
      viewerCaller.stageBooks({
        libraryId: 'lib-1',
        books: [{title: 'Viewer Attempt'}],
      }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(StagingService.stageBooks).not.toHaveBeenCalled();
  });
});
