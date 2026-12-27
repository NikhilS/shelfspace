import {Check} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import type {LibraryHeroStyle} from '../../types';
import {LIBRARY_HERO_STYLE_OPTIONS} from '../../components/book/hero-styles';

export interface HeroStylePickerDialogProps {
  isOpen: boolean;
  onClose: () => void;
  selectedStyle: LibraryHeroStyle;
  hasAiPlan: boolean;
  onSelectStyle: (style: LibraryHeroStyle) => void;
}

function HeroStyleSchematicIcon({styleId}: {styleId: LibraryHeroStyle}) {
  switch (styleId) {
    case 'vitsoe_rail':
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 48 36"
          className="w-12 h-9 rounded-md border border-outline-variant/65 bg-surface-container-low text-on-surface shrink-0"
        >
          <line
            x1="10"
            y1="3"
            x2="10"
            y2="33"
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="1"
          />
          <line
            x1="24"
            y1="3"
            x2="24"
            y2="33"
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="1"
          />
          <line
            x1="38"
            y1="3"
            x2="38"
            y2="33"
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="1"
          />
          <rect
            x="8"
            y="10"
            width="9"
            height="14"
            rx="1"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="1"
          />
          <rect
            x="19.5"
            y="8"
            width="9"
            height="16"
            rx="1"
            fill="var(--color-tertiary)"
            fillOpacity="0.2"
            stroke="var(--color-tertiary)"
            strokeWidth="1"
          />
          <rect
            x="31"
            y="11"
            width="9"
            height="13"
            rx="1"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="1"
          />
          <line
            x1="5"
            y1="25"
            x2="43"
            y2="25"
            stroke="currentColor"
            strokeOpacity="0.65"
            strokeWidth="1.5"
          />
        </svg>
      );

    case 'collector_spines':
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 48 36"
          className="w-12 h-9 rounded-md border border-outline-variant/65 bg-surface-container-low text-on-surface shrink-0"
        >
          <rect
            x="5"
            y="10"
            width="3.5"
            height="17"
            rx="0.5"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="0.9"
          />
          <rect
            x="9.5"
            y="8"
            width="4.5"
            height="19"
            rx="0.5"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.6"
            strokeWidth="0.9"
          />
          <rect
            x="15"
            y="11"
            width="3.5"
            height="16"
            rx="0.5"
            fill="var(--color-tertiary)"
            fillOpacity="0.28"
            stroke="var(--color-tertiary)"
            strokeWidth="0.9"
          />
          <rect
            x="19.5"
            y="7"
            width="5"
            height="20"
            rx="0.5"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.6"
            strokeWidth="0.9"
          />
          <rect
            x="25.5"
            y="9.5"
            width="3.5"
            height="17.5"
            rx="0.5"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.5"
            strokeWidth="0.9"
          />
          <rect
            x="30"
            y="8.5"
            width="4.5"
            height="18.5"
            rx="0.5"
            fill="var(--color-tertiary)"
            fillOpacity="0.18"
            stroke="var(--color-tertiary)"
            strokeWidth="0.9"
          />
          <rect
            x="35.5"
            y="11"
            width="3.5"
            height="16"
            rx="0.5"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="0.9"
          />
          <rect
            x="40"
            y="9"
            width="3.5"
            height="18"
            rx="0.5"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.5"
            strokeWidth="0.9"
          />
          <line
            x1="3.5"
            y1="27.5"
            x2="44.5"
            y2="27.5"
            stroke="currentColor"
            strokeOpacity="0.65"
            strokeWidth="1.4"
          />
        </svg>
      );

    case 'cover_mosaic':
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 48 36"
          className="w-12 h-9 rounded-md border border-outline-variant/65 bg-surface-container-low text-on-surface shrink-0"
        >
          {/* Dense quilted cover mosaic with 2×2 terracotta focal tile */}
          <rect
            x="4"
            y="4"
            width="6"
            height="9"
            rx="0.75"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="0.9"
          />
          <rect
            x="11.5"
            y="4"
            width="13.5"
            height="19.5"
            rx="1"
            fill="var(--color-tertiary)"
            fillOpacity="0.22"
            stroke="var(--color-tertiary)"
            strokeWidth="1"
          />
          <rect
            x="26.5"
            y="4"
            width="6"
            height="9"
            rx="0.75"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="0.9"
          />
          <rect
            x="34"
            y="4"
            width="10"
            height="9"
            rx="0.75"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.45"
            strokeWidth="0.9"
          />
          <rect
            x="4"
            y="14.5"
            width="6"
            height="9"
            rx="0.75"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.45"
            strokeWidth="0.9"
          />
          <rect
            x="26.5"
            y="14.5"
            width="6"
            height="9"
            rx="0.75"
            fill="var(--color-tertiary)"
            fillOpacity="0.16"
            stroke="var(--color-tertiary)"
            strokeWidth="0.9"
          />
          <rect
            x="34"
            y="14.5"
            width="10"
            height="9"
            rx="0.75"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="0.9"
          />
          <rect
            x="4"
            y="25"
            width="10"
            height="7"
            rx="0.75"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.4"
            strokeWidth="0.9"
          />
          <rect
            x="15.5"
            y="25"
            width="9.5"
            height="7"
            rx="0.75"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.5"
            strokeWidth="0.9"
          />
          <rect
            x="26.5"
            y="25"
            width="17.5"
            height="7"
            rx="0.75"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.4"
            strokeWidth="0.9"
          />
        </svg>
      );

    case 'archival_illustration':
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 48 36"
          className="w-12 h-9 rounded-md border border-outline-variant/65 bg-surface-container-low text-on-surface shrink-0"
        >
          {/* Dual-tone monoline ink arch + open book & terracotta ribbon */}
          <path
            d="M15 28V15C15 10.03 19.03 6 24 6C28.97 6 33 10.03 33 15V28"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.65"
            strokeWidth="1.2"
          />
          <circle
            cx="24"
            cy="13"
            r="3"
            fill="var(--color-tertiary)"
            fillOpacity="0.22"
            stroke="var(--color-tertiary)"
            strokeWidth="1"
          />
          <path
            d="M24 22C21 20.8 16 20.8 13 22V28C16 26.8 21 26.8 24 28C27 26.8 32 26.8 35 28V22C32 20.8 27 20.8 24 22Z"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.75"
            strokeWidth="1.15"
            strokeLinejoin="round"
          />
          <path
            d="M24 22V31.5L26 29.8L28 31.5V26.5"
            fill="var(--color-tertiary)"
            fillOpacity="0.24"
            stroke="var(--color-tertiary)"
            strokeWidth="1.1"
            strokeLinejoin="round"
          />
          <line
            x1="5"
            y1="28"
            x2="11"
            y2="28"
            stroke="currentColor"
            strokeOpacity="0.45"
            strokeWidth="1.1"
          />
          <line
            x1="37"
            y1="28"
            x2="43"
            y2="28"
            stroke="currentColor"
            strokeOpacity="0.45"
            strokeWidth="1.1"
          />
        </svg>
      );

    case 'studio_knolling':
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 48 36"
          className="w-12 h-9 rounded-md border border-outline-variant/65 bg-surface-container-low text-on-surface shrink-0"
        >
          <path
            d="M0 12H48M0 24H48M12 0V36M24 0V36M36 0V36"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="0.75"
          />
          <rect
            x="6"
            y="7"
            width="8"
            height="12"
            rx="1"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="1"
          />
          <rect
            x="16.5"
            y="7"
            width="8"
            height="12"
            rx="1"
            fill="var(--color-tertiary)"
            fillOpacity="0.2"
            stroke="var(--color-tertiary)"
            strokeWidth="1"
          />
          <rect
            x="27"
            y="7"
            width="8"
            height="12"
            rx="1"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="1"
          />
          <rect
            x="37"
            y="14"
            width="6"
            height="15"
            rx="1"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.45"
            strokeWidth="1"
          />
          <line
            x1="6"
            y1="24"
            x2="33"
            y2="24"
            stroke="currentColor"
            strokeOpacity="0.35"
            strokeWidth="1"
          />
        </svg>
      );

    case 'ideal_stacks':
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 48 36"
          className="w-12 h-9 rounded-md border border-outline-variant/65 bg-surface-container-low text-on-surface shrink-0"
        >
          <rect
            x="6"
            y="14"
            width="19"
            height="4"
            rx="1"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="1"
          />
          <rect
            x="5"
            y="19.5"
            width="20"
            height="4"
            rx="1"
            fill="var(--color-tertiary)"
            fillOpacity="0.25"
            stroke="var(--color-tertiary)"
            strokeWidth="1"
          />
          <rect
            x="6"
            y="25"
            width="19"
            height="4"
            rx="1"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="1"
          />
          <rect
            x="29"
            y="9"
            width="12"
            height="20"
            rx="1"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.65"
            strokeWidth="1"
          />
        </svg>
      );

    case 'exhibition_plinth':
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 48 36"
          className="w-12 h-9 rounded-md border border-outline-variant/65 bg-surface-container-low text-on-surface shrink-0"
        >
          <rect
            x="4"
            y="4"
            width="40"
            height="28"
            rx="2"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.2"
            strokeWidth="0.75"
          />
          <g transform="rotate(-6 16 18)">
            <rect
              x="10"
              y="9"
              width="11"
              height="17"
              rx="1"
              fill="var(--color-surface)"
              stroke="currentColor"
              strokeOpacity="0.55"
              strokeWidth="1"
            />
          </g>
          <g transform="rotate(5 29 18)">
            <rect
              x="23"
              y="9"
              width="11"
              height="17"
              rx="1"
              fill="var(--color-tertiary)"
              fillOpacity="0.2"
              stroke="var(--color-tertiary)"
              strokeWidth="1"
            />
          </g>
        </svg>
      );

    case 'swiss_grid':
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 48 36"
          className="w-12 h-9 rounded-md border border-outline-variant/65 bg-surface-container-low text-on-surface shrink-0"
        >
          <line
            x1="16"
            y1="0"
            x2="16"
            y2="36"
            stroke="currentColor"
            strokeOpacity="0.3"
            strokeWidth="1"
          />
          <line
            x1="32"
            y1="0"
            x2="32"
            y2="36"
            stroke="currentColor"
            strokeOpacity="0.3"
            strokeWidth="1"
          />
          <line
            x1="0"
            y1="18"
            x2="48"
            y2="18"
            stroke="currentColor"
            strokeOpacity="0.3"
            strokeWidth="1"
          />
          <rect
            x="1"
            y="1"
            width="14"
            height="16"
            fill="var(--color-tertiary)"
            fillOpacity="0.28"
          />
          <rect
            x="19"
            y="4"
            width="10"
            height="12"
            rx="0.5"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="1"
          />
          <rect
            x="35"
            y="20"
            width="10"
            height="12"
            rx="0.5"
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="1"
          />
        </svg>
      );

    case 'ai_illustration':
    default:
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 48 36"
          className="w-12 h-9 rounded-md border border-outline-variant/65 bg-surface-container-low text-on-surface shrink-0"
        >
          <path
            d="M17 29V15C17 11.134 20.134 8 24 8C27.866 8 31 11.134 31 15V29"
            fill="var(--color-tertiary)"
            fillOpacity="0.18"
            stroke="var(--color-tertiary)"
            strokeWidth="1"
          />
          <line
            x1="24"
            y1="8"
            x2="24"
            y2="29"
            stroke="var(--color-tertiary)"
            strokeOpacity="0.55"
            strokeWidth="0.85"
          />
          <line
            x1="6"
            y1="13"
            x2="14"
            y2="13"
            stroke="currentColor"
            strokeOpacity="0.45"
            strokeWidth="1"
          />
          <line
            x1="6"
            y1="21"
            x2="14"
            y2="21"
            stroke="currentColor"
            strokeOpacity="0.45"
            strokeWidth="1"
          />
          <line
            x1="34"
            y1="13"
            x2="42"
            y2="13"
            stroke="currentColor"
            strokeOpacity="0.45"
            strokeWidth="1"
          />
          <line
            x1="34"
            y1="21"
            x2="42"
            y2="21"
            stroke="currentColor"
            strokeOpacity="0.45"
            strokeWidth="1"
          />
          <line
            x1="4"
            y1="29"
            x2="44"
            y2="29"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="1"
          />
        </svg>
      );
  }
}

