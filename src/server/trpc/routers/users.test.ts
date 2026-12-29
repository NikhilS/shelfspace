import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth';
import {
  completeUserOnboarding,
  getUserProfile,
  syncUserProfile,
} from '../../services/userService';
import {usersRouter} from './users';

vi.mock('../../services/userService', () => ({
  getUserProfile: vi.fn(),
  syncUserProfile: vi.fn(),
  completeUserOnboarding: vi.fn(),
}));

describe('usersRouter (AIP-156 /users/me singleton)', () => {
  const createCaller = (ctx: Partial<SecurityContext>) =>
    usersRouter.createCaller(ctx as SecurityContext);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthenticated getMe calls and returns zero-Firestore waitlisted snapshot when !isAppAllowed', async () => {
    const anon = createCaller({
      user: null,
      isAppAllowed: false,
      isAdmin: false,
    });
    await expect(anon.getMe()).rejects.toMatchObject({code: 'UNAUTHORIZED'});

    const waitlisted = createCaller({
      user: {uid: 'u-wait', email: 'wait@example.com', displayName: 'Waiter'},
      isAppAllowed: false,
      isAdmin: false,
    });
    const res = await waitlisted.getMe();
    expect(res).toEqual({
      user: {uid: 'u-wait', email: 'wait@example.com', displayName: 'Waiter'},
      isAppAllowed: false,
      isAdmin: false,
      hasAiPlan: false,
      displayName: 'Waiter',
      onboardingCompletedAt: null,
    });
    expect(getUserProfile).not.toHaveBeenCalled();
  });

  it('hydrates permissions + onboarding profile in one getMe round-trip and supports masked updateMe', async () => {
    vi.mocked(getUserProfile).mockResolvedValue({
      uid: 'u-1',
      email: 'reader@example.com',
      displayName: 'Curator Ada',
      onboardingCompletedAt: '2026-12-29T00:00:00.000Z',
    });

    const authed = createCaller({
      user: {uid: 'u-1', email: 'reader@example.com', displayName: 'Ada'},
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: true,
    });

    const me = await authed.getMe();
    expect(me).toEqual({
      user: {uid: 'u-1', email: 'reader@example.com', displayName: 'Ada'},
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: true,
      displayName: 'Curator Ada',
      onboardingCompletedAt: '2026-12-29T00:00:00.000Z',
    });

    vi.mocked(completeUserOnboarding).mockResolvedValueOnce({
      success: true,
      onboardingCompletedAt: '2026-12-29T01:00:00.000Z',
    });
    await authed.updateMe({
      completeOnboarding: true,
      displayName: 'Ignored By Mask',
      updateMask: ['completeOnboarding'],
    });
    expect(syncUserProfile).not.toHaveBeenCalled();
    expect(completeUserOnboarding).toHaveBeenCalledWith(
      expect.objectContaining({uid: 'u-1', displayName: 'Ada'}),
    );
  });
});
