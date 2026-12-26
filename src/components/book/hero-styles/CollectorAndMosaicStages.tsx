import {useCallback, useState} from 'react';
import {buildResponsiveCoverUrl} from '../../../lib/coverProxy';
import {hashClientSeed} from './heroAppearance';
import {
  CoverTile,
  deriveSpineWidthTier,
  extractAuthorSurname,
  extractYearLabel,
  type HeroStyleStageProps,
  SPINE_HEIGHT_CLASSES_CARD,
  SPINE_HEIGHT_CLASSES_HEADER,
  SPINE_HEIGHT_CLASSES_LIGHTBOX,
} from './HeroTilePrimitives';

/**
 * Collector's Spine Row (`collector_spines`):
 * Dense, architectural row of 28–36 upright physical spines combining real
 * straightened shelf-scan spine photographs (`spineImageUrl`) with 3D cover-wrapped
 * edition bindings (`coverUrl` hinge wrap + bookcloth veil + cylindrical French-groove
 * lighting + crisp vertical `Plus Jakarta Sans` & `JetBrains Mono` spine stamping).
 * Purely ambient & non-interactive across all variants.
 */
export function CollectorSpinesStage({
  items,
  variant,
  collectionIndex,
  onCoverBroken,
}: HeroStyleStageProps) {
  const [brokenSpineUrls, setBrokenSpineUrls] = useState<Set<string>>(
    () => new Set(),
  );
  const [rawFallbackUrls, setRawFallbackUrls] = useState<Set<string>>(
    () => new Set(),
  );

  const markRawFallback = useCallback((rawUrl: string) => {
    setRawFallbackUrls(prev => {
      if (prev.has(rawUrl)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(rawUrl);
      return next;
    });
  }, []);

  const handleSpineCropBroken = useCallback((spineUrl: string) => {
    setBrokenSpineUrls(prev => {
      if (prev.has(spineUrl)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(spineUrl);
      return next;
    });
  }, []);

  const maxItems = variant === 'card' ? 12 : 36;
  const shown = items.slice(0, maxItems);
  const isEagerCard = collectionIndex === 0;

  const heightPool =
    variant === 'lightbox'
      ? SPINE_HEIGHT_CLASSES_LIGHTBOX
      : variant === 'card'
        ? SPINE_HEIGHT_CLASSES_CARD
        : SPINE_HEIGHT_CLASSES_HEADER;

  return (
    <div
      data-testid={`hero-style-collector_spines-${variant}`}
      className={`relative w-full h-full overflow-hidden select-none pointer-events-none ${
        variant === 'header'
          ? 'bg-gradient-to-b from-background via-surface-container-low/85 to-surface-container/60'
          : 'bg-gradient-to-b from-surface-container-low via-surface-container/90 to-surface-container-high'
      }`}
    >
      {/* Subtle Architectural Backboard Boiserie Lines */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 bottom-0 flex justify-evenly opacity-40"
      >
        <div className="w-px h-full bg-outline-variant/45" />
        <div className="w-px h-full bg-outline-variant/35" />
        <div className="w-px h-full bg-outline-variant/45" />
      </div>

      <div
        className={
          variant === 'lightbox'
            ? 'relative z-10 w-full h-full px-3 sm:px-6 md:px-10 pb-6 sm:pb-9 pt-6 sm:pt-10 flex flex-col justify-end'
            : variant === 'card'
              ? 'absolute inset-x-2.5 bottom-3 top-3 flex flex-col justify-end'
              : 'relative z-10 w-full h-full px-1 sm:px-3 lg:px-6 pt-11 sm:pt-12 md:pt-14 pb-1 flex flex-col justify-end'
        }
      >
        <div
          className={
            variant === 'lightbox'
              ? 'relative z-10 flex items-end justify-center gap-[1.5px] sm:gap-[2px] md:gap-[3px] overflow-hidden px-0.5'
              : variant === 'card'
                ? 'relative z-10 flex items-end justify-center gap-[1.5px] sm:gap-[2px] overflow-hidden px-0.5'
                : 'relative z-10 flex items-end justify-center gap-[1.5px] sm:gap-[2px] md:gap-[3px] overflow-hidden'
          }
        >
          {shown.map((item, idx) => {
            const seed = hashClientSeed(`${item.bookId}::${item.title}`);
            const heightClass =
              heightPool[(seed + idx * 3) % heightPool.length];
            const {widthClass, showTailLabel} = deriveSpineWidthTier(
              item,
              seed,
              variant,
            );
            const hasRealSpine = Boolean(
              item.spineImageUrl && !brokenSpineUrls.has(item.spineImageUrl),
            );
            const surname = extractAuthorSurname(item.author);
            const tailStamp =
              surname || extractYearLabel(item.publishedDate, idx);

            const responsiveHideClass =
              variant === 'card'
                ? idx >= 10
                  ? 'hidden sm:flex'
                  : 'flex'
                : idx >= 30
                  ? 'hidden xl:flex'
                  : idx >= 25
                    ? 'hidden lg:flex'
                    : idx >= 20
                      ? 'hidden sm:flex'
                      : 'flex';

            const shouldLoadSpineEager =
              variant !== 'card' ? idx < 6 : isEagerCard && idx < 4;

            const rawSpineUrl = item.spineImageUrl;
            const proxiedSpineUrl = rawSpineUrl
              ? buildResponsiveCoverUrl(rawSpineUrl, 160)
              : undefined;
            const useProxiedSpine = Boolean(
              rawSpineUrl &&
              proxiedSpineUrl &&
              proxiedSpineUrl !== rawSpineUrl &&
              !rawFallbackUrls.has(rawSpineUrl),
            );
            const activeSpineSrc = useProxiedSpine
              ? proxiedSpineUrl
              : rawSpineUrl;

            const proxiedCoverUrl = buildResponsiveCoverUrl(item.coverUrl, 160);
            const useProxiedCover = Boolean(
              proxiedCoverUrl &&
              proxiedCoverUrl !== item.coverUrl &&
              !rawFallbackUrls.has(item.coverUrl),
            );
            const activeCoverSrc =
              useProxiedCover && proxiedCoverUrl
                ? proxiedCoverUrl
                : item.coverUrl;

            return (
              <div
                key={`collector-spine-${item.bookId}-${idx}`}
                data-spine-mode={hasRealSpine ? 'real-crop' : 'cover-wrap'}
                className={`relative ${heightClass} ${widthClass} ${responsiveHideClass} rounded-t-[2px] rounded-b-[1px] overflow-hidden border border-black/25 dark:border-white/15 shadow-elevation-1 shrink-0 flex-col items-center justify-between`}
              >
                {/* Base Archival Bookcloth Color */}
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 w-full h-full"
                  preserveAspectRatio="none"
                >
                  <rect width="100%" height="100%" fill={item.accentHex} />
                </svg>

                {hasRealSpine ? (
                  <img
                    src={activeSpineSrc}
                    alt={item.title}
                    loading={shouldLoadSpineEager ? 'eager' : 'lazy'}
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={() => {
                      if (rawSpineUrl) {
                        if (useProxiedSpine) {
                          markRawFallback(rawSpineUrl);
                          return;
                        }
                        handleSpineCropBroken(rawSpineUrl);
                        if (item.coverUrl === rawSpineUrl) {
                          onCoverBroken(item.coverUrl);
                        }
                      }
                    }}
                    className="relative z-10 w-full h-full object-cover select-none"
                  />
                ) : (
                  <>
                    {/* Wrapped Real Edition Cover Left-Hinge Texture */}
                    <img
                      src={activeCoverSrc}
                      alt={item.title}
                      loading={shouldLoadSpineEager ? 'eager' : 'lazy'}
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={() => {
                        if (useProxiedCover) {
                          markRawFallback(item.coverUrl);
                          return;
                        }
                        onCoverBroken(item.coverUrl);
                      }}
                      className="pointer-events-none absolute inset-0 w-full h-full object-cover object-left scale-x-[2.5] blur-[0.6px] opacity-80 select-none"
                    />

                    {/* Archival Cloth Readability Veil */}
                    <svg
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 w-full h-full"
                      preserveAspectRatio="none"
                    >
                      <rect
                        width="100%"
                        height="100%"
                        fill={item.accentHex}
                        fillOpacity="0.48"
                      />
                    </svg>
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-black/22"
                    />

                    {/* Crisp Geometric Sans + Tabular Mono Spine Stamping */}
                    <div className="relative z-10 w-full h-full py-2 sm:py-2.5 px-0.5 flex flex-col items-center justify-between gap-1.5 overflow-hidden">
                      <span
                        className={`[writing-mode:vertical-rl] font-display font-semibold tracking-tight text-white/95 truncate max-h-[76%] leading-none drop-shadow-2xs ${
                          variant === 'card'
                            ? 'text-[8.5px] sm:text-[9px]'
                            : 'text-[9px] sm:text-[10px] md:text-[11px]'
                        }`}
                      >
                        {item.title}
                      </span>

                      {showTailLabel && (
                        <span className="[writing-mode:vertical-rl] font-mono tabular-nums text-[7px] sm:text-[8px] uppercase tracking-wider text-white/80 shrink-0 leading-none">
                          {tailStamp}
                        </span>
                      )}
                    </div>
                  </>
                )}

                {/* Cylindrical Spine Rim Highlight, Headband & French-Groove Crease */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-20 bg-gradient-to-r from-white/25 via-transparent to-black/32"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[2px] bg-white/25"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-[2px] z-20 w-px bg-black/20"
                />
              </div>
            );
          })}
        </div>

        {/* Extruded Archival Shelf Ledge & Soft Contact Shadow (card & lightbox; header dissolves cleanly into background) */}
        {variant !== 'header' && (
          <>
            <div
              aria-hidden="true"
              className={`relative z-20 ${
                variant === 'lightbox' ? 'h-2.5 sm:h-3' : 'h-1.5 sm:h-2'
              } w-full rounded-[1px] bg-gradient-to-b from-surface-bright via-surface-container-highest to-outline-variant/85 border-t border-white/45 dark:border-white/15 shadow-xs`}
            />
            <div
              aria-hidden="true"
              className={`${
                variant === 'lightbox' ? 'h-3' : 'h-1.5'
              } w-[98%] mx-auto bg-gradient-to-b from-black/15 dark:from-black/45 to-transparent`}
            />
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Dense Cover Mosaic (`cover_mosaic`):
 * Quilted editorial contact wall showcasing 24–42 real book covers across
 * harmonic `1×1` and `2×2` (`2:3`-ratio) tiles packed cleanly via CSS `grid-flow-dense`.
 * Purely ambient on card & header; interactive cover links inside the lightbox.
 */
export function CoverMosaicStage({
  items,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
}: HeroStyleStageProps) {
  const maxItems = variant === 'card' ? 9 : 42;
  const shown = items.slice(0, maxItems);
  const isDensePool = variant !== 'card' && shown.length >= 16;

  // Deterministic editorial focal anchors (`2×2` preserves exact 2:3 cover aspect ratio)
  // On `card`, 1 featured `2×2` + 8 standard `1×1` = 12 grid cells (exact 6×2 desktop / 4×3 mobile).
  const featuredIndices = new Set<number>();
  if (variant === 'card') {
    if (shown.length >= 9) {
      featuredIndices.add(2);
    }
  } else if (shown.length >= 24) {
    featuredIndices.add(2);
    featuredIndices.add(11);
    featuredIndices.add(21);
  } else if (shown.length >= 16) {
    featuredIndices.add(2);
    featuredIndices.add(10);
  }

  const gridColumnClass = isDensePool
    ? variant === 'lightbox'
      ? 'grid-cols-6 sm:grid-cols-9 md:grid-cols-12 gap-1.5 sm:gap-2 p-2.5 sm:p-4'
      : 'grid-cols-6 sm:grid-cols-9 md:grid-cols-11 lg:grid-cols-14 gap-1 sm:gap-1.5 px-1 sm:px-2 pt-1'
    : variant === 'card'
      ? 'grid-cols-4 sm:grid-cols-6 gap-1.5 p-2'
      : variant === 'lightbox'
        ? 'grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2 p-4'
        : 'grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-1.5 sm:gap-2 px-3 sm:px-6 pt-8 sm:pt-10';

  return (
    <div
      data-testid={`hero-style-cover_mosaic-${variant}`}
      className={`relative w-full h-full overflow-hidden select-none ${
        variant === 'header' ? 'bg-background' : 'bg-surface-container-high/85'
      }`}
    >
      <div
        className={`w-full ${
          isDensePool ? 'min-h-full' : 'h-full content-center'
        } grid grid-flow-dense auto-rows-max ${gridColumnClass}`}
      >
        {shown.map((item, idx) => {
          const isFeatured = featuredIndices.has(idx);
          return (
            <div
              key={`mosaic-${item.bookId}-${idx}`}
              data-mosaic-size={isFeatured ? 'featured' : 'standard'}
              className={
                isFeatured
                  ? 'col-span-2 row-span-2 aspect-[2/3] w-full h-full'
                  : 'aspect-[2/3] w-full h-full'
              }
            >
              <CoverTile
                item={item}
                index={idx}
                variant={variant}
                libraryId={libraryId}
                collectionIndex={collectionIndex}
                onCoverBroken={onCoverBroken}
                onBookNavigate={onBookNavigate}
                className={`relative block w-full h-full rounded-[2px] sm:rounded-[3px] overflow-hidden border border-black/15 dark:border-white/12 bg-surface-container shadow-2xs ${
                  variant === 'lightbox'
                    ? 'hover:z-20 hover:scale-[1.03] hover:shadow-elevation-2'
                    : ''
                }`}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
