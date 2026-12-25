import {Compass} from 'lucide-react';
import {CartographyCompassIllustration} from '@/components/ui/empty-state-illustrations';
import {BookLoader} from '@/components/ui/loader';
import {FlattenedLocationPin, WorldMapMode} from './types';
import {ArchivalWorldMapSvg} from './ArchivalWorldMapSvg';

interface WorldMapCanvasProps {
  isBooksLoading: boolean;
  filteredPins: FlattenedLocationPin[];
  selectedSinglePin: FlattenedLocationPin | null;
  activeTab: WorldMapMode;
  onPinClick: (pin: FlattenedLocationPin, index: number) => void;
  onMapClick: () => void;
}

export function WorldMapCanvas({
  isBooksLoading,
  filteredPins,
  selectedSinglePin,
  activeTab,
  onPinClick,
  onMapClick,
}: WorldMapCanvasProps) {
  return (
    <div
      className="lg:col-span-8 bento-card overflow-hidden h-[calc(100vh-14rem)] min-h-[520px] flex flex-col"
      id="map-interaction-stage"
    >
      {isBooksLoading ? (
        <div className="w-full h-full flex flex-col items-center justify-center p-8">
          <BookLoader size="lg" className="mb-4" />
          <p className="text-on-surface-variant text-sm font-sans font-medium">
            Charting literary geographies...
          </p>
        </div>
      ) : (
        /* Interactive Archival Vector World Map with Plotted Coordinates */
        <div className="relative w-full h-full bg-surface flex flex-col justify-between overflow-hidden select-none">
          {/* Clean Archival Cartouche Header Bar */}
          <div className="z-20 flex flex-wrap justify-between items-center gap-2 bg-surface-container-low/90 border-b border-outline-variant/60 px-4 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Compass className="w-4 h-4 text-tertiary shrink-0" />
              <span className="text-xs font-sans font-medium text-on-surface truncate">
                Archival Vector Atlas
              </span>
              <span
                aria-hidden="true"
                className="text-outline-variant hidden sm:inline"
              >
                ·
              </span>
              <span className="text-xs font-sans text-on-surface-variant hidden sm:inline truncate">
                Select any plotted pin to inspect literary settings
              </span>
            </div>
          </div>

          {/* Equirectangular Vector Projection Stage */}
          <div
            className="relative flex-1 w-full overflow-hidden bg-surface-container-lowest"
            onClick={onMapClick}
          >
            <ArchivalWorldMapSvg className="absolute inset-0 w-full h-full" />

            {filteredPins.length === 0 ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-8 bg-surface/65 backdrop-blur-[1px]">
                <CartographyCompassIllustration className="mb-3" />
                <h4 className="font-display text-lg font-semibold text-on-surface">
                  No Places Mapped Yet
                </h4>
                <p className="text-xs text-on-surface-variant max-w-sm mt-1 leading-relaxed font-sans">
                  Try clearing your filters, or add books with real-world
                  settings to see them pinned on the atlas.
                </p>
              </div>
            ) : (
              filteredPins.map((pin, i) => {
                const left = ((pin.lng + 180) / 360) * 100;
                const top = ((80 - pin.lat) / 140) * 100;

                const boundedLeft = Math.max(2.5, Math.min(left, 97.5));
                const boundedTop = Math.max(4, Math.min(top, 95));

                const isSelected =
                  selectedSinglePin?.name === pin.name &&
                  selectedSinglePin?.book.id === pin.book.id;

                const isHeatMode = activeTab === 'heat';

                return (
                  <button
                    key={`${pin.book.id}-${pin.name}-${i}`}
                    type="button"
                    data-testid="map-marker"
                    onClick={e => {
                      e.stopPropagation();
                      onPinClick(pin, i);
                    }}
                    aria-label={`${pin.name} — ${pin.book.title}`}
                    className={`absolute group/pin -translate-x-1/2 -translate-y-1/2 p-2 transition-transform duration-200 cursor-pointer ${
                      isSelected ? 'scale-125 z-20' : 'hover:scale-115 z-10'
                    }`}
                    style={{
                      left: `${boundedLeft}%`,
                      top: `${boundedTop}%`,
                    }}
                  >
                    <div className="relative flex items-center justify-center">
                      {isHeatMode ? (
                        <>
                          <div className="absolute w-12 h-12 rounded-full bg-tertiary/16 dark:bg-tertiary/22 pointer-events-none" />
                          <div className="absolute w-7 h-7 rounded-full bg-tertiary/28 dark:bg-tertiary/34 pointer-events-none" />
                          <div
                            className={`w-3 h-3 rounded-full border border-surface shadow-xs transition-all ${
                              isSelected
                                ? 'bg-tertiary scale-115'
                                : 'bg-tertiary/90'
                            }`}
                          />
                        </>
                      ) : (
                        <>
                          <div
                            className={`absolute w-7 h-7 rounded-full transition-colors ${
                              isSelected
                                ? 'bg-tertiary/28 ring-1 ring-tertiary/50'
                                : 'bg-primary/15 group-hover/pin:bg-tertiary/22'
                            }`}
                          />
                          <div
                            className={`w-3 h-3 rounded-full border-[1.5px] border-surface shadow-sm transition-all ${
                              isSelected
                                ? 'bg-tertiary scale-115'
                                : 'bg-primary group-hover/pin:bg-tertiary'
                            }`}
                          />
                        </>
                      )}

                      <div className="pointer-events-none opacity-0 group-hover/pin:opacity-100 absolute bottom-6 bg-surface text-on-surface rounded-lg px-2.5 py-1.5 text-xs font-sans leading-snug whitespace-nowrap shadow-elevation-3 z-30 transition-opacity border border-outline-variant/80 text-left">
                        <span className="font-semibold text-tertiary block">
                          {pin.name}
                        </span>
                        <span className="font-display text-on-surface-variant block mt-0.5 max-w-[160px] truncate">
                          {pin.book.title}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Cartographic Scale & Projection Footer */}
          <div className="z-20 px-4 py-2 border-t border-outline-variant/60 bg-surface-container-low/80 flex justify-between items-center font-mono tabular-nums text-[10px] text-on-surface-variant uppercase tracking-widest">
            <span>Plotted Settings: {filteredPins.length}</span>
            <span>Equirectangular · 80°N–60°S</span>
          </div>
        </div>
      )}
    </div>
  );
}