const HERO_STYLE_CATEGORIES: ReadonlyArray<{
  id: string;
  label: string;
  description: string;
  styles: readonly LibraryHeroStyle[];
}> = [
  {
    id: 'architectural',
    label: 'Architectural Shelves',
    description: 'Tactile rails, spine rows, and stacked editions',
    styles: ['vitsoe_rail', 'collector_spines', 'ideal_stacks'],
  },
  {
    id: 'editorial',
    label: 'Editorial Grids',
    description: 'Curated cover mosaics, plinths, and typographic grids',
    styles: [
      'cover_mosaic',
      'studio_knolling',
      'exhibition_plinth',
      'swiss_grid',
    ],
  },
  {
    id: 'illustrated',
    label: 'Illustrated',
    description: 'Archival line art and painted reading rooms',
    styles: ['archival_illustration', 'ai_illustration'],
  },
];

/**
 * Responsive Portal-Backed Hero Art Style Picker.
 * Renders as a thumb-friendly bottom sheet on mobile (`max-sm`) and a centered
 * curatorial studio dialog on desktop (`sm+`), eliminating viewport clipping
 * inside compact library headers.
 */
export function HeroStylePickerDialog({
  isOpen,
  onClose,
  selectedStyle,
  hasAiPlan,
  onSelectStyle,
}: HeroStylePickerDialogProps) {
  const optionsById = new Map(
    LIBRARY_HERO_STYLE_OPTIONS.map(option => [option.id, option]),
  );

  return (
    <Dialog
      open={isOpen}
      onOpenChange={open => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md gap-3.5 max-sm:gap-3">
        <DialogHeader className="pr-8">
          <span className="metadata-eyebrow">Header Showcase</span>
          <DialogTitle className="text-lg sm:text-xl">
            Library Hero Art Style
          </DialogTitle>
          <DialogDescription className="text-xs sm:text-sm">
            Arrange covers or spines sampled across your shelf&apos;s themes,
            choose a studio line illustration, or paint an illustrated reading
            room.
          </DialogDescription>
        </DialogHeader>

        <div
          role="radiogroup"
          aria-label="Choose library hero art style"
          className="space-y-4 max-h-[64dvh] sm:max-h-[60vh] overflow-y-auto pr-0.5 -mx-0.5 px-0.5"
        >
          {HERO_STYLE_CATEGORIES.map(category => {
            const categoryOptions = category.styles
              .map(styleId => optionsById.get(styleId))
              .filter(
                (opt): opt is (typeof LIBRARY_HERO_STYLE_OPTIONS)[number] =>
                  Boolean(opt),
              );

            if (categoryOptions.length === 0) {
              return null;
            }

            return (
              <div key={category.id} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2 px-0.5">
                  <h3 className="text-[11px] font-sans font-semibold uppercase tracking-wider text-on-surface-variant">
                    {category.label}
                  </h3>
                  <span className="text-[10px] font-sans text-on-surface-variant/75 truncate">
                    {category.description}
                  </span>
                </div>

                <div className="space-y-1.5">
                  {categoryOptions.map(option => {
                    const isSelected = option.id === selectedStyle;
                    const isOptionDisabled = Boolean(
                      option.requiresAiPlan && !hasAiPlan,
                    );

                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        disabled={isOptionDisabled}
                        onClick={() => {
                          if (isOptionDisabled) {
                            return;
                          }
                          onClose();
                          if (option.id !== selectedStyle) {
                            onSelectStyle(option.id);
                          }
                        }}
                        className={`w-full text-left p-2.5 sm:p-3 rounded-xl border transition-all flex items-center gap-3 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-45 disabled:cursor-not-allowed ${
                          isSelected
                            ? 'bg-surface-container-high/90 border-primary/45 shadow-2xs'
                            : 'bg-surface-container-low/60 hover:bg-surface-container border-outline-variant/55'
                        }`}
                      >
                        <HeroStyleSchematicIcon styleId={option.id} />

                        <div className="min-w-0 flex-1">
                          <div className="font-display text-xs sm:text-sm font-semibold text-on-surface leading-snug">
                            {option.label}
                          </div>
                          <div className="font-sans text-[11px] sm:text-xs text-on-surface-variant leading-snug mt-0.5">
                            {isOptionDisabled
                              ? 'Requires AI Plan'
                              : option.inspiration}
                          </div>
                        </div>

                        <div className="w-5 h-5 flex items-center justify-center shrink-0">
                          {isSelected && (
                            <Check className="w-4 h-4 text-tertiary stroke-[2.25]" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
