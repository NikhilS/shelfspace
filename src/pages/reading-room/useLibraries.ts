import {useState, useEffect, useCallback, useMemo, useRef} from 'react';
import {useAuth} from '../../stores/authStore';
import {type Library} from '../../types';
import type {LibraryScope} from '../../schemas/library';
import {toast} from 'sonner';
import {commitLibraryCreatedDelta} from '../../lib/reading-status-cache';
import {trpc} from '../../lib/trpc';
import {useEntityCacheStore} from '../../stores/entityCacheStore';

export interface SeedLibraryDetailCacheUtils {
  libraries?: {
    get?: {
      getData?: (input: {libraryId: string}) => Library | undefined;
      setData?: (
        input: {libraryId: string},
        updater: Library | ((old: Library | undefined) => Library | undefined),
      ) => void;
    };
  };
}

/**
 * Normalizes caller ownership/edit flags on a `Library` summary and seeds both
 * `useEntityCacheStore` and `library.get({libraryId})` without clobbering richer
 * existing detail fields (`activeJobId`, `access`) or triggering redundant IDB flushes.
 */
export function seedLibraryDetailCache(
  utils: SeedLibraryDetailCacheUtils | undefined,
  lib: Library,
  userId?: string,
): Library {
  const normalizedRole = lib.callerRole === 'admin' ? 'owner' : lib.callerRole;
  const isOwner =
    normalizedRole === 'owner' ||
    lib.ownershipType === 'owned' ||
    (Boolean(userId) && lib.ownerId === userId);
  const canEdit = isOwner || normalizedRole === 'editor';
  const hydratedLib: Library = {
    ...lib,
    isOwner,
    canEdit,
  };

  if (!lib.id) {
    return hydratedLib;
  }

  useEntityCacheStore.getState().upsertLibrary(hydratedLib);

  const existing = utils?.libraries?.get?.getData?.({libraryId: lib.id});
  if (existing) {
    if (
      existing.name === hydratedLib.name &&
      existing.bookCount === hydratedLib.bookCount &&
      existing.pendingStagedCount === hydratedLib.pendingStagedCount &&
      existing.isOwner === hydratedLib.isOwner &&
      existing.canEdit === hydratedLib.canEdit &&
      existing.heroConfig?.renderId === hydratedLib.heroConfig?.renderId &&
      existing.heroConfig?.style === hydratedLib.heroConfig?.style
    ) {
      return hydratedLib;
    }
    utils?.libraries?.get?.setData?.(
      {libraryId: lib.id},
      {
        ...existing,
        ...hydratedLib,
        activeJobId: hydratedLib.activeJobId ?? existing.activeJobId,
        access: hydratedLib.access ?? existing.access,
      },
    );
    return hydratedLib;
  }

  utils?.libraries?.get?.setData?.({libraryId: lib.id}, hydratedLib);
  return hydratedLib;
}

function normalizeLibraries(data: unknown): Library[] {
  if (Array.isArray(data)) {
    return data as Library[];
  }
  if (data && typeof data === 'object') {
    const rec = data as Record<string, unknown>;
    if (Array.isArray(rec.libraries)) {
      return rec.libraries as Library[];
    }
    if (Array.isArray(rec.data)) {
      return rec.data as Library[];
    }
  }
  return [];
}

function normalizePendingInvites(data: unknown): Library[] | undefined {
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const rec = data as Record<string, unknown>;
    if (Array.isArray(rec.pendingInvites)) {
      return rec.pendingInvites as Library[];
    }
  }
  return undefined;
}

export function useLibraries(
  initialScopes: LibraryScope[] = ['owned', 'shared'],
) {
  const {user, isOptimisticShell = false} = useAuth() ?? {};
  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  utilsRef.current = utils;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [scopes, setScopes] = useState<LibraryScope[]>(initialScopes);

  const librariesQuery = trpc.libraries.list.useQuery(
    {scopes},
    {
      enabled: Boolean(user && !isOptimisticShell),
      staleTime: 1000 * 60 * 5,
    },
  );

  const toggleScope = useCallback((scope: LibraryScope) => {
    setScopes(prev => {
      if (scope === 'all') {
        if (prev.includes('all')) {
          return ['owned', 'shared'];
        }
        return ['all'];
      }

      // If 'all' was active, switch to specific filters
      const withoutAll = prev.filter(s => s !== 'all');
      const isCurrentlySelected = withoutAll.includes(scope);

      if (isCurrentlySelected) {
        // Prevent deselecting if it's the only active filter
        if (withoutAll.length === 1) {
          return withoutAll;
        }
        return withoutAll.filter(s => s !== scope);
      } else {
        return [...withoutAll, scope];
      }
    });
  }, []);

  const createLibraryMutation = trpc.libraries.create.useMutation({
    onSuccess: () => {
      void utilsRef.current.libraries.list.invalidate();
    },
  });

  const rawData = librariesQuery.data;
  const libraries = useMemo(() => normalizeLibraries(rawData), [rawData]);
  const pendingInvites = useMemo(
    () => normalizePendingInvites(rawData),
    [rawData],
  );

  // Pre-seed individual library caches once per libraries data change for instant navigation
  useEffect(() => {
    if (libraries.length > 0) {
      const currentUtils = utilsRef.current;
      for (const lib of libraries) {
        if (lib.id) {
          seedLibraryDetailCache(currentUtils, lib, user?.uid);
        }
      }
    }
  }, [libraries, user?.uid]);

  const createLibrary = async (name: string) => {
    if (!name.trim() || !user || isSubmitting) {
      return;
    }

    const trimmedName = name.trim();
    setIsSubmitting(true);

    try {
      const created = (await createLibraryMutation.mutateAsync({
        name: trimmedName,
      })) as {id?: string; heroConfig?: Library['heroConfig']} | undefined;
      if (created?.id) {
        commitLibraryCreatedDelta(utilsRef.current, {
          id: created.id,
          name: trimmedName,
          ownerId: user.uid,
          ownerName: user.displayName || user.email || 'Reader',
          ...(created.heroConfig ? {heroConfig: created.heroConfig} : {}),
        });
      }

      toast.success('Library created successfully');
    } catch (error) {
      console.error('Failed to create library:', error);
      toast.error('Failed to create library');
    } finally {
      setIsSubmitting(false);
    }
  };

  return {
    libraries,
    pendingInvites,
    isLoading:
      Boolean(librariesQuery.isLoading) ||
      (Boolean(user && isOptimisticShell) && librariesQuery.data === undefined),
    error: librariesQuery.error,
    refetch: librariesQuery.refetch,
    isSubmitting,
    createLibrary,
    scopes,
    setScopes,
    toggleScope,
  };
}
