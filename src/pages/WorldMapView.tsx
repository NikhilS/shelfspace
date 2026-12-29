import {useState, useMemo, useCallback, useEffect} from 'react';
import {useParams, useSearchParams} from 'react-router-dom';
import {Flame, Globe2, Grid, Sparkles} from 'lucide-react';
import {Badge} from '../components/ui/badge';
import {Button} from '../components/ui/button';
import {CompactBookRow} from '../components/ui/compact-book-row';
import {ConstellationSkyIllustration} from '../components/ui/empty-state-illustrations';
import {SegmentedControl} from '../components/ui/segmented-control';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import {VisualizerControlsSection} from '../components/visualizer/VisualizerControlsSection';
import {VisualizerEnrichmentCard} from '../components/visualizer/VisualizerEnrichmentCard';
import {
  VisualizerFilterDeck,
  type VisualizerDisplayGroup,
} from '../components/visualizer/VisualizerFilterDeck';
import {
  VisualizerPageHeader,
  type VisualizerHeaderMetric,
} from '../components/visualizer/VisualizerPageHeader';
import {VisualizerWorkspaceLayout} from '../components/visualizer/VisualizerWorkspaceLayout';
import {
  matchesVisualizerStatus,
  scrollToVisualizerControls,
} from '../components/visualizer/visualizerFilters';
import {
  useVisualizerData,
  type VisualizerEnrichmentConfig,
} from '../hooks/useVisualizerData';
import {getTabPanelAriaProps} from '../lib/tablistA11y';
import {type Book} from '../types';
import type {
  FlattenedLocationPin,
  LiteraryCapitalSummary,
  MapCluster,
  WorldMapMode,
  WorldMapScope,
} from './world-map/types';
import {
  computeRegionalCoverage,
  computeTopCountries,
  computeTopLiteraryCapitals,
  extractCountryPins,
  extractDetailPins,
  extractGenresList,
  filterLocationPins,
  formatClusterTitle,
  formatPinDisplayName,
  resolveFocusZoomForPins,
} from './world-map/worldMapMath';
import {
  WorldMapCanvas,
  type WorldMapFocusTarget,
} from './world-map/WorldMapCanvas';
import {WorldMapInspector} from './world-map/WorldMapInspector';

const WORLD_MAP_MODE_TAB_PREFIX = 'world-map-mode';
const WORLD_MAP_CONTROLS_ID = 'world-map-controls-section';

const GEO_ENRICHMENT_CONFIG: VisualizerEnrichmentConfig = {
  canonicalType: 'geo',
  providerKey: 'geo',
  metadataField: 'geo',
  filterPredicate: (b: Book) => !b.geoMetadata,
  successToastMessage: 'Literary settings added to the map!',
  errorToastMessage: 'Some story locations could not be placed on the map.',
};

