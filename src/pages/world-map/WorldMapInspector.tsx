import {MapPin, ChevronRight, BookOpen, X, Compass, Globe2} from 'lucide-react';
import {Badge} from '../../components/ui/badge';
import {CompactBookRow} from '../../components/ui/compact-book-row';
import {CartographyCompassIllustration} from '../../components/ui/empty-state-illustrations';
import {type Book} from '../../types';
import type {
  FlattenedLocationPin,
  LiteraryCapitalSummary,
  MapCluster,
  RegionalCoverageEntry,
} from './types';
import {formatClusterTitle} from './worldMapMath';

interface WorldMapInspectorProps {
  libraryId?: string;
  selectedCluster: MapCluster | null;
  selectedSinglePin: FlattenedLocationPin | null;
  filteredPinsCount: number;
  uniqueMappedBooksCount: number;
  topCapitals: LiteraryCapitalSummary[];
  regionalCoverage: RegionalCoverageEntry[];
  nonEarthBooks: Book[];
  isNonEarthExpanded: boolean;
  onToggleNonEarthExpanded: () => void;
  onSelectCapital: (capital: LiteraryCapitalSummary) => void;
  onClearSelection: () => void;
  onNavigateToBook?: (bookId: string, bookLibraryId?: string) => void;
}

const REGION_BAR_COLORS = [
  'bg-primary',
  'bg-tertiary',
  'bg-atlas',
  'bg-secondary',
  'bg-primary/60',
  'bg-tertiary/60',
];

