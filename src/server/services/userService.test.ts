import {describe, it, expect, vi, beforeEach} from 'vitest';
import {
  completeUserOnboarding,
  syncUserProfile,
  getUserProfile,
} from './userService';
import {getAdminDb} from './firebaseAdmin';

vi.mock('./firebaseAdmin', () => ({
  getAdminDb: vi.fn(),
  formatFirestoreAdminError: (err: unknown) => String(err),
}));

describe('UserService unit suite', () => {
  const getMock = vi.fn();
  const setMock = vi.fn();
  const updateMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getAdminDb).mockReturnValue({
      collection: vi.fn(() => ({
        doc: vi.fn(() => ({
          get: getMock,
          set: setMock,
          update: updateMock,
        })),
      })),
    } as unknown as ReturnType<typeof getAdminDb>);
  });

  it('creates a new user document when none exists and updates when it already exists', async () => {
    // 1. Missing uid returns early
    expect(await syncUserProfile({uid: ''})).toEqual({success: true});
    expect(getMock).not.toHaveBeenCalled();

    // 2. New user -> set()
    getMock.mockResolvedValueOnce({exists: false});
    await syncUserProfile({
      uid: 'u-1',
      email: 'u1@example.com',
      displayName: 'User 1',
    });
    expect(setMock).toHaveBeenCalledTimes(1);
    expect(setMock.mock.calls[0][0]).toMatchObject({
      uid: 'u-1',
      email: 'u1@example.com',
      displayName: 'User 1',
    });

    // 3. Existing user -> update()
    getMock.mockResolvedValueOnce({exists: true});
    await syncUserProfile({
      uid: 'u-1',
      email: 'u1@example.com',
      displayName: 'User 1 Updated',
    });
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock.mock.calls[0][0]).toMatchObject({
      email: 'u1@example.com',
      displayName: 'User 1 Updated',
    });
  });

  it('handles Firestore errors gracefully in syncProfile and getProfile', async () => {
    getMock.mockRejectedValueOnce(new Error('Firestore offline'));
    expect(await syncUserProfile({uid: 'u-1'})).toEqual({
      success: true,
    });

    getMock.mockResolvedValueOnce({exists: false});
    expect(await getUserProfile('u-missing')).toBeNull();

    getMock.mockResolvedValueOnce({
      exists: true,
      id: 'u-1',
      data: () => ({email: 'u1@example.com'}),
    });
    expect(await getUserProfile('u-1')).toEqual({
      uid: 'u-1',
      email: 'u1@example.com',
    });

    getMock.mockRejectedValueOnce(new Error('Read error'));
    expect(await getUserProfile('u-1')).toBeNull();
  });

  it('marks onboarding completed idempotently and normalizes onboardingCompletedAt on read', async () => {
    expect(await completeUserOnboarding({uid: ''})).toMatchObject({
      success: true,
    });

    // New user document created with onboardingCompletedAt
    getMock.mockResolvedValueOnce({exists: false});
    const createdRes = await completeUserOnboarding({
      uid: 'u-new',
      email: 'new@example.com',
      displayName: 'New Reader',
    });
    expect(createdRes.success).toBe(true);
    expect(typeof createdRes.onboardingCompletedAt).toBe('string');
    expect(setMock).toHaveBeenCalledTimes(1);
    expect(setMock.mock.calls[0][0]).toMatchObject({
      uid: 'u-new',
      onboardingCompletedAt: createdRes.onboardingCompletedAt,
    });

    // Existing user without onboardingCompletedAt -> updates once
    getMock.mockResolvedValueOnce({
      exists: true,
      id: 'u-existing',
      data: () => ({email: 'existing@example.com'}),
    });
    const updatedRes = await completeUserOnboarding({uid: 'u-existing'});
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock.mock.calls[0][0]).toMatchObject({
      onboardingCompletedAt: updatedRes.onboardingCompletedAt,
    });

    // Existing user already completed -> preserves original timestamp without writing
    getMock.mockResolvedValueOnce({
      exists: true,
      id: 'u-existing',
      data: () => ({
        email: 'existing@example.com',
        onboardingCompletedAt: '2026-12-01T10:00:00.000Z',
      }),
    });
    const idempotentRes = await completeUserOnboarding({uid: 'u-existing'});
    expect(idempotentRes).toEqual({
      success: true,
      onboardingCompletedAt: '2026-12-01T10:00:00.000Z',
    });
    expect(updateMock).toHaveBeenCalledTimes(1);

    // Read normalization preserves onboardingCompletedAt
    getMock.mockResolvedValueOnce({
      exists: true,
      id: 'u-existing',
      data: () => ({
        email: 'existing@example.com',
        onboardingCompletedAt: '2026-12-01T10:00:00.000Z',
      }),
    });
    expect(await getUserProfile('u-existing')).toEqual({
      uid: 'u-existing',
      email: 'existing@example.com',
      onboardingCompletedAt: '2026-12-01T10:00:00.000Z',
    });
  });
});
