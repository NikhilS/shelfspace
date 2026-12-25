import {describe, it, expect, vi, beforeEach} from 'vitest';
import {userRouter} from './user';
import {UserService} from '../../services/userService';
import {auditAndSweepLegacySchema} from '../../services/legacyQuarantine';
import type {SecurityContext} from '../../auth/types';

vi.mock('../../services/userService', () => ({
  UserService: {
    syncProfile: vi.fn(),
  },
}));

vi.mock('../../services/legacyQuarantine', () => ({
  auditAndSweepLegacySchema: vi.fn(),
}));

const userCtx: SecurityContext = {
  req: {} as SecurityContext['req'],
  res: {} as SecurityContext['res'],
  user: {
    uid: 'user-123',
    email: 'reader@example.com',
    displayName: 'Reader One',
    photoURL: 'https://example.com/avatar.png',
  },
  isAdmin: false,
  isAppAllowed: true,
};

const adminCtx: SecurityContext = {
  ...userCtx,
  isAdmin: true,
};

const unauthCtx: SecurityContext = {
  req: {} as SecurityContext['req'],
  res: {} as SecurityContext['res'],
  user: null,
  isAdmin: false,
  isAppAllowed: false,
};

describe('userRouter tRPC procedures & security boundaries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthenticated callers with UNAUTHORIZED', async () => {
    const caller = userRouter.createCaller(unauthCtx);
    await expect(
      caller.syncProfile({displayName: 'Anon'}),
    ).rejects.toMatchObject({code: 'UNAUTHORIZED'});
  });

  it('syncs the authenticated user profile using ctx.user.uid even if a spoofed uid is passed', async () => {
    vi.mocked(UserService.syncProfile).mockResolvedValue({success: true});
    const caller = userRouter.createCaller(userCtx);

    const res = await caller.syncProfile({
      uid: 'other-user-999',
      displayName: 'Updated Name',
    });
    expect(res).toEqual({success: true});
    expect(UserService.syncProfile).toHaveBeenCalledWith({
      uid: 'user-123',
      email: 'reader@example.com',
      displayName: 'Updated Name',
      photoURL: 'https://example.com/avatar.png',
    });
  });

  it('enforces admin-only RBAC on auditLegacySchema and delegates when authorized', async () => {
    const nonAdminCaller = userRouter.createCaller(userCtx);
    await expect(
      nonAdminCaller.auditLegacySchema({dryRun: true}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});

    const mockReport = {
      dryRun: true,
      allClean: true,
      checkedAtIso: '2026-12-10T19:00:00.000Z',
      collections: {
        libraries: {scanned: 2, legacyFound: 0, healed: 0},
        books: {scanned: 15, legacyFound: 0, healed: 0},
        bookDetails: {scanned: 15, legacyFound: 0, healed: 0},
        jobs: {scanned: 3, legacyFound: 0, healed: 0},
        users: {scanned: 1, legacyFound: 0, healed: 0},
        readingStates: {scanned: 8, legacyFound: 0, healed: 0},
      },
    };
    vi.mocked(auditAndSweepLegacySchema).mockResolvedValueOnce(mockReport);

    const adminCaller = userRouter.createCaller(adminCtx);
    const res = await adminCaller.auditLegacySchema({dryRun: true});
    expect(res).toEqual(mockReport);
    expect(auditAndSweepLegacySchema).toHaveBeenCalledWith({dryRun: true});
  });
});