export function WorldMapInspector({
  libraryId,
  selectedCluster,
  selectedSinglePin,
  filteredPinsCount,
  uniqueMappedBooksCount,
  topCapitals,
  regionalCoverage,
  nonEarthBooks,
  isNonEarthExpanded,
  onToggleNonEarthExpanded,
  onSelectCapital,
  onClearSelection,
  onNavigateToBook,
}: WorldMapInspectorProps) {
  const uniqueBookCount = selectedCluster
    ? new Set(selectedCluster.pins.map(p => p.book.id)).size
    : 0;

  const selectedHeading = selectedSinglePin
    ? selectedSinglePin.name
    : selectedCluster
      ? formatClusterTitle(selectedCluster)
      : '';

  return (
    <div className="space-y-4">
      {/* Context / Selected Location Inspector Panel or Atlas Insights */}
      <aside
        aria-label={
          selectedCluster
            ? `Selected place: ${selectedHeading}`
            : 'Atlas Insights'
        }
        className="bento-card p-5 min-h-[300px] flex flex-col justify-between"
        id="literary-context-panel"
      >
        {selectedCluster ? (
          <div className="space-y-4 flex-1">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-outline-variant/50">
              <div className="min-w-0">
                <span className="metadata-eyebrow block mb-1">
                  Selected Place
                </span>
                <h3 className="font-display text-lg font-semibold text-on-surface flex items-center gap-2">
                  <MapPin className="text-tertiary w-4 h-4 flex-shrink-0" />
                  <span className="truncate">{selectedHeading}</span>
                </h3>
                <p className="text-xs text-on-surface-variant font-sans mt-1">
                  <span className="font-mono tabular-nums font-semibold text-on-surface">
                    {uniqueBookCount}
                  </span>{' '}
                  {uniqueBookCount === 1 ? 'book' : 'books'} &middot;{' '}
                  <span className="font-mono tabular-nums">
                    {selectedCluster.pins.length}
                  </span>{' '}
                  setting{' '}
                  {selectedCluster.pins.length === 1
                    ? 'reference'
                    : 'references'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Clear selected location"
                onClick={onClearSelection}
                className="p-1.5 text-on-surface-variant hover:text-on-surface hover:bg-surface-container rounded-lg transition-colors cursor-pointer shrink-0"
              >
                <X size={16} />
              </button>
            </div>

            {/* List of book settings within this cluster */}
            <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
              {selectedCluster.pins.map((pin, i) => {
                const targetLibId = pin.book.libraryId || libraryId;
                const href = targetLibId
                  ? `/library/${targetLibId}/book/${pin.book.id}`
                  : undefined;

                return (
                  <CompactBookRow
                    key={`${pin.book.id}-${pin.name}-${i}`}
                    title={pin.book.title}
                    author={pin.book.author}
                    coverUrl={pin.book.coverUrl}
                    publishedYear={pin.book.publishedDate}
                    to={href}
                    onClick={
                      !href && onNavigateToBook
                        ? () =>
                            onNavigateToBook(pin.book.id, pin.book.libraryId)
                        : undefined
                    }
                    className="bg-surface-container-low/60 hover:bg-surface-container border border-outline-variant/45"
                    meta={
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant="outline"
                          size="sm"
                          className="uppercase tracking-wider text-[10px] font-semibold bg-tertiary/10 text-tertiary border-tertiary/25"
                        >
                          {pin.adminLevel}
                        </Badge>
                        {!selectedSinglePin && (
                          <span className="text-[11px] font-sans text-on-surface-variant truncate">
                            {pin.name}
                          </span>
                        )}
                      </div>
                    }
                    excerpt={
                      pin.rationale ? (
                        <span>&ldquo;{pin.rationale}&rdquo;</span>
                      ) : undefined
                    }
                  />
                );
              })}
            </div>
          </div>
        ) : topCapitals.length > 0 ? (
          /* Rich Unselected State: Atlas Insights */
          <div className="space-y-5 flex-1" id="atlas-insights-panel">
            <div className="border-b border-outline-variant/50 pb-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-on-surface-variant mb-1">
                <Compass
                  className="w-3.5 h-3.5 text-tertiary shrink-0"
                  aria-hidden="true"
                />
                <span>Atlas Insights</span>
              </div>
              <h3 className="font-display text-lg font-semibold text-on-surface">
                Literary Geography Overview
              </h3>
              <p className="text-xs text-on-surface-variant font-sans mt-1">
                <span className="font-mono tabular-nums font-semibold text-on-surface">
                  {uniqueMappedBooksCount}
                </span>{' '}
                {uniqueMappedBooksCount === 1 ? 'book' : 'books'} across{' '}
                <span className="font-mono tabular-nums font-semibold text-on-surface">
                  {filteredPinsCount}
                </span>{' '}
                mapped {filteredPinsCount === 1 ? 'setting' : 'settings'}
              </p>
            </div>

            {/* Regional / Continent Coverage Bar */}
            {regionalCoverage.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-sans font-semibold uppercase tracking-wider text-on-surface-variant">
                  <span className="inline-flex items-center gap-1.5">
                    <Globe2
                      className="w-3.5 h-3.5 text-atlas"
                      aria-hidden="true"
                    />
                    <span>Regional Coverage</span>
                  </span>
                  <span className="font-mono tabular-nums">
                    {regionalCoverage.length}{' '}
                    {regionalCoverage.length === 1 ? 'region' : 'regions'}
                  </span>
                </div>

                <div
                  aria-hidden="true"
                  className="w-full h-2.5 rounded-full overflow-hidden flex bg-surface-container-high border border-outline-variant/40"
                >
                  {regionalCoverage.map((entry, idx) => (
                    <div
                      key={entry.region}
                      className={`${REGION_BAR_COLORS[idx % REGION_BAR_COLORS.length]} h-full transition-all`}
                      style={{width: `${entry.sharePct}%`}}
                    />
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-1">
                  {regionalCoverage.map((entry, idx) => (
                    <div
                      key={entry.region}
                      className="flex items-center justify-between gap-1.5 text-xs"
                    >
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span
                          aria-hidden="true"
                          className={`w-2 h-2 rounded-full shrink-0 ${REGION_BAR_COLORS[idx % REGION_BAR_COLORS.length]}`}
                        />
                        <span className="text-on-surface truncate">
                          {entry.region}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-on-surface-variant shrink-0">
                        {entry.sharePct}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Top Literary Capitals (Click to Fly-To & Inspect) */}
            <div className="space-y-2 border-t border-outline-variant/45 pt-4">
              <div className="text-[11px] font-sans font-semibold uppercase tracking-wider text-on-surface-variant">
                Top Literary Capitals
              </div>
              <div className="space-y-1.5">
                {topCapitals.map(capital => (
                  <button
                    key={capital.name}
                    type="button"
                    onClick={() => onSelectCapital(capital)}
                    className="w-full text-left px-3 py-2 rounded-xl bg-surface-container-low/70 hover:bg-surface-container border border-outline-variant/45 hover:border-tertiary/45 transition-colors flex items-center justify-between gap-2.5 group cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <MapPin
                        className="w-3.5 h-3.5 text-tertiary shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-xs font-semibold text-on-surface truncate group-hover:text-primary transition-colors">
                        {capital.name}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-[11px] font-semibold text-on-surface-variant bg-surface px-2 py-0.5 rounded-md border border-outline-variant/40 shrink-0">
                      {capital.uniqueBookCount}{' '}
                      {capital.uniqueBookCount === 1 ? 'book' : 'books'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div
            className="text-center py-12 px-4 my-auto space-y-3"
            id="map-selection-placeholder"
          >
            <CartographyCompassIllustration className="mx-auto" />
            <div>
              <h3 className="font-display text-base font-semibold text-on-surface">
                Explore a Place on the Map
              </h3>
              <p className="font-sans text-xs text-on-surface-variant max-w-xs mx-auto leading-relaxed mt-1">
                Select any pin or cluster on the map to see the books set there
                and why that place matters to the story.
              </p>
            </div>
          </div>
        )}
      </aside>

      {/* Non-Earth Archive accordion block */}
      <div className="bento-card overflow-hidden" id="non-earth-archive">
        <button
          type="button"
          onClick={onToggleNonEarthExpanded}
          aria-expanded={isNonEarthExpanded}
          className="w-full px-5 py-4 flex items-center justify-between hover:bg-surface-container-low transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <BookOpen className="text-tertiary w-4 h-4 shrink-0" />
            <span className="font-display text-sm font-semibold text-on-surface">
              Non-Earth Archive
            </span>
            <span className="font-mono tabular-nums text-xs text-on-surface-variant">
              ({nonEarthBooks.length})
            </span>
          </div>
          <ChevronRight
            size={16}
            className={`text-on-surface-variant transition-transform duration-200 ${isNonEarthExpanded ? 'rotate-90' : ''}`}
          />
        </button>

        {isNonEarthExpanded && (
          <div className="px-4 pb-4 pt-2 border-t border-outline-variant/50 bg-surface-container-low/40">
            {nonEarthBooks.length === 0 ? (
              <p className="font-sans text-xs text-on-surface-variant py-3 px-1 italic">
                No fictional or otherworldly settings on this shelf yet.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-[240px] overflow-y-auto pr-1">
                {nonEarthBooks.map(b => {
                  const targetLibId = b.libraryId || libraryId;
                  const href = targetLibId
                    ? `/library/${targetLibId}/book/${b.id}`
                    : undefined;
                  return (
                    <CompactBookRow
                      key={b.id}
                      title={b.title}
                      author={b.author}
                      coverUrl={b.coverUrl}
                      publishedYear={b.publishedDate}
                      coverSize="xs"
                      to={href}
                      onClick={
                        !href && onNavigateToBook
                          ? () => onNavigateToBook(b.id, b.libraryId)
                          : undefined
                      }
                      className="p-2 hover:bg-surface-container/80"
                      trailing={
                        <Badge
                          variant="outline"
                          size="sm"
                          className="text-[10px] font-semibold tracking-wider uppercase whitespace-nowrap bg-surface-container text-on-surface-variant border-outline-variant/60"
                        >
                          Fictional
                        </Badge>
                      }
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
