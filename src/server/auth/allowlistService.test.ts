import {describe, it, expect, vi, beforeEach} from 'vitest';
import {
  clearAllowlistCache,
  getAllowlistPermissions,
  setAllowlistCache,
  getAllowlistPermissionsBulk,
  updateAllowlistUserAiPlan,
} from './allowlistService';
import {SUPERADMIN_EMAIL} from './superAdmin';

const mockDocGet = vi.fn();
const mockDocSet = vi.fn();
const mockDocUpdate = vi.fn();
const mockGetAll = vi.fn(
  async (...refs: Array<{get: () => Promise<unknown>}>) =>
    Promise.all(refs.map(r => r.get())),
);
const mockBatchSet = vi.fn();
const mockBatchCommit = vi.fn().mockResolvedValue(undefined);
const mockDoc = vi.fn(() => ({
  get: mockDocGet,
  set: mockDocSet,
  update: mockDocUpdate,
}));
const mockFirestore = vi.fn(() => ({
  doc: mockDoc,
  collection: vi.fn(() => ({
    doc: mockDoc,
  })),
  getAll: mockGetAll,
  batch: () => ({
    set: mockBatchSet,
    commit: mockBatchCommit,
  }),
}));

vi.mock('../services/firebaseAdmin', () => ({
  getAdminDb: () => mockFirestore(),
  FieldValue: {
    serverTimestamp: () => 'MOCK_TIMESTAMP',
  },
}));

