import {useState, useEffect, useCallback, useMemo, useRef} from 'react';
import {useAuth} from '../../stores/authStore';
import {type Library} from '../../types';
import {type LibraryScope} from '../../schemas/libraryApi';
import {toast} from 'sonner';
import {trpc} from '../../lib/trpc';
import {useEntityCacheStore} from '../../stores/entityCacheStore';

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

export function useLibraries(
  initialScopes: LibraryScope[] = ['owned', 'shared'],
) {
  const {user, isOptimisticShell = false} = useAuth() ?? {};
  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  utilsRef.current = utils;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [scopes, setScopes] = useState<LibraryScope[]>(initialScopes);

  const librariesQuery = trpc.library.list.useQuery(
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

  const createLibraryMutation = trpc.library.create.useMutation({
    onSuccess: () => {
      void utilsRef.current.library.list.invalidate();
    },
  });

  const rawData = librariesQuery.data;
  const libraries = useMemo(() => normalizeLibraries(rawData), [rawData]);

  // Pre-seed individual library caches once per libraries data change for instant navigation
  useEffect(() => {
    if (libraries.length > 0) {
      const currentUtils = utilsRef.current;
      const entityStore = useEntityCacheStore.getState();
      libraries.forEach(lib => {
        if (lib.id) {
          const normalizedRole =
            lib.callerRole === 'admin' ? 'owner' : lib.callerRole;
          const isOwner =
            normalizedRole === 'owner' ||
            lib.ownershipType === 'owned' ||
            (Boolean(user?.uid) && lib.ownerId === user?.uid);
          const canEdit = isOwner || normalizedRole === 'editor';
          const hydratedLib = {
            ...lib,
            isOwner,
            canEdit,
          };
          entityStore.upsertLibrary(hydratedLib);
          if (currentUtils?.library?.get?.setData) {
            currentUtils.library.get.setData({libraryId: lib.id}, hydratedLib);
          }
        }
      });
    }
  }, [libraries, user?.uid]);

  const createLibrary = async (name: string) => {
    if (!name.trim() || !user || isSubmitting) {
      return;
    }

    const trimmedName = name.trim();
    setIsSubmitting(true);

    try {
      await createLibraryMutation.mutateAsync({
        name: trimmedName,
      });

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
