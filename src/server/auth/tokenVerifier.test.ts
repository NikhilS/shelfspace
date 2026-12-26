// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {type TRPCError} from '@trpc/server';
import {serverLogger} from '../logging/logger';
import {createSecurityContext} from './context';
import {
  AuthServiceUnavailableError,
  REVOCATION_CACHE_TTL_MS,
  TokenVerifier,
} from './tokenVerifier';

const mockVerifyIdToken =
  vi.fn<(token: string, checkRevoked?: boolean) => Promise<unknown>>();
const mockGetUser = vi.fn<(uid: string) => Promise<unknown>>();

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({
    verifyIdToken: (token: string, checkRevoked?: boolean) =>
      mockVerifyIdToken(token, checkRevoked),
    getUser: (uid: string) => mockGetUser(uid),
  }),
}));

vi.mock('../services/firebaseAdmin', () => ({
  getAdminApp: () => ({name: 'test-app'}),
}));

describe('TokenVerifier — 60s per-UID revocation/disabled LRU cache & 503 outage distinction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00.000Z'));
    TokenVerifier.clearRevocationCacheForTesting();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses local verifyIdToken(token, false) and caches getUser(uid) revocation status for 60s', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    mockVerifyIdToken.mockResolvedValue({
      uid: 'u-active',
      email: 'Reader@Example.com',
      email_verified: true,
      name: 'Ada Reader',
      iat: nowSec,
    });
    mockGetUser.mockResolvedValue({
      uid: 'u-active',
      disabled: false,
      tokensValidAfterTime: new Date((nowSec - 120) * 1000).toUTCString(),
    });

    const first = await TokenVerifier.verify('valid-jwt-1');
    expect(first).toEqual({
      uid: 'u-active',
      email: 'reader@example.com',
      displayName: 'Ada Reader',
      photoURL: undefined,
    });
    expect(mockVerifyIdToken).toHaveBeenCalledWith('valid-jwt-1', false);
    expect(mockGetUser).toHaveBeenCalledTimes(1);

    // Second call within 60s hits LRU cache without calling getUser again
    vi.advanceTimersByTime(30_000);
    const second = await TokenVerifier.verify('valid-jwt-1');
    expect(second?.uid).toBe('u-active');
    expect(mockGetUser).toHaveBeenCalledTimes(1);

    // After 60s TTL expires, re-fetches user revocation status
    vi.advanceTimersByTime(REVOCATION_CACHE_TTL_MS);
    const third = await TokenVerifier.verify('valid-jwt-1');
    expect(third?.uid).toBe('u-active');
    expect(mockGetUser).toHaveBeenCalledTimes(2);
  });

  it('preserves displayName from Firebase Auth userRecord when JWT omits the name claim', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'u-noname-claim',
      email: 'reader2@example.com',
      email_verified: true,
      iat: nowSec,
    });
    mockGetUser.mockResolvedValueOnce({
      uid: 'u-noname-claim',
      disabled: false,
      displayName: 'Nikhil Archivist',
    });

    const verified = await TokenVerifier.verify('jwt-without-name');
    expect(verified?.displayName).toBe('Nikhil Archivist');
  });

  it('rejects disabled users and tokens issued before tokensValidAfterTime with null (401)', async () => {
    const nowSec = Math.floor(Date.now() / 1000);

    // 1. Disabled user
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'u-disabled',
      email: 'disabled@example.com',
      email_verified: true,
      iat: nowSec,
    });
    mockGetUser.mockResolvedValueOnce({
      uid: 'u-disabled',
      disabled: true,
    });
    expect(await TokenVerifier.verify('disabled-jwt')).toBeNull();

    // 2. Revoked session (iat strictly older than tokensValidAfterTime)
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'u-revoked',
      email: 'revoked@example.com',
      email_verified: true,
      iat: nowSec - 600,
    });
    mockGetUser.mockResolvedValueOnce({
      uid: 'u-revoked',
      disabled: false,
      tokensValidAfterTime: new Date((nowSec - 60) * 1000).toUTCString(),
    });
    expect(await TokenVerifier.verify('revoked-jwt')).toBeNull();

    // 3. Genuine expired/invalid token error returns null (401), not 503
    const expiredErr = Object.assign(new Error('Firebase ID token expired'), {
      code: 'auth/id-token-expired',
    });
    mockVerifyIdToken.mockRejectedValueOnce(expiredErr);
    expect(await TokenVerifier.verify('expired-jwt')).toBeNull();

    // 4. Refreshed token whose auth_time predates tokensValidAfterTime is rejected even if iat is newer
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'u-auth-time-revoked',
      email: 'authtime@example.com',
      email_verified: true,
      auth_time: nowSec - 120,
      iat: nowSec,
    });
    mockGetUser.mockResolvedValueOnce({
      uid: 'u-auth-time-revoked',
      disabled: false,
      tokensValidAfterTime: new Date((nowSec - 60) * 1000).toUTCString(),
    });
    expect(await TokenVerifier.verify('refreshed-revoked-jwt')).toBeNull();

    // 5. Missing auth_time and iat fails closed when tokensValidAfterTime is set
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'u-no-timestamps',
      email: 'notime@example.com',
      email_verified: true,
    });
    mockGetUser.mockResolvedValueOnce({
      uid: 'u-no-timestamps',
      disabled: false,
      tokensValidAfterTime: new Date((nowSec - 60) * 1000).toUTCString(),
    });
    expect(await TokenVerifier.verify('missing-ts-jwt')).toBeNull();
  });

  it('throws AuthServiceUnavailableError (mapped to tRPC 503 SERVICE_UNAVAILABLE) on transient IAM/Auth upstream outages', async () => {
    const outageErr = Object.assign(
      new Error(
        'Error while making request: ETIMEDOUT 503 Service Unavailable',
      ),
      {code: 'auth/internal-error'},
    );
    mockVerifyIdToken.mockRejectedValueOnce(outageErr);

    await expect(TokenVerifier.verify('any-jwt')).rejects.toBeInstanceOf(
      AuthServiceUnavailableError,
    );

    // Outage during getUser revocation lookup also throws 503 rather than downgrading to 401
    const nowSec = Math.floor(Date.now() / 1000);
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'u-outage',
      email: 'outage@example.com',
      email_verified: true,
      iat: nowSec,
    });
    mockGetUser.mockRejectedValueOnce(new Error('503 Service Unavailable'));

    await expect(
      createSecurityContext({
        req: {
          headers: {authorization: 'Bearer transient-jwt'},
        } as Parameters<typeof createSecurityContext>[0]['req'],
        res: {} as Parameters<typeof createSecurityContext>[0]['res'],
      }),
    ).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    } satisfies Partial<TRPCError>);
  });

  it('logs structured error code and message without exposing the JWT when getUser fails due to IAM permission errors', async () => {
    const loggerErrorSpy = vi
      .spyOn(serverLogger, 'error')
      .mockImplementation(() => serverLogger);
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      mockVerifyIdToken.mockResolvedValueOnce({
        uid: 'u-iam-denied',
        email: 'admin@example.com',
        email_verified: true,
        iat: nowSec,
      });
      const iamErr = Object.assign(
        new Error('PERMISSION_DENIED: missing firebaseauth.users.get'),
        {code: 'auth/insufficient-permission'},
      );
      mockGetUser.mockRejectedValueOnce(iamErr);

      await expect(
        TokenVerifier.verify('secret-bearer-jwt-value'),
      ).rejects.toBeInstanceOf(AuthServiceUnavailableError);

      expect(loggerErrorSpy).toHaveBeenCalledTimes(1);
      const [payload, msg] = loggerErrorSpy.mock.calls[0] ?? [];
      expect(msg).toContain('user lookup unavailable');
      expect(payload).toMatchObject({
        phase: 'getUser',
        uid: 'u-iam-denied',
        errorCode: 'auth/insufficient-permission',
        errorMessage: 'PERMISSION_DENIED: missing firebaseauth.users.get',
      });
      expect(JSON.stringify(loggerErrorSpy.mock.calls)).not.toContain(
        'secret-bearer-jwt-value',
      );
    } finally {
      loggerErrorSpy.mockRestore();
    }
  });
});
