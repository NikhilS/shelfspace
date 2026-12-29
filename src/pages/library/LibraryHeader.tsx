import {Suspense, lazy, useMemo, useState} from 'react';
import {Link} from 'react-router-dom';
import {m} from 'motion/react';
import {
  ArrowLeft,
  ChevronDown,
  CloudUpload,
  Maximize2,
  Palette,
  RefreshCw,
  Shuffle,
} from 'lucide-react';
import {LibraryHeroArtStage} from '../../components/book/LibraryHeroArtStage';
import {Badge} from '../../components/ui/badge';
import {Button} from '../../components/ui/button';
import {
  DEFAULT_HERO_STYLE,
  getHeroStyleDescriptor,
} from '../../constants/heroStyles';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {countPlausibleBookCovers} from '../../lib/heroArt';
import {prepareReturnFromLibraryTransition} from '../../lib/libraryTransition';
import {EDITORIAL_EASE, usePrefersReducedMotion} from '../../lib/motion';
import {toTitleCase} from '../../lib/utils';
import {useCoverTransitionStore} from '../../stores/coverTransitionStore';
import type {Book, Library, LibraryHeroStyle} from '../../types';

function loadHeroStylePickerDialog() {
  return import('./HeroStylePickerDialog').then(mod => ({
    default: mod.HeroStylePickerDialog,
  }));
}

function loadLibraryHeroLightboxDialog() {
  return import('./LibraryHeroLightboxDialog').then(mod => ({
    default: mod.LibraryHeroLightboxDialog,
  }));
}

const LazyHeroStylePickerDialog = lazy(loadHeroStylePickerDialog);
const LazyLibraryHeroLightboxDialog = lazy(loadLibraryHeroLightboxDialog);

export interface LibraryHeaderProps {
  library: Library;
  books: Book[];
  isOwner: boolean;
  isSyncing?: boolean;
  role?: 'owner' | 'editor' | 'viewer' | null;
  canEdit?: boolean;
  hasAiPlan?: boolean;
  isRefreshingHero?: boolean;
  onRefreshHero?: () => void;
  onReshuffleHero?: () => void;
  onSelectHeroStyle?: (style: LibraryHeroStyle) => void;
}

