import {Check} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import {
  getHeroStylePreviewUrl,
  HERO_STYLE_CATALOG,
} from '../../constants/heroStyles';
import type {LibraryHeroStyle} from '../../types';

export interface HeroStylePickerDialogProps {
  isOpen: boolean;
  onClose: () => void;
  selectedStyle: LibraryHeroStyle;
  hasAiPlan: boolean;
  availableCoverCount?: number;
  onSelectStyle: (style: LibraryHeroStyle) => void;
}

/**
 * Visual gallery picker for the 7 pre-rendered full-bleed library hero styles.
 * Shows real 16:9 artwork previews and clear availability requirements.
 */
export function HeroStylePickerDialog({
  isOpen,
  onClose,
  selectedStyle,
  hasAiPlan,
  availableCoverCount,
  onSelectStyle,
}: HeroStylePickerDialogProps) {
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
        overlayClassName="z-[60]"
        className="z-[60] sm:max-w-2xl flex flex-col max-h-[88dvh] sm:max-h-[90vh] overflow-hidden gap-3 sm:gap-3.5"
      >
        <DialogHeader className="pr-8 shrink-0">
          <span className="metadata-eyebrow">Library Artwork</span>
          <DialogTitle className="text-lg sm:text-xl">Cover Style</DialogTitle>
          <DialogDescription className="text-xs sm:text-sm">
            Pick a collage from your shelves, a bold Studio Poster, or a painted
            reading sanctuary.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain -mx-1.5 px-1.5 py-1">
          <div
            role="radiogroup"
            aria-label="Choose cover style"
            className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3"
          >
            {HERO_STYLE_CATALOG.map(option => {
              const isSelected = option.id === selectedStyle;
              const missingAi = option.requiresAiPlan && !hasAiPlan;
              const missingCovers =
                option.minCovers > 0 &&
                typeof availableCoverCount === 'number' &&
                availableCoverCount < option.minCovers;
              const isDisabled = missingAi || missingCovers;
              const isPanoramicFeature = option.id === 'ai_illustration';

              const statusNote = missingAi
                ? 'Requires AI Plan'
                : missingCovers
                  ? `Needs ${option.minCovers} books with covers`
                  : option.description;

              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={isDisabled}
                  onClick={() => {
                    if (isDisabled) {
                      return;
                    }
                    onClose();
                    if (option.id !== selectedStyle) {
                      onSelectStyle(option.id);
                    }
                  }}
                  className={`group relative isolate text-left rounded-xl border overflow-hidden transition-all flex flex-col justify-center sm:justify-end min-h-[84px] sm:min-h-[118px] bg-surface-container-low cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-55 disabled:cursor-not-allowed ${
                    isPanoramicFeature
                      ? 'sm:col-span-2 sm:min-h-[108px] sm:justify-center'
                      : ''
                  } ${
                    isSelected
                      ? 'border-tertiary ring-2 ring-tertiary/35 shadow-elevation-1'
                      : 'border-outline-variant/75 hover:border-primary/50 hover:shadow-xs'
                  }`}
                >
                  {/* Full-bleed translucent artwork preview behind the label */}
                  <img
                    src={getHeroStylePreviewUrl(option.id)}
                    alt=""
                    aria-hidden="true"
                    width={480}
                    height={270}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className="pointer-events-none absolute inset-0 w-full h-full object-cover object-center transition-transform duration-300 ease-out group-hover:scale-[1.04] group-disabled:group-hover:scale-100 group-disabled:grayscale-[40%] select-none"
                  />

                  {/* Adaptive translucent surface veil: reveals artwork cleanly while preserving crisp ink contrast */}
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-0 bg-gradient-to-r from-surface/97 via-surface/90 via-60% to-surface/22 ${
                      isPanoramicFeature
                        ? 'sm:bg-gradient-to-r sm:from-surface/98 sm:via-surface/88 sm:via-48% sm:to-surface/10'
                        : 'sm:bg-gradient-to-t sm:from-surface/98 sm:via-surface/88 sm:via-54% sm:to-surface/12'
                    }`}
                  />

                  {isSelected && (
                    <span className="pointer-events-none absolute top-2.5 right-2.5 z-10 w-6 h-6 rounded-full bg-tertiary text-on-tertiary shadow-xs ring-2 ring-surface/90 flex items-center justify-center">
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    </span>
                  )}

                  <div
                    className={`relative z-10 px-3.5 py-2.5 sm:px-3.5 sm:py-3 max-w-[76%] ${
                      isPanoramicFeature
                        ? 'sm:max-w-[54%]'
                        : 'sm:max-w-none sm:pr-9'
                    }`}
                  >
                    <div className="font-display text-sm font-semibold text-on-surface leading-snug tracking-tight">
                      {option.label}
                    </div>
                    <div className="font-sans text-xs text-on-surface/80 leading-snug mt-0.5 line-clamp-2">
                      {statusNote}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
