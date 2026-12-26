import {useState, useMemo, useCallback, useEffect} from 'react';
import {useParams, useSearchParams} from 'react-router-dom';
import {
  buildEnrichmentLibraryQueue,
  useCollectionScope,
} from '../hooks/useCollectionScope';
import {useAppPermissions} from '../hooks/useAppPermissions';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {
  type EnrichmentTerminalStatus,
  useBulkEnrichment,
} from '../hooks/useBulkEnrichment';
import {BulkEnrichmentBanner} from '../components/import/BulkEnrichmentBanner';
import {BackToLibrary} from '../components/layout/BackToLibrary';
import {ReadingScopeToggle} from '../components/book/ReadingScopeToggle';
import {
  VisualizerPerspectiveNav,
  VisualizerWorkspaceLayout,
} from '../components/visualizer/VisualizerWorkspaceLayout';
import {Flame, Globe2, Grid, Sparkles} from 'lucide-react';
import {SearchInput} from '../components/ui/search-input';
import {SegmentedControl} from '../components/ui/segmented-control';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import {CompactBookRow} from '../components/ui/compact-book-row';
import {Badge} from '../components/ui/badge';
import {type Book} from '../types';
import type {
  FlattenedLocationPin,
  LiteraryCapitalSummary,
  MapCluster,
  WorldMapMode,
  WorldMapScope,
  WorldMapStatusFilter,
} from './world-map/types';
import {
  computeRegionalCoverage,
  computeTopLiteraryCapitals,
  extractLocationPins,
  filterLocationPins,
  extractGenresList,
  formatClusterTitle,
} from './world-map/worldMapMath';
import {
  WorldMapCanvas,
  type WorldMapFocusTarget,
} from './world-map/WorldMapCanvas';
import {WorldMapInspector} from './world-map/WorldMapInspector';
import {getTabPanelAriaProps} from '../lib/tablistA11y';

const WORLD_MAP_MODE_TAB_PREFIX = 'world-map-mode';

const STATUS_OPTIONS: ReadonlyArray<{
  value: WorldMapStatusFilter;
  label: string;
}> = [
  {value: 'all', label: 'All Statuses'},
  {value: 'reading', label: 'Reading'},
  {value: 'finished', label: 'Finished'},
  {value: 'want_to_read', label: 'Want to Read'},
  {value: 'unread', label: 'Unread'},
];

const VALID_STATUSES = new Set<WorldMapStatusFilter>([
  'all',
  'reading',
  'finished',
  'want_to_read',
  'unread',
]);