describe('AllowlistService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDocGet.mockReset();
    mockGetAll.mockClear();
    clearAllowlistCache();
  });

  it('returns isAppAllowed: true, isAdmin: true, hasAiPlan: true for superadmin email without querying DB', async () => {
    const res = await getAllowlistPermissions(SUPERADMIN_EMAIL);
    expect(res).toEqual({
      isAppAllowed: true,
      isAdmin: true,
      hasAiPlan: true,
    });
    expect(mockDoc).not.toHaveBeenCalled();
  });

  it('returns isAppAllowed: false, isAdmin: false, hasAiPlan: false for empty or null email', async () => {
    const res1 = await getAllowlistPermissions(null);
    expect(res1).toEqual({
      isAppAllowed: false,
      isAdmin: false,
      hasAiPlan: false,
    });

    const res2 = await getAllowlistPermissions('');
    expect(res2).toEqual({
      isAppAllowed: false,
      isAdmin: false,
      hasAiPlan: false,
    });
    expect(mockDoc).not.toHaveBeenCalled();
  });

  it('queries Firestore for regular user and returns permissions with default hasAiPlan: false', async () => {
    mockDocGet.mockResolvedValueOnce({
      exists: true,
      data: () => ({role: 'user'}),
    });

    const res = await getAllowlistPermissions('reader@example.com');
    expect(res).toEqual({
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: false,
    });
    expect(mockDoc).toHaveBeenCalledWith(
      'appSettings/allowlist/users/reader@example.com',
    );
  });

  it('returns hasAiPlan: true for regular user when hasAiPlan is enabled on document', async () => {
    mockDocGet.mockResolvedValueOnce({
      exists: true,
      data: () => ({role: 'user', hasAiPlan: true}),
    });

    const res = await getAllowlistPermissions('ai-reader@example.com');
    expect(res).toEqual({
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: true,
    });
  });

  it('identifies admin users when role is admin and grants hasAiPlan: true', async () => {
    mockDocGet.mockResolvedValueOnce({
      exists: true,
      data: () => ({role: 'admin'}),
    });

    const res = await getAllowlistPermissions('admin@example.com');
    expect(res).toEqual({
      isAppAllowed: true,
      isAdmin: true,
      hasAiPlan: true,
    });
  });

  it('returns not allowed if user document does not exist', async () => {
    mockDocGet.mockResolvedValueOnce({
      exists: false,
    });

    const res = await getAllowlistPermissions('stranger@example.com');
    expect(res).toEqual({
      isAppAllowed: false,
      isAdmin: false,
      hasAiPlan: false,
    });
  });

  it('caches permissions in-memory and avoids repeated DB lookups', async () => {
    mockDocGet.mockResolvedValueOnce({
      exists: true,
      data: () => ({role: 'user'}),
    });

    const res1 = await getAllowlistPermissions('cached@example.com');
    expect(res1).toEqual({
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: false,
    });
    expect(mockDocGet).toHaveBeenCalledTimes(1);

    // Second call should hit in-memory cache
    const res2 = await getAllowlistPermissions('cached@example.com');
    expect(res2).toEqual({
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: false,
    });
    expect(mockDocGet).toHaveBeenCalledTimes(1);
  });

  it('allows manual cache setting via setCache and clearing via clearCache', async () => {
    setAllowlistCache('manual@example.com', {
      isAppAllowed: true,
      isAdmin: true,
      hasAiPlan: true,
    });

    const res1 = await getAllowlistPermissions('manual@example.com');
    expect(res1).toEqual({
      isAppAllowed: true,
      isAdmin: true,
      hasAiPlan: true,
    });
    expect(mockDocGet).not.toHaveBeenCalled();

    clearAllowlistCache();
    mockDocGet.mockResolvedValueOnce({
      exists: false,
    });

    const res2 = await getAllowlistPermissions('manual@example.com');
    expect(res2).toEqual({
      isAppAllowed: false,
      isAdmin: false,
      hasAiPlan: false,
    });
    expect(mockDocGet).toHaveBeenCalledTimes(1);
  });

  it('resolves permissions in bulk via getPermissionsBulk using L1 cache and a single db.getAll call for misses', async () => {
    setAllowlistCache('cached@example.com', {
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: true,
    });

    mockGetAll.mockResolvedValueOnce([
      {
        exists: true,
        data: () => ({role: 'admin'}),
      },
      {
        exists: false,
      },
    ]);

    const resultMap = await getAllowlistPermissionsBulk([
      SUPERADMIN_EMAIL,
      'cached@example.com',
      'admin-miss@example.com',
      'stranger-miss@example.com',
    ]);

    expect(mockGetAll).toHaveBeenCalledTimes(1);
    expect(mockDoc).toHaveBeenCalledTimes(2);
    expect(resultMap.get(SUPERADMIN_EMAIL.toLowerCase().trim())).toEqual({
      isAppAllowed: true,
      isAdmin: true,
      hasAiPlan: true,
    });
    expect(resultMap.get('cached@example.com')).toEqual({
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: true,
    });
    expect(resultMap.get('admin-miss@example.com')).toEqual({
      isAppAllowed: true,
      isAdmin: true,
      hasAiPlan: true,
    });
    expect(resultMap.get('stranger-miss@example.com')).toEqual({
      isAppAllowed: false,
      isAdmin: false,
      hasAiPlan: false,
    });
  });

  it('throws SERVICE_UNAVAILABLE on transient Firestore failures instead of silently locking out users', async () => {
    mockDocGet.mockRejectedValueOnce(new Error('14 UNAVAILABLE: transient'));

    await expect(
      getAllowlistPermissions('outage@example.com'),
    ).rejects.toMatchObject({code: 'SERVICE_UNAVAILABLE'});
  });

  it('rejects updateUserAiPlan with NOT_FOUND when the user is not on the allowlist', async () => {
    mockDocGet.mockResolvedValueOnce({exists: false});

    await expect(
      updateAllowlistUserAiPlan('stranger@example.com', true),
    ).rejects.toMatchObject({code: 'NOT_FOUND'});
    expect(mockDocSet).not.toHaveBeenCalled();
    expect(mockDocUpdate).not.toHaveBeenCalled();
  });

  it('coalesces concurrent cold getAllowlistPermissions calls for the same email into 1 Firestore read', async () => {
    clearAllowlistCache();
    mockDocGet.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          setTimeout(
            () =>
              resolve({
                exists: true,
                data: () => ({role: 'user', hasAiPlan: true}),
              }),
            15,
          );
        }),
    );

    const results = await Promise.all(
      Array.from({length: 6}, () =>
        getAllowlistPermissions('BurstReader@Example.com'),
      ),
    );

    expect(mockDocGet).toHaveBeenCalledTimes(1);
    for (const perm of results) {
      expect(perm).toEqual({
        isAppAllowed: true,
        isAdmin: false,
        hasAiPlan: true,
      });
    }
  });
});
