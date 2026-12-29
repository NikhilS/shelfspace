import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth';
import * as adminModule from '../../services/firebaseAdmin';
import {
  approveStagedBooks,
  batchUpdateStagedBooks,
  clearResolvedStagedBooks,
  listStagedBooks,
  stageBooks,
} from '../../services/staging';
import {createFakeFirestore} from '../../testing/fakeFirestore';
import {stagedBooksRouter} from './stagedBooks';

vi.mock('../../services/staging', () => ({
  listStagedBooks: vi.fn(),
  stageBooks: vi.fn(),
  batchUpdateStagedBooks: vi.fn(),
  approveStagedBooks: vi.fn(),
  clearResolvedStagedBooks: vi.fn(),
}));

describe('stagedBooksRouter (AIP-233..234 + AIP-165 purge)', () => {
  const sampleStaged = {
    id: 'st-1',
    title: 'Piranesi',
    author: 'Susanna Clarke',
    status: 'pending' as const,
    source: 'ui' as const,
    enrichmentStatus: 'enriched' as const,
    stagedByUid: 'u-1',
    createdAt: '2026-12-29T00:00:00.000Z',
    updatedAt: '2026-12-29T00:00:00.000Z',
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const fake = createFakeFirestore();
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(fake.db);
    await fake.db
      .collection('libraries')
      .doc('lib-1')
      .set({
        name: 'Sterling Place',
        ownerId: 'owner-1',
        access: {
          'owner@example.com': 'owner',
          'editor@example.com': 'editor',
          'viewer@example.com': 'viewer',
        },
        collaboratorEmails: [
          'owner@example.com',
          'editor@example.com',
          'viewer@example.com',
        ],
        bookCount: 1,
      });
  });

  const makeCaller = (role: 'editor' | 'viewer' = 'editor') =>
    stagedBooksRouter.createCaller({
      user: {
        uid: role === 'editor' ? 'u-1' : 'u-2',
        email: role === 'editor' ? 'editor@example.com' : 'viewer@example.com',
        displayName: role === 'editor' ? 'Editor' : 'Viewer',
      },
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: true,
      libraryAccessCache: new Map(),
    } as SecurityContext);

  it('enforces editor RBAC and delegates list, batchCreate, batchUpdate, batchApprove, and purge', async () => {
    const viewer = makeCaller('viewer');
    await expect(viewer.list({libraryId: 'lib-1'})).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    const editor = makeCaller('editor');
    vi.mocked(listStagedBooks).mockResolvedValueOnce({
      items: [sampleStaged],
      counts: {pending: 1, duplicates: 0, approved: 0, rejected: 0},
      pendingStagedCount: 1,
    });
    expect((await editor.list({libraryId: 'lib-1'})).stagedBooks).toHaveLength(
      1,
    );

    vi.mocked(stageBooks).mockResolvedValueOnce({
      staged: [sampleStaged],
      deduplicatedCount: 0,
      pendingStagedCount: 1,
    });
    expect(
      (
        await editor.batchCreate({
          libraryId: 'lib-1',
          books: [{title: 'Piranesi', author: 'Susanna Clarke'}],
        })
      ).stagedBooks,
    ).toHaveLength(1);

    vi.mocked(batchUpdateStagedBooks).mockResolvedValueOnce({
      stagedBooks: [{...sampleStaged, status: 'rejected'}],
      pendingStagedCount: 0,
    });
    expect(
      (
        await editor.batchUpdate({
          libraryId: 'lib-1',
          items: [{stagedBookId: 'st-1', status: 'rejected'}],
        })
      ).pendingStagedCount,
    ).toBe(0);

    vi.mocked(approveStagedBooks).mockResolvedValueOnce({
      approvedIds: ['st-1'],
      promotedBooks: [],
      pendingStagedCount: 0,
    });
    expect(
      await editor.batchApprove({
        libraryId: 'lib-1',
        stagedBookIds: ['st-1'],
      }),
    ).toMatchObject({approvedIds: ['st-1'], pendingStagedCount: 0});

    vi.mocked(clearResolvedStagedBooks).mockResolvedValueOnce({
      deletedCount: 2,
      pendingStagedCount: 0,
    });
    expect(await editor.purge({libraryId: 'lib-1'})).toEqual({
      purgedCount: 2,
      pendingStagedCount: 0,
    });
  });
});
