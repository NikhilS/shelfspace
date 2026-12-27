import type * as libraryServiceModule from '../../services/library';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {enrichmentRouter} from './enrichment';
import {enrichmentJobCoordinator} from '../../services/enrichment-job-coordinator';
import {assertLibraryAccess} from '../../auth/permissions';
import type {SecurityContext} from '../../auth/types';
import {SUPERADMIN_EMAIL} from '../../auth/superAdmin';
import {
  adjudicateDuplicateGroups,
  geminiDecisionProvider,
} from '../../services/gemini';
import {auditPlaceholderCovers} from '../../services/library';

vi.mock('../../services/enrichment-job-coordinator', () => ({
  enrichmentJobCoordinator: {
    runAndWait: vi.fn(),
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
    auditPlaceholderCovers: vi.fn(),
  };
});

vi.mock('../../auth/permissions', () => ({
  assertLibraryAccess: vi.fn(),
}));

describe('enrichmentRouter', () => {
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

  it('triggers multi-kind awaitable DAG enrichment via enrichmentJobCoordinator.runAndWait with editor access check', async () => {
    vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
      role: 'editor',
      userId: 'user-123',
    });
    vi.mocked(enrichmentJobCoordinator.runAndWait).mockResolvedValueOnce({
      status: 'success',
      jobId: 'job-sync-1',
      enrichmentTypes: ['synopsis', 'genre'],
      processedCount: 2,
      checkedCount: 0,
      failedCount: 0,
      skippedLockedBookIds: [],
      results: [],
      snapshot: {jobId: 'job-sync-1'} as unknown as Awaited<
        ReturnType<typeof enrichmentJobCoordinator.runAndWait>
      >['snapshot'],
    });

    const caller = enrichmentRouter.createCaller(mockCtx);
    const res = await caller.trigger({
      libraryId: 'lib-1',
      enrichmentTypes: ['synopsis', 'genre'],
      bookIds: ['b1', 'b2'],
      overwrite: true,
    });

    expect(assertLibraryAccess).toHaveBeenCalledWith(
      mockCtx.user,
      'lib-1',
      'editor',
      {allowAdminOverride: true},
    );
    expect(enrichmentJobCoordinator.runAndWait).toHaveBeenCalledWith(
      'user-123',
      SUPERADMIN_EMAIL,
      {
        libraryId: 'lib-1',
        enrichmentTypes: ['synopsis', 'genre'],
        bookIds: ['b1', 'b2'],
        overwrite: true,
        customGenres: undefined,
        allowAiFallback: true,
      },
      {skipAccessCheck: true},
    );
    expect(res.processedCount).toBe(2);
    expect(res.enrichmentTypes).toEqual(['synopsis', 'genre']);
  });

  it('starts and queries background multi-kind enrichment jobs via enrichmentJobCoordinator', async () => {
    vi.mocked(assertLibraryAccess).mockResolvedValue({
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

    const caller = enrichmentRouter.createCaller(mockCtx);
    const startRes = await caller.startJob({
      libraryId: 'lib-1',
      enrichmentTypes: ['genre', 'embedding'],
      bookIds: ['b1', 'b2'],
    });
    expect(startRes.jobId).toBe('job-1');

    const statusRes = await caller.getJobStatus({libraryId: 'lib-1'});
    expect(statusRes).toEqual({activeJob: null});
  });

  it('blocks requests containing any pure-AI enrichment flow (geo, temporal, genre, embedding) for standard users without AI Plan', async () => {
    vi.mocked(assertLibraryAccess).mockResolvedValue({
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

    const caller = enrichmentRouter.createCaller(nonAiCtx);
    await expect(
      caller.trigger({
        libraryId: 'lib-1',
        enrichmentTypes: ['synopsis', 'geo'],
        bookIds: ['b1'],
      }),
    ).rejects.toThrow(/AI Plan required/);
    expect(enrichmentJobCoordinator.runAndWait).not.toHaveBeenCalled();
  });

  it('allows hybrid catalog multi-kind enrichment (synopsis, authorBio, series, coverImage) with allowAiFallback: false when hasAiPlan is false', async () => {
    vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
      role: 'editor',
      userId: 'user-standard',
    });
    vi.mocked(enrichmentJobCoordinator.runAndWait).mockResolvedValueOnce({
      status: 'success',
      jobId: 'job-hybrid-1',
      enrichmentTypes: ['synopsis', 'coverImage', 'authorBio', 'series'],
      processedCount: 1,
      checkedCount: 0,
      failedCount: 0,
      skippedLockedBookIds: [],
      results: [],
      snapshot: {jobId: 'job-hybrid-1'} as unknown as Awaited<
        ReturnType<typeof enrichmentJobCoordinator.runAndWait>
      >['snapshot'],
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

    const caller = enrichmentRouter.createCaller(nonAiCtx);
    await caller.trigger({
      libraryId: 'lib-1',
      enrichmentTypes: ['synopsis', 'coverImage', 'authorBio', 'series'],
      bookIds: ['b1'],
    });

    expect(enrichmentJobCoordinator.runAndWait).toHaveBeenCalledWith(
      'user-standard',
      'reader@example.com',
      expect.objectContaining({
        libraryId: 'lib-1',
        enrichmentTypes: ['synopsis', 'coverImage', 'authorBio', 'series'],
        allowAiFallback: false,
      }),
      {skipAccessCheck: true},
    );
  });

  it('adjudicates fuzzy duplicate groups via Gemini Decisions for AI-enabled users and falls back cleanly without AI plan', async () => {
    vi.mocked(assertLibraryAccess).mockResolvedValue({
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

    const caller = enrichmentRouter.createCaller(mockCtx);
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

    const nonAiCaller = enrichmentRouter.createCaller(nonAiCtx);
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

    vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
      role: 'editor',
      userId: 'user-123',
    });
    vi.mocked(auditPlaceholderCovers).mockResolvedValueOnce({
      scannedCount: 4,
      clearedCount: 1,
      clearedBookIds: ['b1'],
    });
    await caller.auditPlaceholderCovers({
      libraryId: 'lib-1',
      enableVisualAudit: true,
    });
    expect(auditPlaceholderCovers).toHaveBeenCalledWith(
      'user-123',
      SUPERADMIN_EMAIL,
      'lib-1',
      {skipAccessCheck: true, enableVisualAudit: true},
    );
  });
});