export function WorldMapView() {
  const {id: libraryId} = useParams<{id: string}>();
  const [searchParams, setSearchParams] = useSearchParams();

  // 1. Unified visualizer data, search/status filters, and geo enrichment orchestration
  const {
    isReadingMode,
    books,
    isBooksLoading,
    includeWantToRead,
    setIncludeWantToRead,
    readAndReadingCount,
    wantToReadCount,
    searchQuery,
    setSearchQuery,
    statusFilter,
    setStatusFilter,
    statusCounts,
    activeCommonFilterCount,
    resetCommonFilters,
    enrichment,
  } = useVisualizerData({
    libraryId,
    enrichment: GEO_ENRICHMENT_CONFIG,
  });

  // 2. Map-specific view & selection state (URL-synced)
  const [selectedCluster, setSelectedCluster] = useState<MapCluster | null>(
    null,
  );
  const [selectedSinglePin, setSelectedSinglePin] =
    useState<FlattenedLocationPin | null>(null);
  const [focusTarget, setFocusTarget] = useState<WorldMapFocusTarget | null>(
    null,
  );
  const [isMobileInsightsOpen, setIsMobileInsightsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<WorldMapMode>(() =>
    searchParams.get('view') === 'heat' ? 'heat' : 'map',
  );
  const [scope, setScope] = useState<WorldMapScope>(() =>
    searchParams.get('scope') === 'fictional' ? 'fictional' : 'earth',
  );
  const [selectedGenre, setSelectedGenre] = useState(
    () => searchParams.get('genre') ?? 'all',
  );
  const [isNonEarthExpanded, setIsNonEarthExpanded] = useState(false);

  // Sync map-specific params functionally so common params (?q=, ?status=, ?wantToRead=) stay intact
  useEffect(() => {
    const nextView = activeTab === 'map' ? null : activeTab;
    const nextScope = scope === 'earth' ? null : scope;
    const nextGenre = selectedGenre === 'all' ? null : selectedGenre;
    const nextPlace = selectedSinglePin
      ? formatPinDisplayName(selectedSinglePin)
      : selectedCluster
        ? formatClusterTitle(selectedCluster)
        : null;

    if (
      searchParams.get('view') === nextView &&
      searchParams.get('scope') === nextScope &&
      searchParams.get('genre') === nextGenre &&
      searchParams.get('place') === nextPlace
    ) {
      return;
    }

    setSearchParams(
      prev => {
        const updated = new URLSearchParams(prev);
        const apply = (k: string, v: string | null) => {
          if (v) {
            updated.set(k, v);
          } else {
            updated.delete(k);
          }
        };
        apply('view', nextView);
        apply('scope', nextScope);
        apply('genre', nextGenre);
        apply('place', nextPlace);
        return updated;
      },
      {replace: true},
    );
  }, [
    activeTab,
    scope,
    selectedGenre,
    selectedSinglePin,
    selectedCluster,
    searchParams,
    setSearchParams,
  ]);

  // 3. Process books into Country-level and Detail-level pin projections
  const countryPins = useMemo(() => extractCountryPins(books), [books]);
  const detailPins = useMemo(() => extractDetailPins(books), [books]);

  const filteredCountryPins = useMemo(
    () =>
      filterLocationPins(countryPins, searchQuery, selectedGenre, statusFilter),
    [countryPins, searchQuery, selectedGenre, statusFilter],
  );

  const filteredDetailPins = useMemo(
    () =>
      filterLocationPins(detailPins, searchQuery, selectedGenre, statusFilter),
    [detailPins, searchQuery, selectedGenre, statusFilter],
  );

  const genresList = useMemo(
    () => extractGenresList(countryPins),
    [countryPins],
  );

  const topCountries = useMemo(
    () => computeTopCountries(filteredCountryPins, 6),
    [filteredCountryPins],
  );

  const topCapitals = useMemo(
    () => computeTopLiteraryCapitals(filteredDetailPins, 6),
    [filteredDetailPins],
  );

  const regionalCoverage = useMemo(
    () => computeRegionalCoverage(filteredCountryPins),
    [filteredCountryPins],
  );

  const uniqueMappedBooksCount = useMemo(
    () => new Set(filteredCountryPins.map(p => p.book.id)).size,
    [filteredCountryPins],
  );

  const uniqueCountriesCount = useMemo(
    () => new Set(filteredCountryPins.map(p => p.countryCode)).size,
    [filteredCountryPins],
  );

  const nonEarthBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return books.filter(b => {
      if (!b.geoMetadata?.isNonEarth) {
        return false;
      }
      if (!matchesVisualizerStatus(b, statusFilter)) {
        return false;
      }
      if (
        selectedGenre !== 'all' &&
        b.primaryGenre?.toLowerCase() !== selectedGenre.toLowerCase() &&
        !b.subgenres?.some(
          sg => sg.toLowerCase() === selectedGenre.toLowerCase(),
        )
      ) {
        return false;
      }
      if (q) {
        const title = (b.title || '').toLowerCase();
        const author = (b.author || '').toLowerCase();
        if (!title.includes(q) && !author.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [books, searchQuery, selectedGenre, statusFilter]);

  const activeFilterCount =
    activeCommonFilterCount +
    (selectedGenre !== 'all' ? 1 : 0) +
    (scope !== 'earth' ? 1 : 0) +
    (activeTab !== 'map' ? 1 : 0);

  const handleResetFilters = useCallback(() => {
    resetCommonFilters();
    setSelectedGenre('all');
    setScope('earth');
    setActiveTab('map');
    setSelectedCluster(null);
    setSelectedSinglePin(null);
  }, [resetCommonFilters]);

  const handleSelectCluster = useCallback(
    (cluster: MapCluster, singlePin: FlattenedLocationPin | null) => {
      setSelectedCluster(cluster);
      setSelectedSinglePin(singlePin);
    },
    [],
  );

  const computeBoundsForCountryCodes = useCallback(
    (
      countryCodes: ReadonlySet<string>,
    ): [[number, number], [number, number]] | undefined => {
      const matching = filteredDetailPins.filter(p =>
        countryCodes.has(p.countryCode),
      );
      if (matching.length < 2) {
        return undefined;
      }
      let minLng = Infinity;
      let maxLng = -Infinity;
      let minLat = Infinity;
      let maxLat = -Infinity;
      for (const pin of matching) {
        minLng = Math.min(minLng, pin.lng);
        maxLng = Math.max(maxLng, pin.lng);
        minLat = Math.min(minLat, pin.lat);
        maxLat = Math.max(maxLat, pin.lat);
      }
      if (maxLng - minLng <= 0.05 && maxLat - minLat <= 0.05) {
        return undefined;
      }
      return [
        [minLng, minLat],
        [maxLng, maxLat],
      ];
    },
    [filteredDetailPins],
  );

  const handleSelectCapital = useCallback(
    (capital: LiteraryCapitalSummary) => {
      const singlePin = capital.pins.length === 1 ? capital.pins[0] : null;
      setSelectedSinglePin(singlePin);
      setSelectedCluster({
        id: `capital-${capital.countryCode}-${capital.name}`,
        center: {lat: capital.lat, lng: capital.lng},
        pins: capital.pins,
        semanticLevel: capital.adminLevel === 'country' ? 'country' : 'detail',
      });
      const bounds =
        capital.adminLevel === 'country'
          ? computeBoundsForCountryCodes(new Set([capital.countryCode]))
          : undefined;
      setFocusTarget({
        lat: capital.lat,
        lng: capital.lng,
        zoom: resolveFocusZoomForPins(capital.pins),
        bounds,
        nonce: Date.now(),
      });
    },
    [computeBoundsForCountryCodes],
  );

  const handleZoomToSelection = useCallback(() => {
    if (!selectedCluster) {
      return;
    }
    setIsMobileInsightsOpen(false);
    const bounds =
      selectedCluster.semanticLevel === 'country'
        ? computeBoundsForCountryCodes(
            new Set(selectedCluster.pins.map(p => p.countryCode)),
          )
        : undefined;
    setFocusTarget({
      lat: selectedCluster.center.lat,
      lng: selectedCluster.center.lng,
      zoom: resolveFocusZoomForPins(selectedCluster.pins),
      bounds,
      nonce: Date.now(),
    });
  }, [selectedCluster, computeBoundsForCountryCodes]);

  const handleMapClick = useCallback(() => {
    setSelectedCluster(null);
    setSelectedSinglePin(null);
  }, []);

  const selectedHeading = selectedSinglePin
    ? formatPinDisplayName(selectedSinglePin)
    : selectedCluster
      ? formatClusterTitle(selectedCluster)
      : 'Atlas Insights';

  const headerMetrics = useMemo<VisualizerHeaderMetric[]>(() => {
    if (isBooksLoading || uniqueMappedBooksCount === 0) {
      return [];
    }
    return [
      {
        id: 'mapped-books',
        value: uniqueMappedBooksCount,
        label: uniqueMappedBooksCount === 1 ? 'Mapped Book' : 'Mapped Books',
      },
      {
        id: 'mapped-countries',
        value: uniqueCountriesCount,
        label: uniqueCountriesCount === 1 ? 'Country' : 'Countries',
      },
      {
        id: 'mapped-places',
        value: filteredDetailPins.length,
        label: filteredDetailPins.length === 1 ? 'Setting' : 'Settings',
      },
    ];
  }, [
    isBooksLoading,
    uniqueMappedBooksCount,
    uniqueCountriesCount,
    filteredDetailPins.length,
  ]);

  const displayGroups = useMemo<VisualizerDisplayGroup[]>(
    () => [
      {
        id: 'map-mode',
        label: 'Map View',
        control: (
          <SegmentedControl<WorldMapMode>
            ariaLabel="Map visualization mode"
            tabPrefix={WORLD_MAP_MODE_TAB_PREFIX}
            layoutId="world-map-mode-pill"
            value={activeTab}
            onChange={setActiveTab}
            options={[
              {
                value: 'map',
                label: 'Pin Clusters',
                icon: (
                  <Grid
                    size={14}
                    className={activeTab === 'map' ? 'text-tertiary' : ''}
                  />
                ),
                testId: 'toggle-cluster-view',
              },
              {
                value: 'heat',
                label: 'Heat Map',
                icon: (
                  <Flame
                    size={14}
                    className={activeTab === 'heat' ? 'text-tertiary' : ''}
                  />
                ),
                testId: 'toggle-heatmap-view',
              },
            ]}
          />
        ),
      },
      {
        id: 'map-scope',
        label: 'Scope',
        control: (
          <SegmentedControl<WorldMapScope>
            role="radiogroup"
            ariaLabel="World map geographic scope"
            layoutId="world-map-scope-pill"
            value={scope}
            onChange={setScope}
            options={[
              {
                value: 'earth',
                label: 'Earth Atlas',
                icon: <Globe2 className="w-3.5 h-3.5" aria-hidden="true" />,
              },
              {
                value: 'fictional',
                label: `Fictional Worlds (${nonEarthBooks.length})`,
                icon: <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />,
              },
            ]}
          />
        ),
      },
    ],
    [activeTab, scope, nonEarthBooks.length],
  );

  const inspectorSheetOpen = Boolean(selectedCluster || isMobileInsightsOpen);

  return (
    <div
      className="flex-1 min-w-0 w-full max-w-[1600px] mx-auto px-3 sm:px-5 lg:px-6 pt-3 sm:pt-4 pb-10"
      id="world-map-layout"
    >
      {/* 1. Compact Single-Strip Header so the Interactive World Map Leads Above the Fold */}
      <VisualizerPageHeader
        libraryId={libraryId}
        isReadingMode={isReadingMode}
        title="Literary World Map"
        srDescription={
          isReadingMode
            ? 'Explore the real-world cities, regions, and landscapes where the books on your reading shelf take place.'
            : 'Explore the real-world cities, regions, and landscapes where your books take place.'
        }
        metrics={headerMetrics}
        includeWantToRead={includeWantToRead}
        onToggleWantToRead={setIncludeWantToRead}
        readAndReadingCount={readAndReadingCount}
        wantToReadCount={wantToReadCount}
        onJumpToFilters={() =>
          scrollToVisualizerControls(WORLD_MAP_CONTROLS_ID)
        }
        activeFilterCount={activeFilterCount}
        isBackfilling={enrichment.isBackfilling}
        missingCount={enrichment.missingCount}
        canEditEnrichment={enrichment.canEdit}
      />

      {/* 2. Primary Above-the-Fold Interactive Atlas Workspace + Accessible Mobile Sheet */}
      <div {...getTabPanelAriaProps(WORLD_MAP_MODE_TAB_PREFIX, activeTab)}>
        <VisualizerWorkspaceLayout
          desktopRailMode="persistent-rail"
          inspectorOpen={inspectorSheetOpen}
          onInspectorOpenChange={open => {
            if (!open) {
              setSelectedCluster(null);
              setSelectedSinglePin(null);
              setIsMobileInsightsOpen(false);
            }
          }}
          mobileSheet={true}
          mobileSheetTitle={selectedHeading}
          mobileSheetDescription={
            selectedCluster
              ? `Inspect books set in ${selectedHeading}.`
              : 'Explore top literary capitals, regional coverage, and fictional worlds.'
          }
          mobileSheetAriaLabel={
            selectedCluster
              ? `Place books: ${selectedHeading}`
              : 'Atlas Insights'
          }
          stage={
            scope === 'fictional' ? (
              <div
                className="bento-card p-5 sm:p-6 min-h-[460px]"
                id="map-interaction-stage"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 mb-4 border-b border-outline-variant/50">
                  <div className="min-w-0">
                    <span className="metadata-eyebrow block mb-1">
                      Speculative &amp; Imaginary Cartography
                    </span>
                    <h2 className="font-display text-xl font-semibold text-on-surface text-balance">
                      Fictional &amp; Non-Earth Worlds
                    </h2>
                    <p className="text-xs text-on-surface-variant mt-1 text-pretty">
                      Books set on distant planets, secondary fantasy realms, or
                      unmapped imaginary landscapes.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant="outline" className="font-mono tabular-nums">
                      {nonEarthBooks.length}{' '}
                      {nonEarthBooks.length === 1 ? 'book' : 'books'}
                    </Badge>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setScope('earth')}
                      className="rounded-xl gap-1.5"
                    >
                      <Globe2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Earth Atlas</span>
                    </Button>
                  </div>
                </div>

                {nonEarthBooks.length === 0 ? (
                  <div className="py-12 px-4 flex flex-col items-center justify-center text-center">
                    <div className="w-32 h-24 rounded-2xl bg-surface-container-low/75 border border-outline-variant/45 flex items-center justify-center mb-4">
                      <ConstellationSkyIllustration className="w-28 h-20" />
                    </div>
                    <h3 className="font-display text-base sm:text-lg font-bold tracking-tight text-on-surface">
                      {activeFilterCount > 0
                        ? 'No Fictional Worlds Match Your Filters'
                        : 'No Non-Earth Worlds Charted Yet'}
                    </h3>
                    <p className="text-xs sm:text-sm text-on-surface-variant max-w-sm mt-1.5 leading-relaxed">
                      {activeFilterCount > 0
                        ? 'No fictional or non-Earth books match your current filters.'
                        : 'Fantasy realms, distant planets, and speculative worlds outside Earth appear here once mapped.'}
                    </p>
                    {activeFilterCount > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleResetFilters}
                        className="mt-4 rounded-xl"
                      >
                        Reset Filters
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {nonEarthBooks.map(book => {
                      const targetLibId = book.libraryId || libraryId;
                      return (
                        <CompactBookRow
                          key={book.id}
                          title={book.title}
                          author={book.author}
                          coverUrl={book.coverUrl}
                          publishedYear={book.publishedDate}
                          to={
                            targetLibId
                              ? `/library/${targetLibId}/book/${book.id}`
                              : undefined
                          }
                          className="p-3 bg-surface-container-low/70 hover:bg-surface-container border border-outline-variant/45 rounded-xl"
                          trailing={
                            <Badge
                              variant="outline"
                              size="sm"
                              className="uppercase tracking-wider text-[10px]"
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
            ) : (
              <WorldMapCanvas
                isBooksLoading={isBooksLoading}
                filteredCountryPins={filteredCountryPins}
                filteredDetailPins={filteredDetailPins}
                selectedCluster={selectedCluster}
                selectedSinglePin={selectedSinglePin}
                activeTab={activeTab}
                focusTarget={focusTarget}
                hasActiveFilter={activeFilterCount > 0}
                onResetFilters={handleResetFilters}
                onOpenMobileInsights={() => setIsMobileInsightsOpen(true)}
                onSelectCluster={handleSelectCluster}
                onMapClick={handleMapClick}
              />
            )
          }
          inspector={
            <WorldMapInspector
              libraryId={libraryId}
              selectedCluster={selectedCluster}
              selectedSinglePin={selectedSinglePin}
              uniqueCountriesCount={uniqueCountriesCount}
              filteredDetailPinsCount={filteredDetailPins.length}
              uniqueMappedBooksCount={uniqueMappedBooksCount}
              topCountries={topCountries}
              topCapitals={topCapitals}
              regionalCoverage={regionalCoverage}
              nonEarthBooks={nonEarthBooks}
              isNonEarthExpanded={isNonEarthExpanded}
              onToggleNonEarthExpanded={() =>
                setIsNonEarthExpanded(prev => !prev)
              }
              onSelectCapital={handleSelectCapital}
              onZoomToSelection={
                selectedCluster ? handleZoomToSelection : undefined
              }
              onClearSelection={() => {
                setSelectedCluster(null);
                setSelectedSinglePin(null);
                setIsMobileInsightsOpen(false);
              }}
            />
          }
        />
      </div>

      {/* 3. Below-the-Map Shared Controls Deck & Missing-Metadata Enrichment Card */}
      <VisualizerControlsSection
        id={WORLD_MAP_CONTROLS_ID}
        ariaLabel="World map filters and literary setting mapping"
      >
        <VisualizerFilterDeck
          title="Filters & Map Display"
          subtitle={
            isReadingMode
              ? 'Filter the cities, regions, and imaginary worlds where your tracked books take place.'
              : 'Filter the cities, regions, and imaginary worlds where your library takes place.'
          }
          searchId="map-places-search"
          searchQuery={searchQuery}
          searchPlaceholder="Search setting place, book title or writer name..."
          searchAriaLabel="Search setting place, book title or writer name"
          onSearchChange={setSearchQuery}
          secondaryControl={
            <Select
              value={selectedGenre}
              onValueChange={val => setSelectedGenre(val)}
            >
              <SelectTrigger
                id="map-genre-filter"
                aria-label="Filter world map by genre"
                className="w-full bg-surface border border-outline-variant/65 rounded-xl px-3.5 py-2 text-sm h-10 [@media(pointer:coarse)]:min-h-[44px] focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Genres</SelectItem>
                {genresList.map(g => (
                  <SelectItem key={g} value={g}>
                    {g}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
          statusFilter={statusFilter}
          statusCounts={statusCounts}
          statusAriaLabel="Filter world map by reading status"
          onStatusFilterChange={setStatusFilter}
          displayGroups={displayGroups}
          activeFilterCount={activeFilterCount}
          onResetFilters={handleResetFilters}
        />

        <VisualizerEnrichmentCard
          enrichment={enrichment}
          title="Scanning Literary Geographies"
          description={
            isReadingMode
              ? 'Resolving coordinates for your tracked books...'
              : 'Resolving coordinates for your library books...'
          }
          accent="atlas"
          missingLabel="literary settings"
          ctaButtonLabel="Map Missing Settings"
        />
      </VisualizerControlsSection>
    </div>
  );
}
