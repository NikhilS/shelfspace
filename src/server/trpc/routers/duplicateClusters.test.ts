import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth';
import {
  batchResolveDuplicatesWithProgress,
  dismissDuplicateCluster,
  getLibraryDuplicates,
  undoDismissDuplicateCluster,
} from '../../services/deduplication';
import {duplicateClustersRouter} from './duplicateClusters';

vi.mock('../../services/deduplication', () => ({
  getLibraryDuplicates: vi.fn(),
  batchResolveDuplicatesWithProgress: vi.fn(),
  dismissDuplicateCluster: vi.fn(),
  undoDismissDuplicateCluster: vi.fn(),
}));

describe('duplicateClustersRouter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const makeCaller = () =>
    duplicateClustersRouter.createCaller({
      user: {uid: 'u-1', email: 'editor@example.com'},
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: true,
      libraryAccessCache: new Map([['lib-1', {role: 'editor'}]]),
    } as SecurityContext);

  it('delegates getReport, unified 1..50 resolve, dismiss, and undismiss', async () => {
    const caller = makeCaller();

    vi.mocked(getLibraryDuplicates).mockResolvedValueOnce({
      libraryId: 'lib-1',
      bookClusters: [],
      authorClusters: [],
      generatedAt: '2026-12-29T00:00:00.000Z',
    } as never);
    expect(await caller.getReport({libraryId: 'lib-1'})).toMatchObject({
      libraryId: 'lib-1',
    });

    vi.mocked(batchResolveDuplicatesWithProgress).mockResolvedValueOnce({
      resolvedCount: 1,
    } as never);
    expect(
      await caller.resolve({
        libraryId: 'lib-1',
        items: [
          {
            kind: 'author',
            clusterId: 'ac-1',
            canonicalAuthor: 'P. G. Wodehouse',
            variantAuthors: ['PG Wodehouse'],
            bookIds: ['b-1', 'b-2'],
          },
        ],
      }),
    ).toMatchObject({resolvedCount: 1});

    vi.mocked(dismissDuplicateCluster).mockResolvedValueOnce({
      allowedId: 'allow-1',
    } as never);
    expect(
      await caller.dismiss({
        libraryId: 'lib-1',
        kind: 'book',
        bookIds: ['b-1', 'b-2'],
      }),
    ).toMatchObject({allowedId: 'allow-1'});

    vi.mocked(undoDismissDuplicateCluster).mockResolvedValueOnce({
      report: {libraryId: 'lib-1'},
    } as never);
    expect(
      await caller.undismiss({libraryId: 'lib-1', allowedId: 'allow-1'}),
    ).toMatchObject({report: {libraryId: 'lib-1'}});
  });
});
