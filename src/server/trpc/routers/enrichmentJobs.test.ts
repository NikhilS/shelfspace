import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth';
import {enrichmentJobCoordinator} from '../../services/enrichment-job-coordinator';
import {auditPlaceholderCovers} from '../../services/library';
import {enrichmentJobsRouter} from './enrichmentJobs';

vi.mock('../../services/enrichment-job-coordinator', () => ({
  enrichmentJobCoordinator: {
    getJobStatus: vi.fn(),
    startJob: vi.fn(),
    runAndWait: vi.fn(),
    cancelJob: vi.fn(),
  },
}));

vi.mock('../../services/library', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    auditPlaceholderCovers: vi.fn(),
  };
});

describe('enrichmentJobsRouter (AIP-151 LRO)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const makeCaller = (hasAiPlan: boolean) =>
    enrichmentJobsRouter.createCaller({
      user: {uid: 'u-1', email: 'editor@example.com'},
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan,
      libraryAccessCache: new Map([['lib-1', {role: 'editor'}]]),
    } as SecurityContext);

  it('enforces AI Plan access for AI-only enrichment types and supports async and wait:true create modes', async () => {
    const basicEditor = makeCaller(false);
    await expect(
      basicEditor.create({
        libraryId: 'lib-1',
        enrichmentTypes: ['geo'],
        bookIds: ['b-1'],
      }),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});

    const aiEditor = makeCaller(true);
    vi.mocked(enrichmentJobCoordinator.startJob).mockResolvedValueOnce({
      jobId: 'job-1',
      status: 'running',
    } as never);
    expect(
      await aiEditor.create({
        libraryId: 'lib-1',
        enrichmentTypes: ['geo'],
        bookIds: ['b-1'],
      }),
    ).toEqual({
      mode: 'running',
      job: {jobId: 'job-1', status: 'running'},
    });

    vi.mocked(enrichmentJobCoordinator.runAndWait).mockResolvedValueOnce({
      enrichedCount: 1,
    } as never);
    expect(
      await aiEditor.create({
        libraryId: 'lib-1',
        enrichmentTypes: ['coverImage'],
        bookIds: ['b-1'],
        wait: true,
      }),
    ).toEqual({
      mode: 'completed',
      result: {enrichedCount: 1},
    });

    vi.mocked(enrichmentJobCoordinator.getJobStatus).mockResolvedValueOnce(
      null,
    );
    expect(await aiEditor.get({libraryId: 'lib-1'})).toBeNull();

    vi.mocked(enrichmentJobCoordinator.cancelJob).mockResolvedValueOnce({
      cancelled: true,
    } as never);
    expect(await aiEditor.cancel({libraryId: 'lib-1'})).toEqual({
      cancelled: true,
    });

    vi.mocked(auditPlaceholderCovers).mockResolvedValueOnce({
      checkedCount: 3,
      clearedCount: 1,
    } as never);
    expect(
      await aiEditor.auditCovers({libraryId: 'lib-1', enableVisualAudit: true}),
    ).toMatchObject({clearedCount: 1});
  });
});
