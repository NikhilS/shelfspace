import {useEffect} from 'react';
import {useAuth} from '../stores/authStore';
import {trpc} from '../lib/trpc';
import {getAccessFromLibrary} from '../lib/permissions';
import {
  isRevokedLibraryError,
  purgeRevokedLibraryCache,
} from '../lib/libraryCacheEviction';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import {type Library} from '../types';

export function useLibraryPermissions(
  libraryId: string | undefined,
  userId: string | undefined,
) {
  const {user, isAuthReady, isOptimisticShell = false} = useAuth() ?? {};
  const email = user?.email?.toLowerCase().trim();
  const utils = trpc.useUtils();

  // Fast-path only for the user's own virtual reading shelf
  const isUserVirtualShelf = Boolean(
    libraryId && userId && libraryId === `virtual_${userId}`,
  );

  const getCachedLibrary = (): Library | undefined => {
    if (!libraryId || !userId) {
      return undefined;
    }
    const fromEntityStore =
      useEntityCacheStore.getState().librariesById[libraryId];
    if (fromEntityStore) {
      return fromEntityStore;
    }
    if (!utils?.library) {
      return undefined;
    }
    return (
      utils.library.get?.getData?.({libraryId}) ||
      (
        utils.library.list?.getData?.({scopes: ['owned', 'shared']})
          ?.libraries as Library[] | undefined
      )?.find(l => l.id === libraryId) ||
      (
        utils.library.list?.getData?.()?.libraries as Library[] | undefined
      )?.find(l => l.id === libraryId)
    );
  };

  const cachedLibrary = getCachedLibrary();
  const cachedAccess = cachedLibrary
    ? getAccessFromLibrary(cachedLibrary, userId, email)
    : undefined;

  const isQueryEnabled = Boolean(
    isAuthReady &&
    !isOptimisticShell &&
    libraryId &&
    userId &&
    !isUserVirtualShelf,
  );

  const libraryQuery = trpc.library.get.useQuery(
    {libraryId: libraryId || ''},
    {
      enabled: isQueryEnabled,
      initialData: cachedLibrary,
      staleTime: 1000 * 60 * 5,
      gcTime: 1000 * 60 * 60 * 24,
    },
  );

  const isRevoked = Boolean(
    libraryQuery?.isError && isRevokedLibraryError(libraryQuery.error),
  );

  useEffect(() => {
    if (isRevoked && libraryId) {
      purgeRevokedLibraryCache(libraryId, utils);
    }
  }, [isRevoked, libraryId, utils]);

  if (isUserVirtualShelf) {
    return {
      canEdit: true,
      isOwner: true,
      canDeleteBook: true,
      canDeleteLibrary: false,
      canView: true,
      isPendingInvite: false,
      role: 'owner' as const,
      loading: false,
      isError: false,
    };
  }

  const resolvedFromLibrary =
    !isRevoked && libraryQuery?.data
      ? getAccessFromLibrary(libraryQuery.data, userId, email)
      : undefined;

  const effective = isRevoked
    ? undefined
    : resolvedFromLibrary && resolvedFromLibrary.role
      ? resolvedFromLibrary
      : cachedAccess && cachedAccess.role
        ? cachedAccess
        : undefined;

  const role = effective?.role ?? null;
  const isOwner = effective?.isOwner ?? false;
  const canEdit = effective?.canEdit ?? false;
  const canDeleteBook = effective?.canDeleteBook ?? false;
  const canDeleteLibrary = effective?.canDeleteLibrary ?? false;
  const canView = effective?.canView ?? false;
  const isPendingInvite = effective?.isPendingInvite ?? false;
  const isQueryLoading = Boolean(libraryQuery?.isLoading);
  const isError = Boolean(libraryQuery?.isError);

  return {
    canEdit,
    isOwner,
    canDeleteBook,
    canDeleteLibrary,
    canView,
    isPendingInvite,
    role,
    loading: Boolean(
      libraryId &&
      userId &&
      (isQueryLoading || isOptimisticShell) &&
      !effective &&
      !isRevoked,
    ),
    isError,
  };
}
