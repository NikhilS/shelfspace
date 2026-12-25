import React, {useCallback, useEffect, useMemo, useRef} from 'react';
import {Link, useLocation, useNavigate} from 'react-router-dom';
import {
  Book as BookIcon,
  User,
  Users,
  Shield,
  ArrowUpRight,
} from 'lucide-react';
import {Book, Library} from '../../types';
import {toTitleCase} from '../../lib/utils';
import {useAuth} from '../../stores/authStore';
import {
  makeEntityBookKey,
  useEntityCacheStore,
} from '../../stores/entityCacheStore';
import {useQueryClient} from '@tanstack/react-query';
import {trpc} from '../../lib/trpc';
import {Badge} from '@/components/ui/badge';
import {
  preloadRouteChunk,
  shouldSkipBackgroundPreload,
} from '../../lib/routePreload';
import {navigateWithLibraryTransition} from '../../lib/libraryTransition';
import {SharedLibraryBannerFrame} from '../../components/book/SharedLibraryBannerFrame';
import {LibraryHeroArtStage} from '../../components/book/LibraryHeroArtStage';

interface LibraryCardProps {
  lib: Library;
  index: number;
}

export function LibraryCard({lib, index}: LibraryCardProps) {
  const {user} = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  utilsRef.current = utils;

  const libraryBookIds = useEntityCacheStore(
    state => state.bookIdsByLibrary[lib.id],
  );
  const configuredStyle = lib.heroConfig?.style;
  const targetHeroPoolSize =
    configuredStyle === 'archival_illustration' ||
    configuredStyle === 'ai_illustration'
      ? 0
      : configuredStyle === 'cover_mosaic'
        ? 27
        : configuredStyle === 'collector_spines'
          ? 28
          : 12;
  const persistedHeroCount = lib.heroConfig?.items?.length ?? 0;

  const warmFallbackBooks = useMemo<Book[] | undefined>(() => {
    if (
      targetHeroPoolSize === 0 ||
      persistedHeroCount >= targetHeroPoolSize ||
      !libraryBookIds ||
      libraryBookIds.length === 0
    ) {
      return undefined;
    }
    const booksByKey = useEntityCacheStore.getState().booksByKey;
    const sampleLimit = Math.min(
      libraryBookIds.length,
      configuredStyle === 'cover_mosaic' ||
        configuredStyle === 'collector_spines'
        ? 96
        : 64,
    );
    const hydrated: Book[] = [];
    for (let i = 0; i < sampleLimit; i++) {
      const book = booksByKey[makeEntityBookKey(lib.id, libraryBookIds[i])];
      if (book) {
        hydrated.push(book);
      }
    }
    return hydrated.length > 0 ? hydrated : undefined;
  }, [
    configuredStyle,
    lib.id,
    libraryBookIds,
    persistedHeroCount,
    targetHeroPoolSize,
  ]);

  const seedLibraryCache = useCallback(() => {
    const currentUtils = utilsRef.current;
    if (lib.id && currentUtils?.library?.get?.setData) {
      const normalizedRole =
        lib.callerRole === 'admin' ? 'owner' : lib.callerRole;
      const isOwner =
        normalizedRole === 'owner' ||
        lib.ownershipType === 'owned' ||
        (Boolean(user?.uid) && lib.ownerId === user?.uid);
      const canEdit = isOwner || normalizedRole === 'editor';

      currentUtils.library.get.setData(
        {libraryId: lib.id},
        {
          ...lib,
          isOwner,
          canEdit,
        },
      );
    }
    if (lib.id && user) {
      const email = user.email?.toLowerCase();
      const rawRole =
        lib.callerRole ||
        (lib.ownerId === user.uid
          ? 'owner'
          : (email && lib.access?.[email]) ||
            (email && lib.access?.[user.email || '']) ||
            'viewer');
      const role = rawRole === 'admin' ? 'owner' : rawRole;
      queryClient.setQueryData(
        ['libraryPermissions', lib.id, user.uid, email],
        role,
      );
    }
  }, [lib, user, queryClient]);

  const hoverPrefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const clearHoverPrefetchTimer = useCallback(() => {
    if (hoverPrefetchTimerRef.current !== null) {
      clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearHoverPrefetchTimer();
    };
  }, [clearHoverPrefetchTimer]);

  const handleMouseEnter = useCallback(() => {
    preloadRouteChunk('library');
    if (shouldSkipBackgroundPreload() || !lib.id) {
      return;
    }
    clearHoverPrefetchTimer();
    hoverPrefetchTimerRef.current = setTimeout(() => {
      hoverPrefetchTimerRef.current = null;
      const currentUtils = utilsRef.current;
      if (
        !shouldSkipBackgroundPreload() &&
        currentUtils?.book?.list?.prefetch
      ) {
        void currentUtils.book.list.prefetch(
          {libraryId: lib.id},
          {staleTime: 1000 * 60 * 5},
        );
      }
    }, 180);
  }, [lib.id, clearHoverPrefetchTimer]);

  const handleMouseLeave = useCallback(() => {
    clearHoverPrefetchTimer();
  }, [clearHoverPrefetchTimer]);

  const targetPath = `/library/${encodeURIComponent(lib.id)}`;

  const handleCardClick = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (!lib.id) {
        e.preventDefault();
        return;
      }
      seedLibraryCache();
      const isOnline =
        typeof navigator === 'undefined' || navigator.onLine !== false;
      const currentUtils = utilsRef.current;
      if (isOnline && currentUtils?.book?.list?.prefetch) {
        void currentUtils.book.list.prefetch(
          {libraryId: lib.id},
          {staleTime: 1000 * 60 * 5},
        );
      }
      if (
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey ||
        (typeof e.button === 'number' && e.button !== 0)
      ) {
        return;
      }
      e.preventDefault();
      const fromRouteKey = `${location.pathname}${location.search}` || '/';
      navigateWithLibraryTransition({
        navigate,
        libraryId: lib.id,
        fromRouteKey,
      });
    },
    [lib.id, location.pathname, location.search, navigate, seedLibraryCache],
  );

  const isOwner = lib.ownershipType === 'owned' || lib.ownerId === user?.uid;
  const isGlobalAdmin =
    lib.ownershipType === 'global_admin' ||
    (!isOwner && lib.callerRole === 'admin');
  const isShared = !isOwner && !isGlobalAdmin;

  return (
    <article
      className={
        index >= 3
          ? 'h-full [content-visibility:auto] [contain-intrinsic-size:auto_340px]'
          : 'h-full'
      }
      data-card-index={index}
    >
      <Link
        to={targetPath}
        className="bento-card-interactive flex flex-col h-full group cursor-pointer relative active:scale-[0.99] transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded-xl"
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onClick={handleCardClick}
      >
        {/* Generous Gallery Curatorial Hero Stage */}
        <div className="w-full aspect-[16/10] sm:aspect-[16/9] min-h-[200px] sm:min-h-[224px] max-h-[272px] relative border-b border-outline-variant/45 overflow-hidden rounded-t-[11px] bg-surface-container-low">
          <SharedLibraryBannerFrame
            libraryId={lib.id}
            data-testid={`library-card-banner-${lib.id}`}
            className="absolute inset-0 overflow-hidden rounded-t-[11px] bg-surface-container-low"
          >
            <div className="w-full h-full transition-transform duration-300 ease-out group-hover:scale-[1.018]">
              <LibraryHeroArtStage
                variant="card"
                library={lib}
                books={warmFallbackBooks}
                collectionIndex={index}
              />
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-surface/25 to-transparent"
            />
          </SharedLibraryBannerFrame>

          {/* Curatorial Role Tag */}
          <div className="absolute top-3 right-3 z-10 flex items-center gap-1.5 pointer-events-none">
            {isOwner && (
              <Badge
                variant="default"
                size="sm"
                className="gap-1 bg-primary/90 text-on-primary backdrop-blur-md border-white/10 shadow-xs"
              >
                <User className="w-3 h-3" />
                Owner
              </Badge>
            )}
            {isShared && (
              <Badge
                variant="secondary"
                size="sm"
                className="gap-1 bg-surface/95 text-on-surface backdrop-blur-md border-outline-variant/60 shadow-xs"
              >
                <Users className="w-3 h-3 text-primary" />
                Shared ({toTitleCase(lib.callerRole || 'viewer')})
              </Badge>
            )}
            {isGlobalAdmin && (
              <Badge
                variant="default"
                size="sm"
                className="gap-1 bg-tertiary text-on-tertiary backdrop-blur-md border-white/15 shadow-xs"
              >
                <Shield className="w-3 h-3" />
                Admin View
              </Badge>
            )}
          </div>
        </div>

        {/* Bento Editorial Details */}
        <div className="p-4 sm:p-5 flex flex-col flex-grow justify-between bg-surface rounded-b-[11px]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <span className="metadata-eyebrow block mb-0.5">
                {isOwner
                  ? 'My Reading Shelf'
                  : `Shared by ${toTitleCase(lib.ownerName || 'Reader')}`}
              </span>
              <h3 className="font-serif text-lg sm:text-xl font-semibold tracking-tight text-on-surface group-hover:text-primary transition-colors line-clamp-1">
                {toTitleCase(lib.name)}
              </h3>
            </div>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg border border-outline-variant/60 bg-surface-container-low flex items-center justify-center text-on-surface-variant group-hover:bg-primary group-hover:text-on-primary group-hover:border-primary transition-all shrink-0 mt-0.5">
              <ArrowUpRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>

          <div className="flex items-center justify-between pt-3 mt-3.5 border-t border-outline-variant/50 text-xs text-on-surface-variant">
            <div className="flex items-center gap-1.5 font-mono tabular-nums font-semibold text-on-surface">
              <BookIcon className="w-3.5 h-3.5 text-on-surface-variant" />
              <span>
                {lib.bookCount || 0}{' '}
                {(lib.bookCount || 0) === 1 ? 'Book' : 'Books'}
              </span>
            </div>

            <span className="font-sans text-xs text-on-surface-variant truncate max-w-[160px]">
              {isOwner
                ? 'Full access'
                : `By ${toTitleCase(lib.ownerName || 'User')}`}
            </span>
          </div>
        </div>
      </Link>
    </article>
  );
}
