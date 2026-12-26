import type * as libraryServiceModule from '../../services/library';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {enrichmentApiRouter} from './enrichmentApi';
import {EnrichmentService} from '../../services/enrichmentService';
import {enrichmentJobCoordinator} from '../../services/enrichmentJobCoordinator';
import {PermissionService} from '../../auth/permissions';
import type {SecurityContext} from '../../auth/types';
import {SUPERADMIN_EMAIL} from '../../auth/superAdmin';

import {
  adjudicateDuplicateGroups,
  geminiDecisionProvider,
} from '../../services/gemini';
import {LibraryService} from '../../services/library';

vi.mock('../../services/enrichmentService', () => ({
  EnrichmentService: {
    triggerBatchEnrichment: vi.fn(),
  },
}));

vi.mock('../../services/enrichmentJobCoordinator', () => ({
  enrichmentJobCoordinator: {
    startJob: vi.fn(),
    cancelJob: vi.fn(),
    getJobStatus: vi.fn(),
  },
}));

vi.mock('../../services/gemini', () => ({
  adjudicateDuplicateGroups: vi.fn(),
  geminiDecisionProvider: {
    isAvailable: vi.fn(() => true),
  },
}));

vi.mock('../../services/library', async importOriginal => {
  const actual = await importOriginal<typeof libraryServiceModule>();
  return {
    ...actual,
    LibraryService: {
      auditPlaceholderCovers: vi.fn(),
    },
  };
});

vi.mock('../../auth/permissions', () => ({
  PermissionService: {
    verifyLibraryAccess: vi.fn(),
  },
}));

