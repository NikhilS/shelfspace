import {useEffect, useMemo, useState} from 'react';
import {
  MapPin,
  ChevronRight,
  BookOpen,
  X,
  Compass,
  Globe2,
  ZoomIn,
} from 'lucide-react';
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
import {formatClusterTitle, formatPinDisplayName} from './worldMapMath';

interface WorldMapInspectorProps {
  libraryId?: string;
  selectedCluster: MapCluster | null;
  selectedSinglePin: FlattenedLocationPin | null;
  uniqueCountriesCount: number;
  filteredDetailPinsCount: number;
  uniqueMappedBooksCount: number;
  topCountries: LiteraryCapitalSummary[];
  topCapitals: LiteraryCapitalSummary[];
  regionalCoverage: RegionalCoverageEntry[];
  nonEarthBooks: Book[];
  isNonEarthExpanded: boolean;
  onToggleNonEarthExpanded: () => void;
  onSelectCapital: (capital: LiteraryCapitalSummary) => void;
  onZoomToSelection?: () => void;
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

const NATIONWIDE_FILTER_KEY = '__nationwide__';

export function WorldMapInspector({
  libraryId,
  selectedCluster,
  selectedSinglePin,
  uniqueCountriesCount,
  filteredDetailPinsCount,
  uniqueMappedBooksCount,
  topCountries,
  topCapitals,
  regionalCoverage,
  nonEarthBooks,
  isNonEarthExpanded,
  onToggleNonEarthExpanded,
  onSelectCapital,
  onZoomToSelection,
  onClearSelection,
  onNavigateToBook,
}: WorldMapInspectorProps) {
  const [insightsRankMode, setInsightsRankMode] = useState<
    'countries' | 'places'
  >('countries');
  const [selectedSubFilter, setSelectedSubFilter] = useState<string>('all');

  useEffect(() => {
    setSelectedSubFilter('all');
  }, [
    selectedCluster?.id,
    selectedSinglePin?.name,
    selectedSinglePin?.book.id,
  ]);

  const uniqueBookCount = selectedCluster
    ? new Set(selectedCluster.pins.map(p => p.book.id)).size
    : 0;

  const selectedHeading = selectedSinglePin
    ? formatPinDisplayName(selectedSinglePin)
    : selectedCluster
      ? formatClusterTitle(selectedCluster)
      : '';

  const isSingleCountryView = useMemo(() => {
    if (!selectedCluster || selectedCluster.pins.length === 0) {
      return false;
    }
    const firstCode = selectedCluster.pins[0].countryCode;
    return (
      selectedCluster.pins.every(
        p => p.adminLevel === 'country' && p.countryCode === firstCode,
      ) &&
      !selectedCluster.pins.every(
        p => p.isNationwide && selectedCluster.semanticLevel === 'detail',
      )
    );
  }, [selectedCluster]);

  const countrySublocationFilters = useMemo(() => {
    if (!isSingleCountryView || !selectedCluster) {
      return [];
    }
    const counts = new Map<
      string,
      {key: string; label: string; count: number}
    >();
    let nationwideCount = 0;

    for (const pin of selectedCluster.pins) {
      const subs = pin.sublocationNames ?? [];
      if (subs.length === 0) {
        nationwideCount += 1;
      } else {
        for (const sub of subs) {
          const existing = counts.get(sub);
          if (existing) {
            existing.count += 1;
          } else {
            counts.set(sub, {key: sub, label: sub, count: 1});
          }
        }
      }
    }

    const sorted = Array.from(counts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 8);

    if (nationwideCount > 0 && sorted.length > 0) {
      sorted.push({
        key: NATIONWIDE_FILTER_KEY,
        label: 'Nationwide',
        count: nationwideCount,
      });
    }

    return sorted;
  }, [isSingleCountryView, selectedCluster]);

  const displayedPins = useMemo(() => {
    if (!selectedCluster) {
      return [];
    }
    if (!isSingleCountryView || selectedSubFilter === 'all') {
      return selectedCluster.pins;
    }
    if (selectedSubFilter === NATIONWIDE_FILTER_KEY) {
      return selectedCluster.pins.filter(
        p => !p.sublocationNames || p.sublocationNames.length === 0,
      );
    }
    return selectedCluster.pins.filter(p =>
      p.sublocationNames?.includes(selectedSubFilter),
    );
  }, [isSingleCountryView, selectedCluster, selectedSubFilter]);

  const selectedEyebrow = useMemo(() => {
    if (!selectedCluster || selectedCluster.pins.length === 0) {
      return 'Selected Place';
    }
    const lead = selectedSinglePin ?? selectedCluster.pins[0];
    if (isSingleCountryView) {
      return `Country · ${lead.macroRegion}`;
    }
    if (selectedCluster.pins.every(p => p.isNationwide)) {
      return `${lead.countryName} · Nationwide`;
    }
    const sameCountry = selectedCluster.pins.every(
      p => p.countryCode === lead.countryCode,
    );
    if (sameCountry && lead.adminLevel !== 'country') {
      return `${lead.countryName} · ${lead.adminLevel}`;
    }
    return 'Selected Place';
  }, [isSingleCountryView, selectedCluster, selectedSinglePin]);

  const hasInsights = topCountries.length > 0 || topCapitals.length > 0;
  const activeRankings =
    insightsRankMode === 'countries' || topCapitals.length === 0
      ? topCountries
      : topCapitals;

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
                  {selectedEyebrow}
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
              <div className="flex items-center gap-1 shrink-0">
                {onZoomToSelection && (
                  <button
                    type="button"
                    aria-label={
                      isSingleCountryView
                        ? 'Zoom in to cities and regions'
                        : 'Zoom to selected place'
                    }
                    title={
                      isSingleCountryView
                        ? 'Zoom in to cities & regions'
                        : 'Zoom to city level'
                    }
                    onClick={onZoomToSelection}
                    className="p-1.5 text-on-surface-variant hover:text-tertiary hover:bg-surface-container rounded-lg transition-colors cursor-pointer shrink-0"
                  >
                    <ZoomIn size={16} />
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Clear selected location"
                  onClick={onClearSelection}
                  className="p-1.5 text-on-surface-variant hover:text-on-surface hover:bg-surface-container rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Sublocation drill-down pills when inspecting a Country */}
            {countrySublocationFilters.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedSubFilter('all')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-sans font-medium transition-colors cursor-pointer border ${
                    selectedSubFilter === 'all'
                      ? 'bg-primary text-on-primary border-primary'
                      : 'bg-surface-container-low text-on-surface-variant border-outline-variant/60 hover:bg-surface-container'
                  }`}
                >
                  All ({selectedCluster.pins.length})
                </button>
                {countrySublocationFilters.map(item => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setSelectedSubFilter(item.key)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-sans font-medium transition-colors cursor-pointer border ${
                      selectedSubFilter === item.key
                        ? 'bg-tertiary text-on-tertiary border-tertiary'
                        : 'bg-surface-container-low text-on-surface-variant border-outline-variant/60 hover:bg-surface-container'
                    }`}
                  >
                    {item.label}{' '}
                    <span className="font-mono tabular-nums opacity-80">
                      ({item.count})
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* List of book settings within this cluster */}
            <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
              {displayedPins.map((pin, i) => {
                const targetLibId = pin.book.libraryId || libraryId;
                const href = targetLibId
                  ? `/library/${targetLibId}/book/${pin.book.id}`
                  : undefined;
                const subNames = pin.sublocationNames ?? [];

                return (
                  <CompactBookRow
                    key={`${pin.book.id}-${pin.countryCode}-${pin.name}-${i}`}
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
                        {isSingleCountryView ? (
                          subNames.length > 0 ? (
                            subNames.map(sub => (
                              <Badge
                                key={sub}
                                variant="outline"
                                size="sm"
                                className="text-[10px] font-semibold bg-tertiary/10 text-tertiary border-tertiary/25"
                              >
                                {sub}
                              </Badge>
                            ))
                          ) : (
                            <Badge
                              variant="outline"
                              size="sm"
                              className="uppercase tracking-wider text-[10px] font-semibold bg-surface-container text-on-surface-variant border-outline-variant/60"
                            >
                              Nationwide
                            </Badge>
                          )
                        ) : (
                          <>
                            <Badge
                              variant="outline"
                              size="sm"
                              className="uppercase tracking-wider text-[10px] font-semibold bg-tertiary/10 text-tertiary border-tertiary/25"
                            >
                              {pin.isNationwide ? 'Nationwide' : pin.adminLevel}
                            </Badge>
                            {!selectedSinglePin && (
                              <span className="text-[11px] font-sans text-on-surface-variant truncate">
                                {formatPinDisplayName(pin)}
                              </span>
                            )}
                          </>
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
        ) : hasInsights ? (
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
                  {uniqueCountriesCount}
                </span>{' '}
                {uniqueCountriesCount === 1 ? 'country' : 'countries'} &middot;{' '}
                <span className="font-mono tabular-nums font-semibold text-on-surface">
                  {filteredDetailPinsCount}
                </span>{' '}
                {filteredDetailPinsCount === 1 ? 'setting' : 'settings'}
              </p>
            </div>

            {/* Exact Macro-Region Coverage Bar */}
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

            {/* Top Countries / Top Places Toggleable Ranking */}
            <div className="space-y-2.5 border-t border-outline-variant/45 pt-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-sans font-semibold uppercase tracking-wider text-on-surface-variant">
                  {insightsRankMode === 'countries'
                    ? 'Top Countries'
                    : 'Top Cities & Regions'}
                </span>
                {topCapitals.length > 0 && topCountries.length > 0 && (
                  <div
                    role="group"
                    aria-label="Rank literary places by level"
                    className="inline-flex rounded-lg bg-surface-container-low p-0.5 border border-outline-variant/50"
                  >
                    <button
                      type="button"
                      onClick={() => setInsightsRankMode('countries')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-sans font-medium transition-colors cursor-pointer ${
                        insightsRankMode === 'countries'
                          ? 'bg-surface text-on-surface shadow-xs'
                          : 'text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      Countries
                    </button>
                    <button
                      type="button"
                      onClick={() => setInsightsRankMode('places')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-sans font-medium transition-colors cursor-pointer ${
                        insightsRankMode === 'places'
                          ? 'bg-surface text-on-surface shadow-xs'
                          : 'text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      Cities
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                {activeRankings.map(capital => (
                  <button
                    key={`${capital.countryCode}-${capital.name}`}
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
            className="text-center py-10 px-4 my-auto flex flex-col items-center space-y-3"
            id="map-selection-placeholder"
          >
            <div className="w-32 h-24 rounded-2xl bg-surface-container-low/75 border border-outline-variant/45 flex items-center justify-center">
              <CartographyCompassIllustration className="w-28 h-20" />
            </div>
            <div>
              <span className="metadata-eyebrow text-tertiary block mb-1">
                Atlas Inspector
              </span>
              <h3 className="font-display text-base font-bold tracking-tight text-on-surface">
                Explore a Place on the Map
              </h3>
              <p className="font-sans text-xs text-on-surface-variant max-w-xs mx-auto leading-relaxed mt-1">
                Select any country or city pin on the map to see the books set
                there and zoom in to explore sub-regions.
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
