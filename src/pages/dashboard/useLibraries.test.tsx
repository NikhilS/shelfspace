import {describe, it, expect, vi, beforeEach} from 'vitest';
import {renderHook, act} from '@testing-library/react';
import {useLibraries} from './useLibraries';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import type {Library} from '../../types';

const mockUseAuth = vi.fn<() => unknown>();
const mockUseAppPermissions = vi.fn<() => unknown>();
const mockLibraryListUseQuery = vi.fn<(...args: unknown[]) => unknown>();
const mockCreateMutateAsync = vi.fn<(...args: unknown[]) => unknown>();
const mockHeroMutateAsync = vi.fn<(...args: unknown[]) => unknown>();
const mockInvalidateLibraryList = vi.fn<(...args: unknown[]) => unknown>();
const mockSetLibraryGetData = vi.fn<(...args: unknown[]) => unknown>();
const mockTrpcVanillaUpdateMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockUploadBase64Image = vi.fn<(...args: unknown[]) => unknown>();
const mockToastSuccess = vi.fn<(...args: unknown[]) => unknown>();
const mockToastError = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('../../stores/authStore', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../../hooks/useAppPermissions', () => ({
  useAppPermissions: () => mockUseAppPermissions(),
}));

vi.mock('../../lib/storage', () => ({
  uploadBase64Image: (...args: unknown[]) => mockUploadBase64Image(...args),
}));

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      library: {
        list: {invalidate: mockInvalidateLibraryList},
        get: {setData: mockSetLibraryGetData},
      },
    }),
    library: {
      list: {
        useQuery: (...args: unknown[]) => mockLibraryListUseQuery(...args),
      },
      create: {
        useMutation: (opts?: {onSuccess?: () => void}) => ({
          mutateAsync: async (input: {name: string}) => {
            const res = (await mockCreateMutateAsync(input)) as {id: string};
            opts?.onSuccess?.();
            return res;
          },
        }),
      },
    },
    gemini: {
      generateLibraryHeroImage: {
        useMutation: () => ({
          mutateAsync: (...args: unknown[]) => mockHeroMutateAsync(...args),
        }),
      },
    },
  },
  trpcVanilla: {
    library: {
      update: {
        mutate: (...args: unknown[]) => mockTrpcVanillaUpdateMutate(...args),
      },
    },
  },
}));

describe('useLibraries auth-gating, scope toggling, and hydration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useEntityCacheStore.getState().clearAllEntities();
    mockUseAppPermissions.mockReturnValue({hasAiPlan: false});
    mockLibraryListUseQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('pauses library.list query and reports loading during optimistic shell cold boot', () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'reader@example.com'},
      isOptimisticShell: true,
    });

    const {result} = renderHook(() => useLibraries());

    expect(mockLibraryListUseQuery).toHaveBeenCalledWith(
      {scopes: ['owned', 'shared']},
      expect.objectContaining({enabled: false}),
    );
    expect(result.current.isLoading).toBe(true);
    expect(result.current.libraries).toEqual([]);
  });

  it('disables library.list query when signed out', () => {
    mockUseAuth.mockReturnValue({
      user: null,
      isOptimisticShell: false,
    });

    const {result} = renderHook(() => useLibraries());

    expect(mockLibraryListUseQuery).toHaveBeenCalledWith(
      {scopes: ['owned', 'shared']},
      expect.objectContaining({enabled: false}),
    );
    expect(result.current.isLoading).toBe(false);
  });

  it('enables query once live auth settles and pre-seeds EntityCacheStore and library.get cache', () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'reader@example.com'},
      isOptimisticShell: false,
    });
    const sampleLibs: Library[] = [
      {
        id: 'lib-1',
        name: 'Home Study',
        ownerId: 'u1',
        ownerName: 'Reader',
        createdAt: '2026-01-01T00:00:00.000Z',
        callerRole: 'owner',
      },
      {
        id: 'lib-2',
        name: 'Shared Shelf',
        ownerId: 'u2',
        ownerName: 'Friend',
        createdAt: '2026-01-02T00:00:00.000Z',
        callerRole: 'viewer',
      },
    ];
    mockLibraryListUseQuery.mockReturnValue({
      data: {libraries: sampleLibs},
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    const {result} = renderHook(() => useLibraries());

    expect(mockLibraryListUseQuery).toHaveBeenCalledWith(
      {scopes: ['owned', 'shared']},
      expect.objectContaining({enabled: true}),
    );
    expect(result.current.libraries).toHaveLength(2);
    expect(useEntityCacheStore.getState().librariesById['lib-1']?.canEdit).toBe(
      true,
    );
    expect(useEntityCacheStore.getState().librariesById['lib-2']?.canEdit).toBe(
      false,
    );
    expect(mockSetLibraryGetData).toHaveBeenCalledWith(
      {libraryId: 'lib-1'},
      expect.objectContaining({id: 'lib-1', isOwner: true, canEdit: true}),
    );
  });

  it('toggles library scopes without allowing empty filter state', () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'reader@example.com'},
      isOptimisticShell: false,
    });

    const {result} = renderHook(() => useLibraries(['owned', 'shared']));

    act(() => {
      result.current.toggleScope('shared');
    });
    expect(result.current.scopes).toEqual(['owned']);

    // Deselecting the last remaining scope must be a no-op
    act(() => {
      result.current.toggleScope('owned');
    });
    expect(result.current.scopes).toEqual(['owned']);

    act(() => {
      result.current.toggleScope('all');
    });
    expect(result.current.scopes).toEqual(['all']);

    act(() => {
      result.current.toggleScope('all');
    });
    expect(result.current.scopes).toEqual(['owned', 'shared']);
  });

  it('creates a library using the default Studio Line Illustration style without triggering background AI generation', async () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'reader@example.com'},
      isOptimisticShell: false,
    });
    mockUseAppPermissions.mockReturnValue({hasAiPlan: true});
    mockCreateMutateAsync.mockResolvedValue({
      id: 'lib-new',
      heroConfig: {style: 'archival_illustration', items: [], seed: 17},
    });

    const {result} = renderHook(() => useLibraries());

    await act(async () => {
      await result.current.createLibrary('  Rare Editions  ');
    });

    expect(mockCreateMutateAsync).toHaveBeenCalledWith({name: 'Rare Editions'});
    expect(mockToastSuccess).toHaveBeenCalledWith(
      'Library created successfully',
    );
    expect(mockHeroMutateAsync).not.toHaveBeenCalled();
    expect(mockTrpcVanillaUpdateMutate).not.toHaveBeenCalled();
    expect(mockUploadBase64Image).not.toHaveBeenCalled();
  });
});
