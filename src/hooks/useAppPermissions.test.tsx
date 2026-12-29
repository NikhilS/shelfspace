import {describe, it, expect, vi, beforeEach} from 'vitest';
import {renderHook} from '@testing-library/react';
import {
  readAuthShellSnapshot,
  writeAuthShellPermissions,
  writeAuthShellSnapshot,
} from '../lib/authTokenCache';
import {
  clearCachedAppPermissions,
  useAppPermissions,
} from './useAppPermissions';

const mockUseAuth = vi.fn<() => unknown>();
const mockGetPermissionsUseQuery = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('../stores/authStore', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    users: {
      getMe: {
        useQuery: (...args: unknown[]) => mockGetPermissionsUseQuery(...args),
      },
    },
  },
}));

describe('useAppPermissions auth gating, localStorage caching, and server-authoritative admin checks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    clearCachedAppPermissions();
    mockGetPermissionsUseQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      refetch: vi.fn(),
    });
  });

  it('pauses permissions query during optimistic shell, hydrates from AuthShellSnapshot, and purges legacy standalone keys', () => {
    window.localStorage.setItem(
      'bookish_app_permissions_reader@example.com',
      JSON.stringify({isAppAllowed: true, isAdmin: false, hasAiPlan: false}),
    );
    writeAuthShellSnapshot({
      uid: 'u1',
      email: 'reader@example.com',
      emailVerified: true,
    });
    writeAuthShellPermissions(
      {uid: 'u1', email: 'reader@example.com'},
      {
        isAppAllowed: true,
        isAdmin: false,
        hasAiPlan: true,
        updatedAtMs: 1_700_000_000_000,
      },
    );
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'Reader@Example.com'},
      isAuthReady: true,
      isOptimisticShell: true,
    });

    const {result} = renderHook(() => useAppPermissions());

    expect(mockGetPermissionsUseQuery).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({enabled: false}),
    );
    expect(result.current.isAppAllowed).toBe(true);
    expect(result.current.hasAiPlan).toBe(true);
    expect(result.current.isAdmin).toBe(false);
    expect(result.current.isLoadingPermissions).toBe(false);
    // Legacy standalone localStorage key is purged automatically on mount
    expect(
      window.localStorage.getItem('bookish_app_permissions_reader@example.com'),
    ).toBeNull();
  });

  it('reports isLoadingPermissions while in optimistic shell without cached permissions', () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'fresh@example.com'},
      isAuthReady: true,
      isOptimisticShell: true,
    });

    const {result} = renderHook(() => useAppPermissions());

    expect(result.current.isAppAllowed).toBe(false);
    expect(result.current.isLoadingPermissions).toBe(true);
  });

  it('resolves admin privileges strictly from server getPermissions rather than hardcoded client emails', () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'admin-1', email: 'ADMIN@EXAMPLE.COM'},
      isAuthReady: true,
      isOptimisticShell: false,
    });
    mockGetPermissionsUseQuery.mockReturnValue({
      data: {
        isAppAllowed: true,
        isAdmin: true,
        hasAiPlan: true,
        user: {uid: 'admin-1', email: 'admin@example.com'},
      },
      isLoading: false,
      refetch: vi.fn(),
    });

    const {result} = renderHook(() => useAppPermissions());

    expect(mockGetPermissionsUseQuery).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({enabled: true}),
    );
    expect(result.current.isAppAllowed).toBe(true);
    expect(result.current.isAdmin).toBe(true);
    expect(result.current.hasAiPlan).toBe(true);
    expect(result.current.isLoadingPermissions).toBe(false);
  });

  it('persists live permissions response to localStorage when query resolves', () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u2', email: 'editor@example.com'},
      isAuthReady: true,
      isOptimisticShell: false,
    });
    mockGetPermissionsUseQuery.mockReturnValue({
      data: {
        isAppAllowed: true,
        isAdmin: true,
        hasAiPlan: false,
        user: {uid: 'u2', email: 'editor@example.com'},
      },
      isLoading: false,
      refetch: vi.fn(),
    });

    const {result} = renderHook(() => useAppPermissions());

    expect(mockGetPermissionsUseQuery).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({enabled: true}),
    );
    expect(result.current.isAdmin).toBe(true);
    // Admins automatically receive AI plan privileges
    expect(result.current.hasAiPlan).toBe(true);
    const stored = readAuthShellSnapshot()?.permissions;
    expect(stored).toMatchObject({
      isAppAllowed: true,
      isAdmin: true,
      hasAiPlan: true,
    });
    expect(typeof stored?.updatedAtMs).toBe('number');

    clearCachedAppPermissions();
    expect(readAuthShellSnapshot()?.permissions).toBeUndefined();
  });

  it('does not overwrite stale AuthShellSnapshot updatedAtMs from initialData before a fresh server fetch completes', () => {
    const staleTimestamp = 1_700_000_000_000;
    writeAuthShellSnapshot({
      uid: 'u3',
      email: 'stale@example.com',
      emailVerified: true,
    });
    writeAuthShellPermissions(
      {uid: 'u3', email: 'stale@example.com'},
      {
        isAppAllowed: true,
        isAdmin: false,
        hasAiPlan: false,
        updatedAtMs: staleTimestamp,
      },
    );
    mockUseAuth.mockReturnValue({
      user: {uid: 'u3', email: 'stale@example.com'},
      isAuthReady: true,
      isOptimisticShell: false,
    });
    mockGetPermissionsUseQuery.mockReturnValue({
      data: {
        isAppAllowed: true,
        isAdmin: false,
        hasAiPlan: false,
        user: {uid: 'u3', email: 'stale@example.com'},
      },
      dataUpdatedAt: staleTimestamp,
      isFetchedAfterMount: false,
      isError: false,
      isLoading: false,
      refetch: vi.fn(),
    });

    renderHook(() => useAppPermissions());

    expect(readAuthShellSnapshot()?.permissions?.updatedAtMs).toBe(
      staleTimestamp,
    );
  });

  it('surfaces isPermissionsError when cold-cache allowlist query fails transiently (503)', () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u4', email: 'outage@example.com'},
      isAuthReady: true,
      isOptimisticShell: false,
    });
    mockGetPermissionsUseQuery.mockReturnValue({
      data: undefined,
      isError: true,
      isLoading: false,
      isFetchedAfterMount: true,
      refetch: vi.fn(),
    });

    const {result} = renderHook(() => useAppPermissions());
    expect(result.current.isPermissionsError).toBe(true);
    expect(result.current.isAppAllowed).toBe(false);
  });

  it('preserves authoritative onboardingCompletedAt: null across later route mounts after users.getMe resolves', () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'new-reader-1', email: 'new@example.com'},
      isAuthReady: true,
      isOptimisticShell: false,
    });
    mockGetPermissionsUseQuery.mockReturnValue({
      data: {
        isAppAllowed: true,
        isAdmin: false,
        hasAiPlan: false,
        displayName: 'New Reader',
        onboardingCompletedAt: null,
        user: {uid: 'new-reader-1', email: 'new@example.com'},
      },
      dataUpdatedAt: 1_750_000_000_000,
      isFetchedAfterMount: true,
      isError: false,
      isLoading: false,
      refetch: vi.fn(),
    });

    const first = renderHook(() => useAppPermissions());
    expect(first.result.current.hasServerProfile).toBe(true);
    expect(first.result.current.onboardingCompletedAt).toBeNull();

    // Later lazy route mount hits fresh TanStack Query cache (isFetchedAfterMount: false)
    // while localStorage AuthShellSnapshot now matches dataUpdatedAt.
    mockGetPermissionsUseQuery.mockReturnValue({
      data: {
        isAppAllowed: true,
        isAdmin: false,
        hasAiPlan: false,
        displayName: 'New Reader',
        onboardingCompletedAt: null,
        user: {uid: 'new-reader-1', email: 'new@example.com'},
      },
      dataUpdatedAt: 1_750_000_000_000,
      isFetchedAfterMount: false,
      isError: false,
      isLoading: false,
      refetch: vi.fn(),
    });

    const second = renderHook(() => useAppPermissions());
    expect(second.result.current.hasServerProfile).toBe(true);
    expect(second.result.current.onboardingCompletedAt).toBeNull();
  });
});
