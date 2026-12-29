import {describe, it, expect, vi, beforeEach} from 'vitest';
import {
  checkUsernameAvailability,
  claimUsername,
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

  it('checks Unicode username availability using the accent-folded reservation key', async () => {
    // Reserved accent-obfuscated word rejected without hitting Firestore
    const reserved = await checkUsernameAvailability('ádmín');
    expect(reserved).toMatchObject({available: false, reason: 'reserved'});
    expect(getMock).not.toHaveBeenCalled();

    // Available accented Unicode handle
    getMock.mockResolvedValueOnce({exists: false});
    const free = await checkUsernameAvailability('José');
    expect(free).toEqual({
      available: true,
      username: 'josé',
      usernameKey: 'jose',
    });

    // Taken under shared accent-folded key
    getMock.mockResolvedValueOnce({exists: true});
    const taken = await checkUsernameAvailability('jose');
    expect(taken).toMatchObject({
      available: false,
      username: 'jose',
      usernameKey: 'jose',
      reason: 'taken',
    });
  });

  it('claims a one-time Unicode username transactionally and rejects duplicates or re-claims', async () => {
    const txCreate = vi.fn();
    const txUpdate = vi.fn();
    const txGet = vi.fn();

    vi.mocked(getAdminDb).mockReturnValue({
      collection: vi.fn((name: string) => ({
        doc: vi.fn((id: string) => ({path: `${name}/${id}`})),
      })),
      runTransaction: vi.fn(
        async (fn: (tx: unknown) => Promise<unknown>) =>
          await fn({
            get: txGet,
            create: txCreate,
            update: txUpdate,
          }),
      ),
    } as unknown as ReturnType<typeof getAdminDb>);

    // 1. Fresh claim for accented handle reserves /usernames/jose and updates /users/u-1
    txGet
      .mockResolvedValueOnce({
        exists: true,
        id: 'u-1',
        data: () => ({email: 'u1@example.com'}),
      })
      .mockResolvedValueOnce({exists: false});

    const claimed = await claimUsername({
      uid: 'u-1',
      email: 'u1@example.com',
      username: 'José',
    });
    expect(claimed.username).toBe('josé');
    expect(claimed.usernameKey).toBe('jose');
    expect(txCreate).toHaveBeenCalledWith(
      {path: 'usernames/jose'},
      expect.objectContaining({
        usernameKey: 'jose',
        username: 'josé',
        uid: 'u-1',
      }),
    );
    expect(txUpdate).toHaveBeenCalledWith(
      {path: 'users/u-1'},
      expect.objectContaining({
        username: 'josé',
        usernameKey: 'jose',
      }),
    );

    // 2. Second claim by same user -> PRECONDITION_FAILED (immutable one-time)
    txGet
      .mockResolvedValueOnce({
        exists: true,
        id: 'u-1',
        data: () => ({
          email: 'u1@example.com',
          username: 'josé',
          usernameKey: 'jose',
        }),
      })
      .mockResolvedValueOnce({exists: false});

    await expect(
      claimUsername({uid: 'u-1', username: 'othername'}),
    ).rejects.toMatchObject({code: 'PRECONDITION_FAILED'});

    // 3. Another user trying to claim accent-folded collision -> CONFLICT
    txGet
      .mockResolvedValueOnce({exists: false})
      .mockResolvedValueOnce({exists: true});

    await expect(
      claimUsername({uid: 'u-2', username: 'jose'}),
    ).rejects.toMatchObject({code: 'CONFLICT'});
  });
});
