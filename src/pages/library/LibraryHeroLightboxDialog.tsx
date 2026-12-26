import type React from 'react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Link} from 'react-router-dom';
import {m} from 'motion/react';
import {
  ChevronDown,
  Download,
  Palette,
  RefreshCw,
  Shuffle,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import {Button, buttonVariants} from '../../components/ui/button';
import type {Book, Library} from '../../types';
import {cn, toTitleCase} from '../../lib/utils';
import {LibraryHeroArtStage} from '../../components/book/LibraryHeroArtStage';
import {
  type EffectiveHeroAppearance,
  LIBRARY_HERO_STYLE_OPTIONS,
  resolveEffectiveHeroAppearance,
} from '../../components/book/hero-styles';

export interface LibraryHeroLightboxDialogProps {
  isOpen: boolean;
  onClose: () => void;
  library: Library;
  books: Book[];
  displayBookCount: number;
  isOwner: boolean;
  canEdit: boolean;
  isOnline: boolean;
  hasAiPlan: boolean;
  isRefreshingHero: boolean;
  onOpenStylePicker?: () => void;
  onReshuffleOrRefresh?: () => void;
  refreshLabel?: string;
  refreshTitle?: string;
  isRefreshDisabled?: boolean;
  useRefreshSpinnerIcon?: boolean;
}

const ZOOM_SCALE = 1.75;
const MAX_PAN_PERCENT = 21;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function buildDownloadFilename(libraryName: string): string {
  const slug =
    libraryName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'library';
  return `${slug}-sanctuary.png`;
}

/**
 * Museum-Grade Expanded Exhibition Lightbox for Library Hero Artwork.
 * Presents both `Illustrated Sanctuary` paintings (at full 16:9 unobstructed aspect
 * with interactive optical zoom & pan) and the 5 live cluster-curated cover/spine
 * installations at full gallery scale, paired with a curatorial placard and
 * clickable featured editions index.
 */
export function LibraryHeroLightboxDialog({
  isOpen,
  onClose,
  library,
  books,
  displayBookCount,
  isOwner,
  canEdit,
  isOnline,
  hasAiPlan,
  isRefreshingHero,
  onOpenStylePicker,
  onReshuffleOrRefresh,
  refreshLabel = 'Reshuffle Hero Books',
  refreshTitle = 'Reshuffle Hero Books',
  isRefreshDisabled = false,
  useRefreshSpinnerIcon = false,
}: LibraryHeroLightboxDialogProps) {
  const fallbackAppearance = useMemo(
    () =>
      resolveEffectiveHeroAppearance({
        library,
        fallbackBooks: books,
        maxVisible:
          library.heroConfig?.style === 'cover_mosaic'
            ? 42
            : library.heroConfig?.style === 'collector_spines'
              ? 36
              : 18,
      }),
    [library, books],
  );

  const [liveAppearance, setLiveAppearance] =
    useState<EffectiveHeroAppearance | null>(null);
  const [isZoomed, setIsZoomed] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [panOffset, setPanOffset] = useState<{x: number; y: number}>({
    x: 0,
    y: 0,
  });

  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setIsZoomed(false);
      setIsDragging(false);
      setPanOffset({x: 0, y: 0});
    }
  }, [isOpen, library.heroImageUrl, library.heroConfig?.style]);

  const effectiveAppearance = liveAppearance ?? fallbackAppearance;
  const activeStyleOption =
    LIBRARY_HERO_STYLE_OPTIONS.find(
      opt => opt.id === effectiveAppearance.activeStyle,
    ) ?? LIBRARY_HERO_STYLE_OPTIONS[0];
  const configuredStyleOption =
    LIBRARY_HERO_STYLE_OPTIONS.find(
      opt => opt.id === effectiveAppearance.configuredStyle,
    ) ?? activeStyleOption;

  const isPhotoStage =
    effectiveAppearance.showPhotoBackdrop && Boolean(library.heroImageUrl);
  const isIllustrationStage =
    isPhotoStage || effectiveAppearance.activeStyle === 'archival_illustration';
  const featuredItems = effectiveAppearance.allCandidateItems.slice(0, 20);
  const totalThemes = library.heroConfig?.totalClusters;

  const toggleZoom = useCallback(() => {
    setIsZoomed(prev => {
      if (prev) {
        setPanOffset({x: 0, y: 0});
      }
      return !prev;
    });
  }, []);

  const handleStagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isPhotoStage) {
        return;
      }
      if (!isZoomed) {
        dragStateRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          originX: 0,
          originY: 0,
          moved: false,
        };
        return;
      }
      if (typeof e.currentTarget.setPointerCapture === 'function') {
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      setIsDragging(true);
      dragStateRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: panOffset.x,
        originY: panOffset.y,
        moved: false,
      };
    },
    [isPhotoStage, isZoomed, panOffset.x, panOffset.y],
  );

  const handleStagePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== e.pointerId || !isZoomed) {
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        drag.moved = true;
      }
      const deltaXPercent = (dx / rect.width) * 100;
      const deltaYPercent = (dy / rect.height) * 100;
      setPanOffset({
        x: clamp(
          drag.originX + deltaXPercent,
          -MAX_PAN_PERCENT,
          MAX_PAN_PERCENT,
        ),
        y: clamp(
          drag.originY + deltaYPercent,
          -MAX_PAN_PERCENT,
          MAX_PAN_PERCENT,
        ),
      });
    },
    [isZoomed],
  );

  const handleStagePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      dragStateRef.current = null;
      setIsDragging(false);
      if (!drag || drag.pointerId !== e.pointerId || !isPhotoStage) {
        return;
      }
      if (!drag.moved) {
        toggleZoom();
      }
    },
    [isPhotoStage, toggleZoom],
  );

  const canDownloadPhoto =
    isPhotoStage &&
    typeof library.heroImageUrl === 'string' &&
    library.heroImageUrl.startsWith('data:image/');

  void hasAiPlan;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={open => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="p-0 sm:p-0 gap-0 sm:max-w-5xl sm:w-[calc(100vw-3rem)] max-h-[92dvh] overflow-hidden flex flex-col bg-surface border-outline-variant/80"
      >
        {/* 1. Full-Scale Unobstructed Museum Artwork Frame */}
        <div className="p-3 sm:p-5 pb-0 sm:pb-0 bg-surface">
          <div
            data-testid="library-hero-lightbox-stage"
            onPointerDown={isPhotoStage ? handleStagePointerDown : undefined}
            onPointerMove={isPhotoStage ? handleStagePointerMove : undefined}
            onPointerUp={isPhotoStage ? handleStagePointerUp : undefined}
            className={`relative w-full min-h-[230px] aspect-[16/10] sm:aspect-[16/9] max-h-[54dvh] sm:max-h-[58vh] rounded-xl overflow-hidden border border-outline-variant/65 bg-surface-container-low ${
              isPhotoStage
                ? isZoomed
                  ? 'cursor-grab active:cursor-grabbing touch-none'
                  : 'cursor-zoom-in'
                : ''
            }`}
          >
            <m.div
              animate={
                isPhotoStage && isZoomed
                  ? {
                      scale: ZOOM_SCALE,
                      x: `${panOffset.x}%`,
                      y: `${panOffset.y}%`,
                    }
                  : {scale: 1, x: '0%', y: '0%'}
              }
              transition={
                isDragging
                  ? {duration: 0}
                  : {duration: 0.18, ease: [0.16, 1, 0.3, 1]}
              }
              className="w-full h-full"
            >
              <LibraryHeroArtStage
                variant="lightbox"
                library={library}
                books={books}
                onAppearanceChange={setLiveAppearance}
                onBookNavigate={() => onClose()}
              />
            </m.div>

            {isRefreshingHero && (
              <div className="pointer-events-none absolute inset-0 bg-surface/35 backdrop-blur-[2px] flex items-center justify-center">
                <div className="px-3.5 py-2 rounded-lg bg-surface/95 border border-outline-variant/75 shadow-elevation-2 flex items-center gap-2 text-xs font-sans font-medium text-on-surface">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-tertiary" />
                  <span>Curating fresh showcase…</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 2. Curatorial Exhibition Placard & Live Studio Controls */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-outline-variant/55">
          <DialogHeader className="space-y-1 min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums uppercase tracking-widest text-on-surface-variant flex-wrap">
              <span>{activeStyleOption.label}</span>
              {typeof totalThemes === 'number' && totalThemes > 1 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{`${totalThemes} shelf themes`}</span>
                </>
              )}
            </div>

            <DialogTitle className="font-display text-lg sm:text-2xl font-bold tracking-tight text-on-surface truncate">
              {toTitleCase(library.name)}
            </DialogTitle>

            <DialogDescription asChild>
              <div className="flex items-center gap-2 text-xs sm:text-sm font-sans text-on-surface-variant flex-wrap">
                <span className="font-mono tabular-nums">
                  {`${displayBookCount} ${displayBookCount === 1 ? 'book' : 'books'}`}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {isOwner
                    ? 'Owned by you'
                    : `Shared by ${toTitleCase(library.ownerName)}`}
                </span>
                <span aria-hidden="true" className="hidden sm:inline">
                  ·
                </span>
                <span className="hidden sm:inline text-on-surface-variant/85">
                  {activeStyleOption.inspiration}
                </span>
              </div>
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {isPhotoStage && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={toggleZoom}
                aria-label={
                  isZoomed ? 'Reset artwork zoom' : 'Zoom into artwork'
                }
                className="h-8 px-3 rounded-lg text-xs font-sans font-medium flex items-center gap-1.5 whitespace-nowrap"
              >
                {isZoomed ? (
                  <>
                    <ZoomOut className="w-3.5 h-3.5 shrink-0" />
                    <span>Fit View</span>
                  </>
                ) : (
                  <>
                    <ZoomIn className="w-3.5 h-3.5 shrink-0" />
                    <span>Zoom</span>
                  </>
                )}
              </Button>
            )}

            {canDownloadPhoto && library.heroImageUrl && (
              <a
                href={library.heroImageUrl}
                download={buildDownloadFilename(library.name)}
                aria-label="Download hero illustration"
                className={cn(
                  buttonVariants({variant: 'outline', size: 'sm'}),
                  'h-8 px-3 rounded-lg text-xs font-sans font-medium flex items-center gap-1.5 whitespace-nowrap',
                )}
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">Save Art</span>
              </a>
            )}

            {canEdit && onOpenStylePicker && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!isOnline || isRefreshingHero}
                onClick={onOpenStylePicker}
                aria-label="Change hero art style"
                className="h-8 px-3 rounded-lg text-xs font-sans font-medium flex items-center gap-1.5 whitespace-nowrap"
              >
                <Palette className="w-3.5 h-3.5 shrink-0" />
                <span>{configuredStyleOption.shortLabel}</span>
                <ChevronDown className="w-3 h-3 opacity-75 shrink-0" />
              </Button>
            )}

            {canEdit && onReshuffleOrRefresh && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isRefreshDisabled}
                onClick={!isRefreshDisabled ? onReshuffleOrRefresh : undefined}
                title={refreshTitle}
                aria-label={refreshLabel}
                className="h-8 px-3 rounded-lg text-xs font-sans font-medium flex items-center gap-1.5 whitespace-nowrap"
              >
                {useRefreshSpinnerIcon ? (
                  <RefreshCw
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isRefreshingHero ? 'animate-spin' : ''
                    }`}
                  />
                ) : (
                  <Shuffle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="hidden sm:inline">
                  {useRefreshSpinnerIcon ? 'Refresh' : 'Reshuffle'}
                </span>
              </Button>
            )}

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label="Close expanded artwork view"
              className="h-8 w-8 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container shrink-0 ml-auto sm:ml-0"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {/* 3. Featured Shelf Editions Strip */}
        {featuredItems.length > 0 && (
          <div className="px-4 sm:px-6 py-3 bg-surface-container-low/65 overflow-x-auto">
            <div className="flex items-center gap-4 min-w-max">
              <span className="font-mono tabular-nums text-[10px] uppercase tracking-widest text-on-surface-variant shrink-0">
                {isIllustrationStage ? 'Shelf Inspiration' : 'Featured Books'}
              </span>
              <span
                aria-hidden="true"
                className="h-3.5 w-px bg-outline-variant/70 shrink-0"
              />
              <div className="flex items-center gap-4">
                {featuredItems.map((item, idx) => (
                  <Link
                    key={`caption-${item.bookId}`}
                    to={`/library/${encodeURIComponent(library.id)}/book/${encodeURIComponent(item.bookId)}`}
                    onClick={onClose}
                    className="group flex items-center gap-2 py-0.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                  >
                    <span className="font-mono tabular-nums text-[10px] text-on-surface-variant/75">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <img
                      src={item.coverUrl}
                      alt=""
                      aria-hidden="true"
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="w-5 h-7 rounded-[2px] object-cover border border-outline-variant/70 bg-surface shrink-0 group-hover:scale-105 transition-transform duration-150"
                    />
                    <div className="max-w-[148px] sm:max-w-[180px] min-w-0">
                      <div className="font-display text-xs font-semibold text-on-surface group-hover:text-primary transition-colors truncate leading-tight">
                        {item.title}
                      </div>
                      {item.author && (
                        <div className="font-sans text-[11px] text-on-surface-variant truncate leading-tight">
                          {item.author}
                        </div>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