describe('enrichmentApiRouter', () => {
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

  it('triggers batch enrichment with normalized enrichmentType and editor access check', async () => {
    vi.mocked(PermissionService.verifyLibraryAccess).mockResolvedValueOnce({
      role: 'editor',
      userId: 'user-123',
    });
    vi.mocked(EnrichmentService.triggerBatchEnrichment).mockResolvedValueOnce({
      enrichedCount: 2,
      failedCount: 0,
      results: [],
    } as unknown as Awaited<
      ReturnType<typeof EnrichmentService.triggerBatchEnrichment>
    >);

    const caller = enrichmentApiRouter.createCaller(mockCtx);
    const res = await caller.trigger({
      libraryId: 'lib-1',
      enrichmentType: 'genre',
      bookIds: ['b1', 'b2'],
      overwrite: true,
    });

    expect(PermissionService.verifyLibraryAccess).toHaveBeenCalledWith(
      mockCtx.user,
      'lib-1',
      'editor',
      {allowAdminOverride: true},
    );
    expect(EnrichmentService.triggerBatchEnrichment).toHaveBeenCalledWith(
      'user-123',
      SUPERADMIN_EMAIL,
      {
        libraryId: 'lib-1',
        enrichmentType: 'genre',
        bookIds: ['b1', 'b2'],
        overwrite: true,
        customGenres: undefined,
        allowAiFallback: true,
      },
      {skipAccessCheck: true},
    );
    expect(res).toEqual({
      enrichedCount: 2,
      failedCount: 0,
      results: [],
    });
  });

  it('starts and queries background enrichment jobs via enrichmentJobCoordinator', async () => {
    vi.mocked(PermissionService.verifyLibraryAccess).mockResolvedValue({
      role: 'editor',
      userId: 'user-123',
    });
    vi.mocked(enrichmentJobCoordinator.startJob).mockResolvedValueOnce({
      jobId: 'job-1',
      status: 'running',
      totalBooks: 2,
    } as unknown as Awaited<
      ReturnType<typeof enrichmentJobCoordinator.startJob>
    >);
    vi.mocked(enrichmentJobCoordinator.getJobStatus).mockResolvedValueOnce({
      activeJob: null,
    } as unknown as Awaited<
      ReturnType<typeof enrichmentJobCoordinator.getJobStatus>
    >);

    const caller = enrichmentApiRouter.createCaller(mockCtx);
    const startRes = await caller.startJob({
      libraryId: 'lib-1',
      enrichmentType: 'genre',
      bookIds: ['b1', 'b2'],
    });
    expect(startRes.jobId).toBe('job-1');

    const statusRes = await caller.getJobStatus({libraryId: 'lib-1'});
    expect(statusRes).toEqual({activeJob: null});
  });

  it('blocks pure-AI enrichment flows (geo, temporal, genre, embedding) for standard users without AI Plan', async () => {
    vi.mocked(PermissionService.verifyLibraryAccess).mockResolvedValue({
      role: 'editor',
      userId: 'user-standard',
    });

    const nonAiCtx: SecurityContext = {
      req: {} as SecurityContext['req'],
      res: {} as SecurityContext['res'],
      user: {
        uid: 'user-standard',
        email: 'reader@example.com',
      },
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: false,
    };

    const caller = enrichmentApiRouter.createCaller(nonAiCtx);
    await expect(
      caller.trigger({
        libraryId: 'lib-1',
        enrichmentType: 'geo',
        bookIds: ['b1'],
      }),
    ).rejects.toThrow(/AI Plan required/);
    expect(EnrichmentService.triggerBatchEnrichment).not.toHaveBeenCalled();
  });

  it('allows hybrid catalog enrichment (synopsis, authorBio, series, coverImage) with allowAiFallback: false when hasAiPlan is false', async () => {
    vi.mocked(PermissionService.verifyLibraryAccess).mockResolvedValueOnce({
      role: 'editor',
      userId: 'user-standard',
    });
    vi.mocked(EnrichmentService.triggerBatchEnrichment).mockResolvedValueOnce({
      enrichedCount: 1,
      failedCount: 0,
      results: [],
    } as unknown as Awaited<
      ReturnType<typeof EnrichmentService.triggerBatchEnrichment>
    >);

    const nonAiCtx: SecurityContext = {
      req: {} as SecurityContext['req'],
      res: {} as SecurityContext['res'],
      user: {
        uid: 'user-standard',
        email: 'reader@example.com',
      },
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: false,
    };

    const caller = enrichmentApiRouter.createCaller(nonAiCtx);
    await caller.trigger({
      libraryId: 'lib-1',
      enrichmentType: 'synopsis',
      bookIds: ['b1'],
    });

    expect(EnrichmentService.triggerBatchEnrichment).toHaveBeenCalledWith(
      'user-standard',
      'reader@example.com',
      expect.objectContaining({
        libraryId: 'lib-1',
        enrichmentType: 'synopsis',
        allowAiFallback: false,
      }),
      {skipAccessCheck: true},
    );
  });

  it('adjudicates fuzzy duplicate groups via Gemini Decisions for AI-enabled users and falls back cleanly without AI plan', async () => {
    vi.mocked(PermissionService.verifyLibraryAccess).mockResolvedValue({
      role: 'viewer',
      userId: 'user-123',
    });
    vi.mocked(geminiDecisionProvider.isAvailable).mockReturnValue(true);
    vi.mocked(adjudicateDuplicateGroups).mockResolvedValueOnce([
      {
        groupKey: 'fuzzy_0',
        isDuplicate: false,
        calibratedConfidence: 8,
        preferredSurvivorId: 'b1',
      },
    ]);

    const caller = enrichmentApiRouter.createCaller(mockCtx);
    const aiRes = await caller.adjudicateDuplicates({
      libraryId: 'lib-1',
      groups: [
        {
          groupKey: 'fuzzy_0',
          books: [
            {id: 'b1', title: 'Dune: Book One', author: 'Frank Herbert'},
            {
              id: 'b2',
              title: 'Dune Messiah: Book Two',
              author: 'Frank Herbert',
            },
          ],
        },
      ],
    });
    expect(adjudicateDuplicateGroups).toHaveBeenCalledTimes(1);
    expect(aiRes.results).toEqual([
      {
        groupKey: 'fuzzy_0',
        isDuplicate: false,
        calibratedConfidence: 8,
        preferredSurvivorId: 'b1',
      },
    ]);

    const nonAiCtx: SecurityContext = {
      req: {} as SecurityContext['req'],
      res: {} as SecurityContext['res'],
      user: {
        uid: 'user-standard',
        email: 'reader@example.com',
      },
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: false,
    };

    const nonAiCaller = enrichmentApiRouter.createCaller(nonAiCtx);
    const fallbackRes = await nonAiCaller.adjudicateDuplicates({
      libraryId: 'lib-1',
      groups: [
        {
          groupKey: 'fuzzy_1',
          books: [
            {id: 'b3', title: 'Neuromancer', author: 'William Gibson'},
            {id: 'b4', title: 'Neuromancer (Ace)', author: 'William Gibson'},
          ],
        },
      ],
    });
    expect(adjudicateDuplicateGroups).toHaveBeenCalledTimes(1);
    expect(fallbackRes.results).toEqual([
      {
        groupKey: 'fuzzy_1',
        isDuplicate: true,
        calibratedConfidence: 88,
        preferredSurvivorId: 'b3',
      },
    ]);

    vi.mocked(PermissionService.verifyLibraryAccess).mockResolvedValueOnce({
      role: 'editor',
      userId: 'user-123',
    });
    vi.mocked(LibraryService.auditPlaceholderCovers).mockResolvedValueOnce({
      scannedCount: 4,
      clearedCount: 1,
      clearedBookIds: ['b1'],
    });
    await caller.auditPlaceholderCovers({
      libraryId: 'lib-1',
      enableVisualAudit: true,
    });
    expect(LibraryService.auditPlaceholderCovers).toHaveBeenCalledWith(
      'user-123',
      SUPERADMIN_EMAIL,
      'lib-1',
      {skipAccessCheck: true, enableVisualAudit: true},
    );
  });
});