export function LibraryHeader({
  library,
  books,
  isOwner,
  isSyncing = false,
  role,
  canEdit = false,
  hasAiPlan = true,
  isRefreshingHero = false,
  onRefreshHero,
  onReshuffleHero,
  onSelectHeroStyle,
}: LibraryHeaderProps) {
  const isOnline = useOnlineStatus();
  const [isStylePickerOpen, setIsStylePickerOpen] = useState(false);
  const [isHeroLightboxOpen, setIsHeroLightboxOpen] = useState(false);

  const transitionPhase = useCoverTransitionStore(state => {
    const active = state.activeLibraryTransition;
    if (!active || active.libraryId !== library.id) {
      return null;
    }
    return active.phase;
  });

  const reducedMotion = usePrefersReducedMotion();
  const shouldAnimateThreshold =
    transitionPhase === 'to-library' && !reducedMotion;

  const displayVolumeCount =
    books.length === 0
      ? (library.bookCount ?? 0)
      : isSyncing && typeof library.bookCount === 'number'
        ? Math.max(books.length, library.bookCount)
        : books.length;

  const readBookCount = useMemo(
    () => books.filter(b => b.readingStatus === 'finished').length,
    [books],
  );

  const collaboratorCount = useMemo(() => {
    if (typeof library.collaboratorCount === 'number') {
      return library.collaboratorCount;
    }
    if (library.collaboratorEmails) {
      return library.collaboratorEmails.length;
    }
    if (library.access) {
      return Math.max(
        0,
        Object.values(library.access).filter(r => r !== 'owner').length,
      );
    }
    return 0;
  }, [library.access, library.collaboratorCount, library.collaboratorEmails]);

  const availableCoverCount = useMemo(() => {
    const loadedCovers = countPlausibleBookCovers(books);
    const totalBooks = library.bookCount ?? books.length;
    if (books.length >= totalBooks) {
      return loadedCovers;
    }
    return Math.max(loadedCovers, totalBooks);
  }, [books, library.bookCount]);

  const selectedStyleId: LibraryHeroStyle =
    library.heroConfig?.style ?? DEFAULT_HERO_STYLE;
  const selectedDescriptor = getHeroStyleDescriptor(selectedStyleId);

  const shuffleHandler = onReshuffleHero ?? onRefreshHero;
  const isLegacyRefreshOnly = !onReshuffleHero && Boolean(onRefreshHero);
  const requiresAiForRefresh =
    selectedDescriptor.requiresAiPlan || isLegacyRefreshOnly;
  const isRefreshDisabled =
    isRefreshingHero || !isOnline || (requiresAiForRefresh && !hasAiPlan);

  const refreshLabel = isLegacyRefreshOnly
    ? 'Refresh Banner'
    : selectedDescriptor.refreshLabel;

  const refreshTitle = !isOnline
    ? 'Unavailable while offline'
    : requiresAiForRefresh && !hasAiPlan
      ? 'Requires AI Plan'
      : isRefreshingHero
        ? 'Composing cover art…'
        : refreshLabel;

  const useRefreshSpinnerIcon =
    isRefreshingHero ||
    selectedDescriptor.kind === 'illustrated' ||
    isLegacyRefreshOnly;

  const controlSurfaceClasses =
    'text-on-surface bg-surface/92 hover:bg-surface active:bg-surface-container border-outline-variant/75';

  return (
    <div className="w-full min-h-[304px] sm:min-h-[364px] md:min-h-[420px] lg:min-h-[456px] relative flex flex-col justify-between bg-background overflow-hidden">
      {/* True Full-Bleed Hero Stage (zero side or top vignette borders; smooth bottom melt into page canvas) */}
      <m.div
        initial={shouldAnimateThreshold ? {opacity: 0, scale: 1.015} : false}
        animate={{opacity: 1, scale: 1}}
        transition={{duration: 0.18, ease: EDITORIAL_EASE}}
        onAnimationComplete={() => {
          const current =
            useCoverTransitionStore.getState().activeLibraryTransition;
          if (current?.phase === 'to-library') {
            useCoverTransitionStore.getState().markLibrarySettled();
          }
        }}
        aria-hidden="true"
        data-testid={`library-header-banner-${library.id}`}
        className="pointer-events-none select-none absolute inset-x-0 top-0 bottom-3 sm:bottom-4 overflow-hidden z-0"
      >
        <div className="w-full h-full hero-stage-dissolve-mask">
          <LibraryHeroArtStage variant="header" library={library} />
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[56%] bg-gradient-to-b from-transparent via-background/70 to-background"
        />
      </m.div>

      {/* Top Bar: Dark-Glass Back to Reading Room Navigation over Full-Bleed Artwork */}
      <m.div
        initial={shouldAnimateThreshold ? {opacity: 0, y: -4} : false}
        animate={{opacity: 1, y: 0}}
        transition={{duration: 0.16, ease: EDITORIAL_EASE}}
        className="relative z-10 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-3 sm:pt-4 pointer-events-none"
      >
        <Link
          to="/"
          onClick={prepareReturnFromLibraryTransition}
          className="pointer-events-auto inline-flex items-center gap-1.5 min-h-[36px] font-label-caps-sm text-label-caps-sm sm:text-xs font-sans font-medium px-3.5 py-1.5 rounded-lg transition-all backdrop-blur-md shadow-2xs border text-white/95 hover:text-white bg-black/50 hover:bg-black/70 border-white/20"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Reading Room</span>
        </Link>
      </m.div>

      {/* Bottom Title, Book Count & Hero Art Controls */}
      <div className="relative z-20 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pb-3.5 sm:pb-5 md:pb-6 mt-auto pointer-events-none text-on-surface">
        <m.div
          initial={shouldAnimateThreshold ? {opacity: 0, y: 6} : false}
          animate={{opacity: 1, y: 0}}
          transition={{duration: 0.18, delay: 0.02, ease: EDITORIAL_EASE}}
        >
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 mb-1 sm:mb-1.5 max-w-full sm:max-w-[72%]">
            <h1
              className="font-display text-2xl sm:text-4xl md:text-[42px] font-bold tracking-tight line-clamp-2 break-words leading-[1.24] sm:leading-[1.2] pb-[0.06em] text-on-surface text-balance"
              title={library.name}
            >
              {toTitleCase(library.name)}
            </h1>
            {role === 'viewer' && (
              <Badge
                variant="outline"
                size="sm"
                className="bg-surface/85 text-on-surface border-outline-variant/75 backdrop-blur-sm shadow-2xs"
              >
                Read-Only
              </Badge>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 sm:gap-3 flex-wrap">
            <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
              <p className="font-mono tabular-nums text-label-caps-sm sm:text-label-caps uppercase tracking-wider text-on-surface-variant">
                {`${displayVolumeCount} ${displayVolumeCount === 1 ? 'book' : 'books'}`}
                {readBookCount > 0 ? ` • ${readBookCount} read` : ''}
                {' • '}
                {isOwner
                  ? collaboratorCount > 0
                    ? `Shared with ${collaboratorCount}`
                    : 'Owned by you'
                  : `Shared by ${toTitleCase(library.ownerName)}`}
              </p>
              {isSyncing && (
                <Badge
                  variant="outline"
                  size="sm"
                  className="flex items-center gap-1.5 backdrop-blur-sm font-label-caps text-on-surface bg-surface/85 border-outline-variant/75"
                >
                  <CloudUpload className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                  Syncing
                </Badge>
              )}
            </div>

            <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2 ml-auto">
              {canEdit && onSelectHeroStyle && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={!isOnline || isRefreshingHero}
                  onClick={() => setIsStylePickerOpen(true)}
                  onMouseEnter={() => void loadHeroStylePickerDialog()}
                  onFocus={() => void loadHeroStylePickerDialog()}
                  aria-haspopup="dialog"
                  aria-expanded={isStylePickerOpen}
                  aria-label={`Hero Art Style: ${selectedDescriptor.shortLabel}`}
                  title={
                    !isOnline
                      ? 'Unavailable while offline'
                      : isRefreshingHero
                        ? 'Composing cover art…'
                        : `Hero style: ${selectedDescriptor.label}`
                  }
                  className={`h-8 px-2.5 sm:px-3 rounded-lg border backdrop-blur-sm text-xs font-sans font-medium flex items-center gap-1.5 shadow-2xs whitespace-nowrap disabled:opacity-50 ${controlSurfaceClasses}`}
                >
                  <Palette className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">
                    {isRefreshingHero
                      ? 'Composing…'
                      : selectedDescriptor.shortLabel}
                  </span>
                  <ChevronDown className="w-3 h-3 opacity-80 shrink-0" />
                </Button>
              )}

              {canEdit && shuffleHandler && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={!isRefreshDisabled ? shuffleHandler : undefined}
                  disabled={isRefreshDisabled}
                  className={`flex items-center justify-center transition-colors w-8 h-8 rounded-lg border backdrop-blur-sm disabled:opacity-50 shadow-2xs ${controlSurfaceClasses}`}
                  title={refreshTitle}
                  aria-label={refreshLabel}
                >
                  {useRefreshSpinnerIcon ? (
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        isRefreshingHero ? 'animate-spin' : ''
                      }`}
                    />
                  ) : (
                    <Shuffle className="w-3.5 h-3.5" />
                  )}
                </Button>
              )}

              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setIsHeroLightboxOpen(true)}
                onMouseEnter={() => void loadLibraryHeroLightboxDialog()}
                onFocus={() => void loadLibraryHeroLightboxDialog()}
                aria-haspopup="dialog"
                aria-expanded={isHeroLightboxOpen}
                aria-label="Expand Hero Artwork"
                title="View full hero artwork"
                className={`flex items-center justify-center transition-colors w-8 h-8 rounded-lg border backdrop-blur-sm shadow-2xs ${controlSurfaceClasses}`}
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        </m.div>
      </div>

      {isHeroLightboxOpen && (
        <Suspense fallback={null}>
          <LazyLibraryHeroLightboxDialog
            isOpen={isHeroLightboxOpen}
            onClose={() => setIsHeroLightboxOpen(false)}
            library={library}
            displayBookCount={displayVolumeCount}
            isOwner={isOwner}
            canEdit={canEdit}
            isOnline={isOnline}
            isRefreshingHero={isRefreshingHero}
            onOpenStylePicker={
              canEdit && onSelectHeroStyle
                ? () => setIsStylePickerOpen(true)
                : undefined
            }
            onReshuffleOrRefresh={canEdit ? shuffleHandler : undefined}
            refreshLabel={refreshLabel}
            refreshTitle={refreshTitle}
            isRefreshDisabled={isRefreshDisabled}
            useRefreshSpinnerIcon={useRefreshSpinnerIcon}
          />
        </Suspense>
      )}

      {canEdit && onSelectHeroStyle && isStylePickerOpen && (
        <Suspense fallback={null}>
          <LazyHeroStylePickerDialog
            isOpen={isStylePickerOpen}
            onClose={() => setIsStylePickerOpen(false)}
            selectedStyle={selectedStyleId}
            hasAiPlan={hasAiPlan}
            availableCoverCount={availableCoverCount}
            onSelectStyle={onSelectHeroStyle}
          />
        </Suspense>
      )}
    </div>
  );
}
