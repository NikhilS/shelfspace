import {Suspense, lazy, useEffect, useMemo, useState} from 'react';
import {Link} from 'react-router-dom';
import {AnimatePresence, m} from 'motion/react';
import {type Library, type Book, type LibraryHeroStyle} from '../../types';
import {toTitleCase} from '../../lib/utils';
import {
  ArrowLeft,
  ChevronDown,
  CloudUpload,
  Maximize2,
  Palette,
  RefreshCw,
  Shuffle,
} from 'lucide-react';
import {Badge} from '../../components/ui/badge';
import {Button} from '../../components/ui/button';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {EDITORIAL_EASE, usePrefersReducedMotion} from '../../lib/motion';
import {useCoverTransitionStore} from '../../stores/coverTransitionStore';
import {prepareReturnFromLibraryTransition} from '../../lib/libraryTransition';
import {LibraryHeroArtStage} from '../../components/book/LibraryHeroArtStage';
import {
  LIBRARY_HERO_STYLE_OPTIONS,
  resolveEffectiveHeroAppearance,
} from '../../components/book/hero-styles/heroAppearance';

function loadHeroStylePickerDialog() {
  return import('./HeroStylePickerDialog').then(m => ({
    default: m.HeroStylePickerDialog,
  }));
}
function loadLibraryHeroLightboxDialog() {
  return import('./LibraryHeroLightboxDialog').then(m => ({
    default: m.LibraryHeroLightboxDialog,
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

  const initialAppearance = useMemo(
    () =>
      resolveEffectiveHeroAppearance({
        library,
        fallbackBooks: books,
        maxVisible:
          library.heroConfig?.style === 'cover_mosaic'
            ? 42
            : library.heroConfig?.style === 'collector_spines'
              ? 36
              : 20,
      }),
    [library, books],
  );

  const [usesDarkPhotoScrim, setUsesDarkPhotoScrim] = useState(
    initialAppearance.usesDarkPhotoScrim,
  );

  useEffect(() => {
    setUsesDarkPhotoScrim(initialAppearance.usesDarkPhotoScrim);
  }, [initialAppearance.usesDarkPhotoScrim]);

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

  const selectedStyleId = initialAppearance.configuredStyle;
  const selectedStyleOption =
    LIBRARY_HERO_STYLE_OPTIONS.find(opt => opt.id === selectedStyleId) ??
    LIBRARY_HERO_STYLE_OPTIONS[0];

  const isAiStyleSelected = selectedStyleId === 'ai_illustration';
  const shuffleHandler = onReshuffleHero ?? onRefreshHero;
  const isLegacyRefreshOnly = !onReshuffleHero && Boolean(onRefreshHero);
  const requiresAiForRefresh = isAiStyleSelected || isLegacyRefreshOnly;
  const isRefreshDisabled =
    isRefreshingHero || !isOnline || (requiresAiForRefresh && !hasAiPlan);

  const isArchivalLineArtSelected = selectedStyleId === 'archival_illustration';
  const refreshLabel =
    isAiStyleSelected || isLegacyRefreshOnly
      ? 'Refresh Banner'
      : isArchivalLineArtSelected
        ? 'Next Illustration Scene'
        : 'Reshuffle Hero Books';

  const refreshTitle = !isOnline
    ? 'Unavailable while offline'
    : requiresAiForRefresh && !hasAiPlan
      ? 'Requires AI Plan (Admin-enabled)'
      : isRefreshingHero
        ? 'Updating showcase...'
        : refreshLabel;

  const useRefreshSpinnerIcon =
    isRefreshingHero || isAiStyleSelected || isLegacyRefreshOnly;

  // Bottom controls sit cleanly in the calm background-dissolve zone
  const controlSurfaceClasses =
    'text-on-surface bg-surface/92 hover:bg-surface active:bg-surface-container border-outline-variant/75';

  return (
    <div className="w-full min-h-[304px] sm:min-h-[364px] md:min-h-[420px] lg:min-h-[456px] relative flex flex-col justify-between bg-background overflow-hidden">
      {/* Tall Full-Bleed Ambient Hero Stage with Perceptual Vertical Mask Dissolve into Page Canvas */}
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
          <AnimatePresence mode="wait" initial={false}>
            <m.div
              key={`${selectedStyleId}:${library.heroConfig?.seed ?? 0}:${library.heroImageUrl ?? ''}`}
              initial={reducedMotion ? false : {opacity: 0}}
              animate={{opacity: 1}}
              exit={reducedMotion ? undefined : {opacity: 0}}
              transition={
                reducedMotion
                  ? {duration: 0}
                  : {duration: 0.22, ease: EDITORIAL_EASE}
              }
              className="w-full h-full"
            >
              <LibraryHeroArtStage
                variant="header"
                library={library}
                books={books}
                onDarkScrimChange={setUsesDarkPhotoScrim}
              />
            </m.div>
          </AnimatePresence>
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[58%] bg-gradient-to-b from-transparent via-background/70 to-background"
        />
      </m.div>

      {/* Top Bar: Back to Reading Room Navigation */}
      <m.div
        initial={shouldAnimateThreshold ? {opacity: 0, y: -4} : false}
        animate={{opacity: 1, y: 0}}
        transition={{duration: 0.16, ease: EDITORIAL_EASE}}
        className="relative z-10 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-3 sm:pt-4 pointer-events-none"
      >
        <Link
          to="/"
          onClick={prepareReturnFromLibraryTransition}
          className={`pointer-events-auto inline-flex items-center gap-1.5 font-label-caps-sm text-label-caps-sm sm:text-xs font-sans font-medium px-3 py-1.5 rounded-lg transition-all backdrop-blur-md shadow-2xs border ${
            usesDarkPhotoScrim
              ? 'text-white/95 hover:text-white bg-black/45 hover:bg-black/65 border-white/20'
              : 'text-on-surface hover:text-primary bg-surface/92 hover:bg-surface border-outline-variant/75'
          }`}
        >
          <ArrowLeft className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
          <span>Reading Room</span>
        </Link>
      </m.div>

      {/* Bottom Title & Curatorial Metadata + Hero Art Controls (resting in calm dissolve zone) */}
      <div className="relative z-20 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pb-3.5 sm:pb-5 md:pb-6 mt-auto pointer-events-none text-on-surface">
        <m.div
          initial={shouldAnimateThreshold ? {opacity: 0, y: 6} : false}
          animate={{opacity: 1, y: 0}}
          transition={{duration: 0.18, delay: 0.02, ease: EDITORIAL_EASE}}
        >
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 mb-1 sm:mb-1.5 max-w-full sm:max-w-[72%]">
            <h1
              className="font-serif text-2xl sm:text-4xl md:text-[42px] font-bold tracking-tight line-clamp-1 sm:line-clamp-2 break-words leading-[1.1] text-on-surface text-balance"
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
                {' • '}
                {isOwner
                  ? 'Owned by you'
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
                  aria-label={`Hero Art Style: ${selectedStyleOption.shortLabel}`}
                  title={
                    !isOnline
                      ? 'Unavailable while offline'
                      : `Hero style: ${selectedStyleOption.label}`
                  }
                  className={`h-7 sm:h-8 px-2.5 rounded-lg border backdrop-blur-sm text-xs font-sans font-medium flex items-center gap-1.5 shadow-2xs whitespace-nowrap disabled:opacity-50 ${controlSurfaceClasses}`}
                >
                  <Palette className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">
                    {selectedStyleOption.shortLabel}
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
                  className={`flex items-center justify-center transition-colors w-7 h-7 sm:w-8 sm:h-8 rounded-lg border backdrop-blur-sm disabled:opacity-50 shadow-2xs ${controlSurfaceClasses}`}
                  title={refreshTitle}
                  aria-label={refreshLabel}
                >
                  {useRefreshSpinnerIcon ? (
                    <RefreshCw
                      className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${
                        isRefreshingHero ? 'animate-spin' : ''
                      }`}
                    />
                  ) : (
                    <Shuffle className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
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
                className={`flex items-center justify-center transition-colors w-7 h-7 sm:w-8 sm:h-8 rounded-lg border backdrop-blur-sm shadow-2xs ${controlSurfaceClasses}`}
              >
                <Maximize2 className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              </Button>
            </div>
          </div>
        </m.div>
      </div>

      {/* Expanded Exhibition Lightbox (mounted ahead of HeroStylePickerDialog so style picker stacks cleanly on top) */}
      {isHeroLightboxOpen && (
        <Suspense fallback={null}>
          <LazyLibraryHeroLightboxDialog
            isOpen={isHeroLightboxOpen}
            onClose={() => setIsHeroLightboxOpen(false)}
            library={library}
            books={books}
            displayBookCount={displayVolumeCount}
            isOwner={isOwner}
            canEdit={canEdit}
            isOnline={isOnline}
            hasAiPlan={hasAiPlan}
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
            onSelectStyle={onSelectHeroStyle}
          />
        </Suspense>
      )}
    </div>
  );
}