export function WorldMapView() {
  const {id: libraryId} = useParams<{id: string}>();
  const [searchParams, setSearchParams] = useSearchParams();

  // 1. Fetch collection or reading scope data using unified hook
  const {
    isReadingMode,
    books,
    isBooksLoading,
    canEdit,
    includeWantToRead,
    setIncludeWantToRead,
    readAndReadingCount,
    wantToReadCount,
    refetchShelf,
  } = useCollectionScope(libraryId);
  const {hasAiPlan} = useAppPermissions();
  const isOnline = useOnlineStatus();
  const [drainQueue, setDrainQueue] = useState<string[]>([]);

  // Map settings and presentation controls (URL-synced)
  const [selectedCluster, setSelectedCluster] = useState<MapCluster | null>(
    null,
  );
  const [selectedSinglePin, setSelectedSinglePin] =
    useState<FlattenedLocationPin | null>(null);
  const [focusTarget, setFocusTarget] = useState<WorldMapFocusTarget | null>(
    null,
  );
  const [activeTab, setActiveTab] = useState<WorldMapMode>(() =>
    searchParams.get('view') === 'heat' ? 'heat' : 'map',
  );
  const [scope, setScope] = useState<WorldMapScope>(() =>
    searchParams.get('scope') === 'fictional' ? 'fictional' : 'earth',
  );
  const [searchQuery, setSearchQuery] = useState(
    () => searchParams.get('q') ?? '',
  );
  const [selectedGenre, setSelectedGenre] = useState(
    () => searchParams.get('genre') ?? 'all',
  );
  const [statusFilter, setStatusFilter] = useState<WorldMapStatusFilter>(() => {
    const raw = searchParams.get('status');
    return raw && VALID_STATUSES.has(raw as WorldMapStatusFilter)
      ? (raw as WorldMapStatusFilter)
      : 'all';
  });

  // UI states for sidebar panel details and drawer
  const [isNonEarthExpanded, setIsNonEarthExpanded] = useState(false);

  // Sync filters & active place to URL search params cleanly
  useEffect(() => {
    const nextView = activeTab === 'map' ? null : activeTab;
    const nextScope = scope === 'earth' ? null : scope;
    const nextQ = searchQuery.trim() ? searchQuery.trim() : null;
    const nextGenre = selectedGenre === 'all' ? null : selectedGenre;
    const nextStatus = statusFilter === 'all' ? null : statusFilter;
    const nextPlace = selectedSinglePin
      ? selectedSinglePin.name
      : selectedCluster
        ? formatClusterTitle(selectedCluster)
        : null;

    if (
      searchParams.get('view') === nextView &&
      searchParams.get('scope') === nextScope &&
      searchParams.get('q') === nextQ &&
      searchParams.get('genre') === nextGenre &&
      searchParams.get('status') === nextStatus &&
      searchParams.get('place') === nextPlace
    ) {
      return;
    }

    const updated = new URLSearchParams(searchParams);
    const apply = (k: string, v: string | null) => {
      if (v) {
        updated.set(k, v);
      } else {
        updated.delete(k);
      }
    };
    apply('view', nextView);
    apply('scope', nextScope);
    apply('q', nextQ);
    apply('genre', nextGenre);
    apply('status', nextStatus);
    apply('place', nextPlace);
    setSearchParams(updated, {replace: true});
  }, [
    activeTab,
    scope,
    searchQuery,
    selectedGenre,
    statusFilter,
    selectedSinglePin,
    selectedCluster,
    searchParams,
    setSearchParams,
  ]);

  // 2. Scan missing geo metadata without triggering mount-time enrichment writes
  const filterGeoPredicate = useCallback((b: Book) => !b.geoMetadata, []);

  const geoQueueSummary = useMemo(
    () =>
      buildEnrichmentLibraryQueue({
        books,
        isReadingMode,
        libraryId,
        canEdit,
        canonicalType: 'geo',
        filterPredicate: filterGeoPredicate,
      }),
    [books, isReadingMode, libraryId, canEdit, filterGeoPredicate],
  );

  const isDrainingQueue = drainQueue.length > 0;
  const targetEnrichmentLibId = libraryId
    ? libraryId
    : drainQueue[0] || geoQueueSummary.librariesQueue[0]?.libraryId;

  const enrichmentScopedBooks = useMemo(() => {
    if (libraryId) {
      return books;
    }
    if (!targetEnrichmentLibId) {
      return [];
    }
    return books.filter(
      b => b.libraryId === targetEnrichmentLibId && b.canEnrichBook === true,
    );
  }, [libraryId, books, targetEnrichmentLibId]);

  const effectiveCanEditEnrichment = isReadingMode
    ? geoQueueSummary.hasEnrichableBooks
    : canEdit;

  const handleEnrichmentComplete = useCallback(
    (status?: EnrichmentTerminalStatus) => {
      if (isReadingMode) {
        void refetchShelf();
      }
      if (status === 'completed') {
        setDrainQueue(prev => (prev.length > 1 ? prev.slice(1) : []));
      } else {
        setDrainQueue([]);
      }
    },
    [isReadingMode, refetchShelf],
  );

  const handleEnrichmentCancel = useCallback(() => {
    setDrainQueue([]);
  }, []);

  const {
    isBackfilling,
    progress: backfillProgress,
    inFlightCount,
    activeWave,
    triggerBackfill,
    cancelEnrichment,
  } = useBulkEnrichment({
    books: enrichmentScopedBooks,
    isBooksLoading,
    libraryId: targetEnrichmentLibId,
    providerKey: 'geo',
    metadataField: 'geo',
    filterPredicate: filterGeoPredicate,
    autoTrigger: isDrainingQueue,
    autoReattach: true,
    canEdit: Boolean(effectiveCanEditEnrichment && hasAiPlan),
    successToastMessage: 'Literary settings added to the map!',
    errorToastMessage:
      'Gaps were found in geocoding; some settings could not be loaded.',
    onComplete: handleEnrichmentComplete,
    onCancel: handleEnrichmentCancel,
  });

  const handleStartEnrichment = useCallback(() => {
    if (!effectiveCanEditEnrichment || !hasAiPlan || !isOnline) {
      return;
    }
    if (!isReadingMode) {
      void triggerBackfill();
      return;
    }
    const libIds = geoQueueSummary.librariesQueue.map(entry => entry.libraryId);
    if (libIds.length === 0) {
      return;
    }
    if (libIds.length === 1 && libIds[0] === targetEnrichmentLibId) {
      void triggerBackfill();
      return;
    }
    setDrainQueue(libIds);
  }, [
    effectiveCanEditEnrichment,
    hasAiPlan,
    isOnline,
    isReadingMode,
    geoQueueSummary.librariesQueue,
    targetEnrichmentLibId,
    triggerBackfill,
  ]);

  // 3. Process books into flat mapping location pins
  const flattenedPins = useMemo(() => extractLocationPins(books), [books]);

  // Handle Filtering (Search + Genre + Reading Status)
  const filteredPins = useMemo(
    () =>
      filterLocationPins(
        flattenedPins,
        searchQuery,
        selectedGenre,
        statusFilter,
      ),
    [flattenedPins, searchQuery, selectedGenre, statusFilter],
  );

  const genresList = useMemo(
    () => extractGenresList(flattenedPins),
    [flattenedPins],
  );

  const topCapitals = useMemo(
    () => computeTopLiteraryCapitals(filteredPins, 6),
    [filteredPins],
  );

  const regionalCoverage = useMemo(
    () => computeRegionalCoverage(filteredPins),
    [filteredPins],
  );

  const uniqueMappedBooksCount = useMemo(
    () => new Set(filteredPins.map(p => p.book.id)).size,
    [filteredPins],
  );

  // Non-Earth reference archive compiled neatly (also respects search/status/genre filters)
  const nonEarthBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return books.filter(b => {
      if (!b.geoMetadata?.isNonEarth) {
        return false;
      }
      if (
        statusFilter !== 'all' &&
        (b.readingStatus || 'unread') !== statusFilter
      ) {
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

  const handleSelectCluster = useCallback(
    (cluster: MapCluster, singlePin: FlattenedLocationPin | null) => {
      setSelectedCluster(cluster);
      setSelectedSinglePin(singlePin);
    },
    [],
  );

  const handleSelectCapital = useCallback((capital: LiteraryCapitalSummary) => {
    const singlePin = capital.pins.length === 1 ? capital.pins[0] : null;
    setSelectedSinglePin(singlePin);
    setSelectedCluster({
      id: `capital-${capital.name}`,
      center: {lat: capital.lat, lng: capital.lng},
      pins: capital.pins,
    });
    setFocusTarget({
      lat: capital.lat,
      lng: capital.lng,
      zoom: 4.2,
      nonce: Date.now(),
    });
  }, []);

  const handleMapClick = useCallback(() => {
    setSelectedCluster(null);
    setSelectedSinglePin(null);
  }, []);

  return (
    <div className="layout-page-content" id="world-map-layout">
      {/* Dynamic header information block */}
      <div className="layout-header border-none flex flex-col lg:flex-row lg:justify-between lg:items-start gap-4">
        <div>
          <BackToLibrary
            libraryId={libraryId}
            label={isReadingMode ? 'Back to Reading Room' : 'Back to Library'}
            className="mb-2"
          />
          <h1 className="layout-header-title">Literary World Map</h1>
          <p className="layout-header-subtitle max-w-3xl">
            {isReadingMode
              ? 'Explore the real-world cities, regions, and landscapes where the books on your reading shelf take place.'
              : 'Explore the real-world cities, regions, and landscapes where your books take place.'}
          </p>
        </div>

        {/* Cross-visualizer switcher & presentation toggles */}
        <div className="flex flex-wrap items-center justify-start lg:justify-end gap-2.5 shrink-0">
          <VisualizerPerspectiveNav
            activeVisualizer="worldMap"
            libraryId={isReadingMode ? undefined : libraryId}
          />
          {isReadingMode && (
            <ReadingScopeToggle
              readAndReadingCount={readAndReadingCount}
              wantToReadCount={wantToReadCount}
              includeWantToRead={includeWantToRead}
              onToggleWantToRead={setIncludeWantToRead}
            />
          )}
        </div>
      </div>

      {/* 2-State Action CTA / Live Progress Banner */}
      <BulkEnrichmentBanner
        isBackfilling={isBackfilling}
        completed={backfillProgress.completed}
        failed={backfillProgress.failed}
        total={backfillProgress.total}
        activeWave={activeWave}
        title="Scanning Literary Geographies"
        description={
          isReadingMode
            ? 'Resolving coordinates for your tracked books...'
            : 'Resolving coordinates for your library books...'
        }
        accent="atlas"
        className="ml-1 mb-5"
        inFlightCount={inFlightCount}
        missingCount={isBooksLoading ? 0 : geoQueueSummary.totalMissingCount}
        missingLabel="literary settings"
        ctaButtonLabel="Map Missing Settings"
        canEdit={effectiveCanEditEnrichment}
        hasAiPlan={hasAiPlan}
        requiresAiPlan={true}
        isOnline={isOnline}
        onStartEnrichment={handleStartEnrichment}
        onCancel={() => void cancelEnrichment()}
      />

      {/* Unified Map Toolbar: Mode, Earth/Fictional Scope, Search, Genre, and Reading Status */}
      <div className="bg-surface-container border border-outline-variant/60 rounded-2xl p-3 sm:p-3.5 mb-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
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
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar">
            {STATUS_OPTIONS.map(option => {
              const isActive = statusFilter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setStatusFilter(option.value)}
                  className={`px-2.5 py-1.5 min-h-[34px] rounded-lg text-xs font-sans font-medium whitespace-nowrap shrink-0 transition-colors border cursor-pointer ${
                    isActive
                      ? 'bg-primary text-on-primary border-primary font-semibold'
                      : 'bg-surface text-on-surface-variant border-outline-variant/55 hover:text-on-surface hover:bg-surface-container-low'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2.5 border-t border-outline-variant/45">
          <div className="md:col-span-8">
            <SearchInput
              id="map-places-search"
              placeholder="Search setting place, book title or writer name..."
              value={searchQuery}
              onValueChange={setSearchQuery}
              inputClassName="h-9 bg-surface border-outline-variant/60 rounded-lg text-xs sm:text-sm"
            />
          </div>

          <div className="md:col-span-4">
            <Select
              value={selectedGenre}
              onValueChange={val => setSelectedGenre(val)}
            >
              <SelectTrigger
                id="map-genre-filter"
                aria-label="Filter world map by genre"
                className="w-full bg-surface border border-outline-variant/60 rounded-lg px-3.5 py-2 text-xs sm:text-sm h-9 focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition"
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
          </div>
        </div>
      </div>

      {/* Primary Interactive Map Area (Stable Persistent Rail Workspace) */}
      <div {...getTabPanelAriaProps(WORLD_MAP_MODE_TAB_PREFIX, activeTab)}>
        <VisualizerWorkspaceLayout
          desktopRailMode="persistent-rail"
          inspectorOpen={Boolean(selectedCluster)}
          stage={
            scope === 'fictional' ? (
              <div className="bento-card p-5 sm:p-6 min-h-[460px]">
                <div className="flex items-center justify-between gap-3 pb-4 mb-4 border-b border-outline-variant/50">
                  <div>
                    <span className="metadata-eyebrow block mb-1">
                      Speculative &amp; Imaginary Cartography
                    </span>
                    <h2 className="font-display text-xl font-semibold text-on-surface">
                      Fictional &amp; Non-Earth Worlds
                    </h2>
                    <p className="text-xs text-on-surface-variant mt-1">
                      Books set on distant planets, secondary fantasy realms, or
                      unmapped imaginary landscapes.
                    </p>
                  </div>
                  <Badge variant="outline" className="font-mono tabular-nums">
                    {nonEarthBooks.length}{' '}
                    {nonEarthBooks.length === 1 ? 'book' : 'books'}
                  </Badge>
                </div>

                {nonEarthBooks.length === 0 ? (
                  <p className="text-sm text-on-surface-variant py-12 text-center">
                    No fictional or non-Earth books match your current filters.
                  </p>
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
                filteredPins={filteredPins}
                selectedCluster={selectedCluster}
                selectedSinglePin={selectedSinglePin}
                activeTab={activeTab}
                focusTarget={focusTarget}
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
              filteredPinsCount={filteredPins.length}
              uniqueMappedBooksCount={uniqueMappedBooksCount}
              topCapitals={topCapitals}
              regionalCoverage={regionalCoverage}
              nonEarthBooks={nonEarthBooks}
              isNonEarthExpanded={isNonEarthExpanded}
              onToggleNonEarthExpanded={() =>
                setIsNonEarthExpanded(prev => !prev)
              }
              onSelectCapital={handleSelectCapital}
              onClearSelection={() => {
                setSelectedCluster(null);
                setSelectedSinglePin(null);
              }}
            />
          }
        />
      </div>
    </div>
  );
}
