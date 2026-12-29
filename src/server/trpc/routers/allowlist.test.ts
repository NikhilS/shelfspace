import {beforeEach, describe, expect, it, vi} from 'vitest';
import {
  listAllowlistUsers,
  removeAllowlistUser,
  upsertAllowlistUser,
  type SecurityContext,
} from '../../auth';
import {allowlistRouter} from './allowlist';

vi.mock('../../auth', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    listAllowlistUsers: vi.fn(),
    upsertAllowlistUser: vi.fn(),
    removeAllowlistUser: vi.fn(),
  };
});

describe('allowlistRouter', () => {
  const createCaller = (isAdmin: boolean) =>
    allowlistRouter.createCaller({
      user: {uid: 'u-1', email: 'admin@example.com'},
      isAppAllowed: true,
      isAdmin,
      hasAiPlan: isAdmin,
    } as SecurityContext);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('enforces adminProcedure RBAC and delegates list, upsert, and delete', async () => {
    const reader = createCaller(false);
    await expect(reader.list()).rejects.toMatchObject({code: 'FORBIDDEN'});

    const admin = createCaller(true);
    vi.mocked(listAllowlistUsers).mockResolvedValueOnce([
      {email: 'reader@example.com', role: 'user', hasAiPlan: true},
    ]);
    expect(await admin.list()).toEqual({
      entries: [{email: 'reader@example.com', role: 'user', hasAiPlan: true}],
    });

    vi.mocked(upsertAllowlistUser).mockResolvedValueOnce({
      email: 'reader@example.com',
      role: 'user',
      hasAiPlan: true,
    });
    expect(
      await admin.upsert({
        email: 'reader@example.com',
        hasAiPlan: true,
        updateMask: ['hasAiPlan'],
      }),
    ).toEqual({
      email: 'reader@example.com',
      role: 'user',
      hasAiPlan: true,
    });

    vi.mocked(removeAllowlistUser).mockResolvedValueOnce();
    expect(await admin.delete({email: 'Reader@Example.com'})).toEqual({
      id: 'reader@example.com',
      deleted: true,
    });
  });
});
