import React from 'react';
import {Link} from 'react-router-dom';
import type {HeroShowcaseItem} from '../../../types';
import {
  CoverTile,
  extractYearLabel,
  type HeroStyleStageProps,
  PLINTH_ROTATION_CLASSES,
} from './heroTilePrimitives';

/**
 * 1. Vitsoe 606 Modular Face-Out Rail (Two-tier Dieter Rams aluminum wall tracks & shelf ledges)
 */
export function VitsoeRailStage({
  items,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
}: HeroStyleStageProps) {
  const maxItems = variant === 'card' ? 12 : variant === 'lightbox' ? 18 : 20;
  const shown = items.slice(0, maxItems);
  const isTwoTier = shown.length >= 6;
  const splitAt = isTwoTier ? Math.ceil(shown.length / 2) : shown.length;
  const rows = isTwoTier
    ? [shown.slice(0, splitAt), shown.slice(splitAt)]
    : [shown];

  const trackPositions =
    variant === 'card'
      ? ['left-[14%]', 'left-[50%]', 'left-[86%]']
      : ['left-[12%]', 'left-[37%]', 'left-[63%]', 'left-[88%]'];

  return (
    <div
      data-testid={`hero-style-vitsoe_rail-${variant}`}
      className={`relative w-full h-full overflow-hidden ${
        variant === 'header'
          ? 'bg-gradient-to-b from-background via-surface-container-low/85 to-surface-container/60'
          : 'bg-gradient-to-br from-surface-container-low via-surface-container to-surface-container-high'
      }`}
    >
      {/* Vertical Anodized Aluminum E-Tracks */}
      {trackPositions.map(posClass => (
        <div
          key={posClass}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 ${posClass} w-px bg-outline-variant/70 dark:bg-outline-variant/55`}
        />
      ))}

      {/* Single- or Two-Tier Vitsoe 606 Shelf Rails */}
      <div
        className={
          variant === 'lightbox'
            ? `relative z-10 w-full h-full px-4 sm:px-8 md:px-12 py-4 sm:py-6 flex flex-col ${
                isTwoTier ? 'justify-center gap-2.5 sm:gap-3.5' : 'justify-end'
              }`
            : variant === 'card'
              ? `absolute inset-x-3 top-2.5 bottom-2.5 flex flex-col ${
                  isTwoTier ? 'justify-center gap-1.5 sm:gap-2' : 'justify-end'
                }`
              : `relative z-10 w-full h-full px-2 sm:px-5 lg:px-8 pt-10 sm:pt-11 md:pt-12 pb-1 flex flex-col ${
                  isTwoTier ? 'justify-start gap-2 sm:gap-2.5' : 'justify-end'
                }`
        }
      >
        {rows.map((rowItems, rowIndex) => {
          const baseOffset = rowIndex === 0 ? 0 : splitAt;
          const showLedge =
            variant !== 'header' || (isTwoTier && rowIndex === 0);

          return (
            <div key={`vitsoe-tier-${rowIndex}`} className="w-full">
              <div
                className={
                  variant === 'lightbox'
                    ? 'relative z-10 flex items-end justify-center gap-1.5 sm:gap-2.5 md:gap-3 px-1'
                    : variant === 'card'
                      ? 'relative z-10 flex items-end justify-center gap-1.5 sm:gap-2 px-0.5'
                      : 'relative z-10 flex items-end justify-center gap-1.5 sm:gap-2.5 md:gap-3 lg:gap-3.5 px-1'
                }
              >
                {rowItems.map((item, localIdx) => {
                  const globalIdx = baseOffset + localIdx;
                  const tileClass = isTwoTier
                    ? variant === 'lightbox'
                      ? `relative aspect-[2/3] h-[82px] sm:h-[112px] md:h-[138px] rounded-[2.5px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0 ${
                          localIdx >= 8
                            ? 'hidden xl:block'
                            : localIdx >= 6
                              ? 'hidden md:block'
                              : localIdx >= 5
                                ? 'hidden sm:block'
                                : ''
                        }`
                      : variant === 'card'
                        ? `relative aspect-[2/3] h-[78px] sm:h-[90px] rounded-[2.5px] overflow-hidden border border-outline-variant/65 bg-surface shadow-elevation-1 shrink-0 ${
                            localIdx >= 5 ? 'hidden sm:block' : ''
                          }`
                        : `relative aspect-[2/3] h-[104px] sm:h-[134px] md:h-[160px] lg:h-[176px] rounded-[2.5px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0 ${
                            localIdx >= 9
                              ? 'hidden xl:block'
                              : localIdx >= 7
                                ? 'hidden lg:block'
                                : localIdx >= 5
                                  ? 'hidden sm:block'
                                  : ''
                          }`
                    : variant === 'lightbox'
                      ? 'relative aspect-[2/3] h-[116px] sm:h-[172px] md:h-[216px] rounded-[3px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0'
                      : variant === 'card'
                        ? 'relative aspect-[2/3] h-[134px] sm:h-[152px] rounded-[3px] overflow-hidden border border-outline-variant/65 bg-surface shadow-elevation-2 shrink-0'
                        : 'relative aspect-[2/3] h-[168px] sm:h-[224px] md:h-[268px] lg:h-[296px] rounded-[3px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0';

                  return (
                    <CoverTile
                      key={item.bookId}
                      item={item}
                      index={globalIdx}
                      variant={variant}
                      libraryId={libraryId}
                      collectionIndex={collectionIndex}
                      onCoverBroken={onCoverBroken}
                      onBookNavigate={onBookNavigate}
                      className={tileClass}
                    />
                  );
                })}
              </div>

              {showLedge && (
                <>
                  <div
                    aria-hidden="true"
                    className={`relative z-20 ${
                      variant === 'lightbox' ? 'h-1.5 sm:h-2' : 'h-1 sm:h-1.5'
                    } w-full rounded-[1px] bg-gradient-to-b from-surface-bright via-surface-container-highest to-outline-variant/80 border-t border-white/40 dark:border-white/15 shadow-xs`}
                  />
                  <div
                    aria-hidden="true"
                    className={`${
                      variant === 'lightbox' ? 'h-1.5 sm:h-2' : 'h-1'
                    } w-[98%] mx-auto bg-gradient-to-b from-black/14 dark:from-black/40 to-transparent`}
                  />
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 2. Studio Knolling 90° Flat-Lay (Two-row orthogonal overhead specimen grid on drafting paper)
 */
export function StudioKnollingStage({
  items,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
}: HeroStyleStageProps) {
  const maxItems = variant === 'card' ? 12 : variant === 'lightbox' ? 18 : 20;
  const shown = items.slice(0, maxItems);
  const isDenseGrid = shown.length >= 6;
  const gridCellPx = variant === 'lightbox' ? 26 : 22;

  return (
    <div
      data-testid={`hero-style-studio_knolling-${variant}`}
      className={`relative w-full h-full overflow-hidden ${
        variant === 'header' ? 'bg-background' : 'bg-surface-container-low'
      }`}
    >
      {/* Subtle Architectural Drafting Grid */}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 w-full h-full text-outline-variant/45 dark:text-outline-variant/35"
      >
        <defs>
          <pattern
            id={`knoll-grid-${variant}-${libraryId || 'default'}`}
            width={gridCellPx}
            height={gridCellPx}
            patternUnits="userSpaceOnUse"
          >
            <path
              d={`M ${gridCellPx} 0 L 0 0 0 ${gridCellPx}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="0.75"
            />
          </pattern>
        </defs>
        <rect
          width="100%"
          height="100%"
          fill={`url(#knoll-grid-${variant}-${libraryId || 'default'})`}
        />
      </svg>

      {isDenseGrid ? (
        <div
          className={
            variant === 'lightbox'
              ? 'relative z-10 w-full h-full px-4 sm:px-8 md:px-12 py-4 sm:py-6 flex items-center justify-center'
              : variant === 'card'
                ? 'relative z-10 w-full h-full px-3 py-2.5 flex items-center justify-center'
                : 'relative z-10 w-full h-full px-2.5 sm:px-6 lg:px-10 pt-10 sm:pt-11 pb-2 flex items-start justify-center'
          }
        >
          <div
            className={
              variant === 'lightbox'
                ? 'w-full grid grid-cols-6 sm:grid-cols-9 gap-x-2 sm:gap-x-3 gap-y-2.5 sm:gap-y-3 items-start justify-items-center'
                : variant === 'card'
                  ? 'w-full grid grid-cols-5 sm:grid-cols-6 gap-x-2 gap-y-1.5 items-start justify-items-center'
                  : 'w-full max-w-[1320px] grid grid-cols-5 sm:grid-cols-7 md:grid-cols-8 lg:grid-cols-10 gap-x-2 sm:gap-x-3 md:gap-x-3.5 gap-y-2.5 sm:gap-y-3 items-start justify-items-center'
            }
          >
            {shown.map((item, idx) => (
              <div
                key={item.bookId}
                className={`w-full flex flex-col items-start gap-0.5 sm:gap-1 ${
                  variant === 'card' && idx >= 10
                    ? 'hidden sm:flex'
                    : variant === 'lightbox' && idx >= 12
                      ? 'hidden sm:flex'
                      : ''
                }`}
              >
                <span className="font-mono tabular-nums text-[8px] sm:text-[9px] tracking-wider text-on-surface-variant/80 leading-none">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <CoverTile
                  item={item}
                  index={idx}
                  variant={variant}
                  libraryId={libraryId}
                  collectionIndex={collectionIndex}
                  onCoverBroken={onCoverBroken}
                  onBookNavigate={onBookNavigate}
                  className={
                    variant === 'card'
                      ? 'relative aspect-[2/3] w-full max-w-[54px] sm:max-w-[62px] rounded-[2px] overflow-hidden bg-surface border border-outline-variant/75 shadow-elevation-1'
                      : variant === 'lightbox'
                        ? 'relative aspect-[2/3] w-full max-w-[74px] sm:max-w-[82px] md:max-w-[92px] rounded-[2px] overflow-hidden bg-surface border border-outline-variant/80 shadow-elevation-1'
                        : 'relative aspect-[2/3] w-full max-w-[96px] sm:max-w-[108px] md:max-w-[116px] rounded-[2px] overflow-hidden bg-surface border border-outline-variant/80 shadow-elevation-1'
                  }
                />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div
          className={
            variant === 'lightbox'
              ? 'relative z-10 w-full h-full px-5 sm:px-10 py-6 flex items-center justify-center gap-3 sm:gap-5'
              : variant === 'card'
                ? 'relative z-10 w-full h-full px-3.5 py-3 flex items-center justify-center gap-2.5 sm:gap-3.5'
                : 'relative z-10 w-full h-full px-2 sm:px-6 lg:px-10 pt-10 sm:pt-11 md:pt-12 pb-1 flex items-end justify-center gap-2.5 sm:gap-4 md:gap-5'
          }
        >
          {shown.map((item, idx) => (
            <div
              key={item.bookId}
              className="flex flex-col items-start gap-1 shrink-0"
            >
              <span className="font-mono tabular-nums text-[9px] sm:text-[10px] tracking-wider text-on-surface-variant/80">
                {String(idx + 1).padStart(2, '0')}
              </span>
              <CoverTile
                item={item}
                index={idx}
                variant={variant}
                libraryId={libraryId}
                collectionIndex={collectionIndex}
                onCoverBroken={onCoverBroken}
                onBookNavigate={onBookNavigate}
                className={
                  variant === 'lightbox'
                    ? 'relative aspect-[2/3] h-[118px] sm:h-[168px] md:h-[208px] rounded-[2px] overflow-hidden bg-surface border border-outline-variant/80 shadow-elevation-1'
                    : variant === 'card'
                      ? 'relative aspect-[2/3] h-[126px] sm:h-[144px] rounded-[2px] overflow-hidden bg-surface border border-outline-variant/75 shadow-elevation-1'
                      : 'relative aspect-[2/3] h-[158px] sm:h-[212px] md:h-[254px] lg:h-[278px] rounded-[2px] overflow-hidden bg-surface border border-outline-variant/80 shadow-elevation-1'
                }
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 3. Ideal Bookshelf Spine & Cover Stacks (Twin cloth-bound horizontal spine stacks + upright editions)
 * Uses strictly Plus Jakarta Sans (`font-serif`) + JetBrains Mono (`font-mono`) — zero serif fonts.
 */
export function IdealStacksStage({
  items,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
}: HeroStyleStageProps) {
  const centerUprightMax = variant === 'card' ? 4 : 5;
  const spineStackMax = variant === 'card' ? 4 : 5;
  const centerUpright = items.slice(0, centerUprightMax);
  const leftSpines =
    items.length > centerUpright.length
      ? items.slice(centerUpright.length, centerUpright.length + spineStackMax)
      : items.slice(0, Math.min(variant === 'lightbox' ? 4 : 3, items.length));
  const rightStackStart =
    centerUpright.length +
    (items.length > centerUpright.length ? leftSpines.length : 0);
  const rightSpines =
    items.length > rightStackStart
      ? items.slice(rightStackStart, rightStackStart + spineStackMax)
      : [];
  const farRightUpright =
    variant === 'card'
      ? []
      : items.slice(
          rightStackStart + rightSpines.length,
          rightStackStart + rightSpines.length + 3,
        );

  const renderSpineStack = (
    stackItems: HeroShowcaseItem[],
    stackKey: string,
    visibilityClass: string,
    indexOffset: number,
  ) => (
    <div
      className={`${visibilityClass} flex-col justify-end gap-1 sm:gap-1.5 ${
        variant === 'lightbox'
          ? 'w-[126px] sm:w-[172px] md:w-[214px]'
          : variant === 'card'
            ? 'w-[106px] sm:w-[128px]'
            : 'w-[124px] sm:w-[180px] md:w-[224px] lg:w-[248px]'
      } shrink-0`}
    >
      {stackItems.map((spineItem, idx) => {
        const spineInner = (
          <>
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 w-full h-full"
              preserveAspectRatio="none"
            >
              <rect width="100%" height="100%" fill={spineItem.accentHex} />
              <rect
                width="100%"
                height="2"
                y="0"
                fill="#ffffff"
                fillOpacity="0.18"
              />
              <line
                x1="9"
                y1="0"
                x2="9"
                y2="100%"
                stroke="#ffffff"
                strokeOpacity="0.22"
                strokeWidth="1"
              />
            </svg>
            <span className="relative z-10 font-serif text-[9.5px] sm:text-[11px] font-semibold tracking-tight text-white truncate pl-1.5">
              {spineItem.title}
            </span>
            <span className="relative z-10 font-mono tabular-nums text-[8px] sm:text-[9.5px] text-white/85 shrink-0">
              {extractYearLabel(spineItem.publishedDate, indexOffset + idx)}
            </span>
          </>
        );

        const spineClasses = `relative ${
          variant === 'lightbox'
            ? 'h-5 sm:h-6 md:h-7 px-2 sm:px-2.5'
            : variant === 'header'
              ? 'h-5 sm:h-7 md:h-8 px-2 sm:px-3'
              : 'h-5 sm:h-6 px-2'
        } w-full rounded-[2px] overflow-hidden border border-black/20 dark:border-white/15 shadow-2xs flex items-center justify-between gap-1.5`;

        if (variant === 'lightbox' && libraryId) {
          return (
            <Link
              key={`${stackKey}-${spineItem.bookId}-${idx}`}
              to={`/library/${encodeURIComponent(libraryId)}/book/${encodeURIComponent(spineItem.bookId)}`}
              onClick={() => onBookNavigate?.(spineItem.bookId)}
              title={spineItem.title}
              aria-label={`Open ${spineItem.title}`}
              className={`${spineClasses} transition-transform duration-150 hover:-translate-x-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50`}
            >
              {spineInner}
            </Link>
          );
        }

        return (
          <div
            key={`${stackKey}-${spineItem.bookId}-${idx}`}
            className={spineClasses}
            title={spineItem.title}
          >
            {spineInner}
          </div>
        );
      })}
    </div>
  );

  return (
    <div
      data-testid={`hero-style-ideal_stacks-${variant}`}
      className={`relative w-full h-full overflow-hidden ${
        variant === 'header'
          ? 'bg-gradient-to-b from-background via-surface-container-low/85 to-surface-container/60'
          : 'bg-gradient-to-br from-surface-container-low via-surface-container to-surface-container-high'
      }`}
    >
      <div
        className={
          variant === 'lightbox'
            ? 'relative z-10 w-full h-full px-4 sm:px-8 md:px-10 pb-6 sm:pb-8 pt-8 sm:pt-12 flex items-end justify-center gap-2.5 sm:gap-4 md:gap-5'
            : variant === 'card'
              ? 'absolute inset-x-3 bottom-3 top-3 flex flex-col justify-end'
              : 'relative z-10 w-full h-full px-2 sm:px-5 lg:px-8 pt-11 sm:pt-12 md:pt-14 pb-1 flex items-end justify-center gap-2 sm:gap-4 md:gap-5'
        }
      >
        <div
          className={
            variant === 'card'
              ? 'relative z-10 flex items-end justify-center gap-2 sm:gap-3 w-full'
              : 'contents'
          }
        >
          {/* Left Horizontal Cloth-Bound Spine Stack */}
          {leftSpines.length > 0 &&
            renderSpineStack(leftSpines, 'spine-left', 'flex', 0)}

          {/* Center Upright Face-Out Editions */}
          <div className="flex items-end gap-1.5 sm:gap-2.5 md:gap-3 shrink-0">
            {centerUpright.map((item, idx) => (
              <CoverTile
                key={item.bookId}
                item={item}
                index={idx}
                variant={variant}
                libraryId={libraryId}
                collectionIndex={collectionIndex}
                onCoverBroken={onCoverBroken}
                onBookNavigate={onBookNavigate}
                className={
                  variant === 'lightbox'
                    ? `relative aspect-[2/3] h-[112px] sm:h-[156px] md:h-[196px] rounded-[3px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0 ${
                        idx >= 4
                          ? 'hidden xl:block'
                          : idx >= 3
                            ? 'hidden md:block'
                            : idx >= 2
                              ? 'hidden sm:block'
                              : ''
                      }`
                    : variant === 'card'
                      ? `relative aspect-[2/3] h-[126px] sm:h-[144px] rounded-[3px] overflow-hidden border border-outline-variant/65 bg-surface shadow-elevation-2 shrink-0 ${
                          idx >= 3
                            ? 'hidden xl:block'
                            : idx >= 2
                              ? 'hidden sm:block'
                              : ''
                        }`
                      : `relative aspect-[2/3] h-[160px] sm:h-[212px] md:h-[252px] lg:h-[278px] rounded-[3px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0 ${
                          idx >= 4
                            ? 'hidden xl:block'
                            : idx >= 3
                              ? 'hidden lg:block'
                              : idx >= 2
                                ? 'hidden sm:block'
                                : ''
                        }`
                }
              />
            ))}
          </div>

          {/* Right Companion Cloth-Bound Spine Stack */}
          {rightSpines.length > 0 &&
            renderSpineStack(
              rightSpines,
              'spine-right',
              variant === 'card' ? 'hidden sm:flex' : 'hidden md:flex',
              leftSpines.length,
            )}

          {/* Far-Right Companion Upright Editions (Header & Lightbox wide screens) */}
          {farRightUpright.length > 0 && (
            <div className="hidden lg:flex items-end gap-2 md:gap-3 shrink-0">
              {farRightUpright.map((item, idx) => (
                <CoverTile
                  key={item.bookId}
                  item={item}
                  index={rightStackStart + rightSpines.length + idx}
                  variant={variant}
                  libraryId={libraryId}
                  collectionIndex={collectionIndex}
                  onCoverBroken={onCoverBroken}
                  onBookNavigate={onBookNavigate}
                  className={
                    variant === 'lightbox'
                      ? `relative aspect-[2/3] h-[108px] sm:h-[150px] md:h-[188px] rounded-[3px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0 ${
                          idx >= 2 ? 'hidden xl:block' : ''
                        }`
                      : `relative aspect-[2/3] h-[156px] sm:h-[206px] md:h-[244px] lg:h-[268px] rounded-[3px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0 ${
                          idx >= 2 ? 'hidden xl:block' : ''
                        }`
                  }
                />
              ))}
            </div>
          )}
        </div>

        {/* Extruded Shelf Ledge on Card */}
        {variant === 'card' && (
          <>
            <div
              aria-hidden="true"
              className="relative z-20 h-1.5 sm:h-2 w-full rounded-[1px] bg-gradient-to-b from-surface-bright via-surface-container-highest to-outline-variant/80 border-t border-white/40 dark:border-white/15 shadow-xs"
            />
            <div
              aria-hidden="true"
              className="h-1.5 w-[98%] mx-auto bg-gradient-to-b from-black/14 dark:from-black/45 to-transparent"
            />
          </>
        )}
      </div>

      {/* Warm Timber / Limestone Base Line in Lightbox */}
      {variant === 'lightbox' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-3 bg-surface-container-highest/90 border-t border-outline-variant/65"
        />
      )}
    </div>
  );
}

/**
 * 4. Exhibition Reading Table Plinth (Staggered two-row gallery table editions with cream paper-edge depth)
 */
export function ExhibitionPlinthStage({
  items,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
}: HeroStyleStageProps) {
  const maxItems = variant === 'card' ? 12 : variant === 'lightbox' ? 16 : 18;
  const shown = items.slice(0, maxItems);
  const isTwoRow = shown.length >= 6;
  const splitAt = isTwoRow ? Math.ceil(shown.length / 2) : shown.length;
  const rows = isTwoRow
    ? [shown.slice(0, splitAt), shown.slice(splitAt)]
    : [shown];

  return (
    <div
      data-testid={`hero-style-exhibition_plinth-${variant}`}
      className={`relative w-full h-full overflow-hidden ${
        variant === 'header'
          ? 'bg-gradient-to-b from-background via-surface-container-low/85 to-surface-container/60'
          : 'bg-gradient-to-tr from-surface-container via-surface-container-low to-surface-bright'
      }`}
    >
      {/* Plinth Mat Frame (card & lightbox; omitted on full-bleed header for borderless dissolve) */}
      {variant !== 'header' && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute ${
            variant === 'lightbox'
              ? 'inset-3 sm:inset-5 rounded-xl border border-outline-variant/55'
              : 'inset-2 sm:inset-3 rounded-lg border border-outline-variant/45'
          }`}
        />
      )}

      <div
        className={
          variant === 'lightbox'
            ? `relative z-10 w-full h-full px-5 sm:px-10 py-5 sm:py-7 flex flex-col items-center ${
                isTwoRow
                  ? 'justify-center gap-2.5 sm:gap-3.5'
                  : 'justify-center'
              }`
            : variant === 'card'
              ? `relative z-10 w-full h-full px-3 py-2.5 flex flex-col items-center ${
                  isTwoRow
                    ? 'justify-center gap-1.5 sm:gap-2'
                    : 'justify-center'
                }`
              : `relative z-10 w-full h-full px-2 sm:px-6 pt-10 sm:pt-11 md:pt-12 pb-2 flex flex-col items-center ${
                  isTwoRow ? 'justify-start gap-2 sm:gap-3' : 'justify-end'
                }`
        }
      >
        {rows.map((rowItems, rowIndex) => {
          const baseOffset = rowIndex === 0 ? 0 : splitAt;
          return (
            <div
              key={`plinth-row-${rowIndex}`}
              className={`flex items-center justify-center ${
                variant === 'lightbox'
                  ? '-space-x-1.5 sm:-space-x-2 md:-space-x-1.5'
                  : '-space-x-1.5 sm:-space-x-2'
              } ${isTwoRow && rowIndex === 1 ? 'translate-x-2 sm:translate-x-3' : ''}`}
            >
              {rowItems.map((item, localIdx) => {
                const globalIdx = baseOffset + localIdx;
                const rotClass =
                  PLINTH_ROTATION_CLASSES[
                    (globalIdx + rowIndex * 2) % PLINTH_ROTATION_CLASSES.length
                  ];
                const visibilityClass = isTwoRow
                  ? variant === 'lightbox'
                    ? localIdx >= 7
                      ? 'hidden lg:block'
                      : localIdx >= 5
                        ? 'hidden sm:block'
                        : ''
                    : variant === 'header'
                      ? localIdx >= 8
                        ? 'hidden xl:block'
                        : localIdx >= 7
                          ? 'hidden lg:block'
                          : localIdx >= 5
                            ? 'hidden sm:block'
                            : ''
                      : localIdx >= 5
                        ? 'hidden sm:block'
                        : ''
                  : '';

                return (
                  <div
                    key={item.bookId}
                    className={`relative hover:z-30 transition-transform duration-150 ${rotClass} ${visibilityClass}`}
                  >
                    {/* Cream Paper-Block Thickness Edge */}
                    <div
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-0 ${
                        isTwoRow
                          ? 'translate-x-1 translate-y-1'
                          : variant === 'lightbox' || variant === 'header'
                            ? 'translate-x-1.5 translate-y-1.5'
                            : 'translate-x-1 translate-y-1'
                      } rounded-[3px] bg-surface-bright border border-outline-variant/80 shadow-xs`}
                    />
                    <CoverTile
                      item={item}
                      index={globalIdx}
                      variant={variant}
                      libraryId={libraryId}
                      collectionIndex={collectionIndex}
                      onCoverBroken={onCoverBroken}
                      onBookNavigate={onBookNavigate}
                      className={
                        isTwoRow
                          ? variant === 'lightbox'
                            ? 'relative aspect-[2/3] h-[84px] sm:h-[118px] md:h-[144px] rounded-[3px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-2'
                            : variant === 'card'
                              ? 'relative aspect-[2/3] h-[80px] sm:h-[92px] rounded-[3px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-1'
                              : 'relative aspect-[2/3] h-[106px] sm:h-[138px] md:h-[162px] lg:h-[178px] rounded-[3px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-2'
                          : variant === 'lightbox'
                            ? 'relative aspect-[2/3] h-[118px] sm:h-[170px] md:h-[214px] rounded-[3px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-2'
                            : variant === 'card'
                              ? 'relative aspect-[2/3] h-[130px] sm:h-[148px] rounded-[3px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-2'
                              : 'relative aspect-[2/3] h-[164px] sm:h-[220px] md:h-[264px] lg:h-[290px] rounded-[3px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-2'
                      }
                    />
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 5. Swiss Modernist Color-Block Grid (Two-row Josef Müller-Brockmann rectilinear hairline matrix)
 */
export function SwissGridStage({
  items,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
}: HeroStyleStageProps) {
  const maxCoverItems =
    variant === 'card' ? 10 : variant === 'lightbox' ? 12 : 16;
  const shown = items.slice(0, maxCoverItems);
  const isTwoRow = shown.length >= 6;

  // Interleave crisp Swiss color-block callout tiles at architectural intervals
  interface SwissGridCell {
    kind: 'cover' | 'accent';
    item: HeroShowcaseItem;
    coverIndex: number;
    solidAccent: boolean;
    key: string;
  }

  const cells: SwissGridCell[] = [];
  const accentAfterIndices =
    variant === 'card'
      ? new Set([1, 6])
      : variant === 'lightbox'
        ? new Set([0, 4, 7, 10])
        : new Set([1, 5, 9, 13]);

  shown.forEach((item, idx) => {
    cells.push({
      kind: 'cover',
      item,
      coverIndex: idx,
      solidAccent: false,
      key: `swiss-cover-${item.bookId}-${idx}`,
    });
    if (accentAfterIndices.has(idx)) {
      cells.push({
        kind: 'accent',
        item,
        coverIndex: idx,
        solidAccent: idx <= 1 || idx === 9,
        key: `swiss-accent-${item.bookId}-${idx}`,
      });
    }
  });

  const gridClass = isTwoRow
    ? variant === 'lightbox'
      ? 'w-full h-full grid grid-cols-4 sm:grid-cols-8 grid-rows-2 gap-px bg-outline-variant/65'
      : variant === 'card'
        ? 'w-full h-full grid grid-cols-5 sm:grid-cols-6 grid-rows-2 gap-px bg-outline-variant/65'
        : 'w-full h-full grid grid-cols-5 sm:grid-cols-8 lg:grid-cols-10 grid-rows-2 gap-px bg-outline-variant/50'
    : variant === 'lightbox'
      ? 'w-full h-full grid grid-cols-4 sm:grid-cols-6 gap-px bg-outline-variant/65'
      : variant === 'card'
        ? 'w-full h-full grid grid-cols-4 sm:grid-cols-6 gap-px bg-outline-variant/65'
        : 'w-full h-full grid grid-cols-4 sm:grid-cols-6 gap-px bg-outline-variant/50';

  return (
    <div
      data-testid={`hero-style-swiss_grid-${variant}`}
      className="relative w-full h-full overflow-hidden bg-surface-container"
    >
      <div className={gridClass}>
        {cells.map((cell, cellIdx) => {
          const responsiveCellClass = isTwoRow
            ? variant === 'card'
              ? cellIdx >= 10
                ? 'hidden sm:flex'
                : 'flex'
              : variant === 'header'
                ? cellIdx >= 16
                  ? 'hidden lg:flex'
                  : cellIdx >= 10
                    ? 'hidden sm:flex'
                    : 'flex'
                : cellIdx >= 8
                  ? 'hidden sm:flex'
                  : 'flex'
            : 'flex';

          if (cell.kind === 'accent') {
            return (
              <div
                key={cell.key}
                className={`${responsiveCellClass} relative ${
                  variant === 'card'
                    ? 'p-2'
                    : variant === 'lightbox'
                      ? 'p-2.5 sm:p-3'
                      : 'px-2.5 sm:px-3 pt-4 sm:pt-5 pb-3'
                } flex-col justify-between overflow-hidden bg-surface-container-low`}
              >
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 w-full h-full"
                >
                  <rect
                    width="100%"
                    height="100%"
                    fill={cell.item.accentHex}
                    fillOpacity={cell.solidAccent ? '0.88' : '0.2'}
                  />
                </svg>
                <span
                  className={`relative z-10 font-mono tabular-nums text-[8px] sm:text-[9.5px] uppercase tracking-wider ${
                    cell.solidAccent
                      ? 'text-white/90'
                      : 'text-on-surface-variant'
                  }`}
                >
                  {cell.item.clusterId !== undefined
                    ? `CL.${String(cell.item.clusterId + 1).padStart(2, '0')}`
                    : `ED.${String(cell.coverIndex + 1).padStart(2, '0')}`}
                </span>
                <div className="relative z-10 space-y-0.5 min-w-0">
                  <span
                    className={`block font-serif ${
                      variant === 'card'
                        ? 'text-[10px] leading-tight line-clamp-2'
                        : 'text-[11px] sm:text-xs leading-snug line-clamp-3'
                    } font-semibold ${
                      cell.solidAccent ? 'text-white' : 'text-on-surface'
                    }`}
                  >
                    {cell.item.title}
                  </span>
                  {variant !== 'card' && cell.item.author && (
                    <span
                      className={`block font-sans text-[10px] truncate ${
                        cell.solidAccent
                          ? 'text-white/80'
                          : 'text-on-surface-variant'
                      }`}
                    >
                      {cell.item.author}
                    </span>
                  )}
                </div>
              </div>
            );
          }

          return (
            <div
              key={cell.key}
              className={`${responsiveCellClass} bg-surface-container-low ${
                variant === 'card'
                  ? 'p-1.5 flex-col items-center justify-center'
                  : variant === 'lightbox'
                    ? 'p-2 sm:p-2.5 flex-col justify-between items-center'
                    : 'px-2 sm:px-2.5 py-2 sm:py-2.5 flex-col justify-between items-center'
              } overflow-hidden`}
            >
              {variant !== 'card' && (
                <div className="w-full flex items-center justify-between font-mono tabular-nums text-[8.5px] sm:text-[9.5px] text-on-surface-variant/80 leading-none mb-1">
                  <span>{String(cell.coverIndex + 1).padStart(2, '0')}</span>
                  <span>
                    {extractYearLabel(cell.item.publishedDate, cell.coverIndex)}
                  </span>
                </div>
              )}
              <CoverTile
                item={cell.item}
                index={cell.coverIndex}
                variant={variant}
                libraryId={libraryId}
                collectionIndex={collectionIndex}
                onCoverBroken={onCoverBroken}
                onBookNavigate={onBookNavigate}
                className={
                  isTwoRow
                    ? variant === 'card'
                      ? 'relative aspect-[2/3] h-[78px] sm:h-[90px] rounded-[2px] overflow-hidden border border-outline-variant/65 bg-surface shadow-elevation-1'
                      : variant === 'lightbox'
                        ? 'relative aspect-[2/3] h-[82px] sm:h-[112px] md:h-[136px] rounded-[2px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-1 my-auto'
                        : 'relative aspect-[2/3] h-[106px] sm:h-[136px] md:h-[158px] lg:h-[172px] rounded-[2px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-1 my-auto'
                    : variant === 'card'
                      ? 'relative aspect-[2/3] h-[128px] sm:h-[146px] rounded-[2px] overflow-hidden border border-outline-variant/65 bg-surface shadow-elevation-1'
                      : variant === 'lightbox'
                        ? 'relative aspect-[2/3] h-[108px] sm:h-[152px] md:h-[186px] rounded-[2px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-1 my-auto'
                        : 'relative aspect-[2/3] h-[148px] sm:h-[204px] md:h-[244px] lg:h-[268px] rounded-[2px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-1 my-auto'
                }
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
