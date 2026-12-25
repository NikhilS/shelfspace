import {useState, useMemo, useCallback} from 'react';
import {motion} from 'motion/react';
import {useParams, useNavigate} from 'react-router-dom';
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
import {Flame, Grid, Search} from 'lucide-react';
import {Input} from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {Book} from '../types';
import {
  FlattenedLocationPin,
  MapCluster,
  WorldMapMode,
} from './world-map/types';
import {
  extractLocationPins,
  filterLocationPins,
  extractGenresList,
  computeScaleClusters,
} from './world-map/worldMapMath';
import {WorldMapCanvas} from './world-map/WorldMapCanvas';
import {WorldMapInspector} from './world-map/WorldMapInspector';
import {getPublicGoogleMapsApiKey} from '../lib/publicRuntimeConfig';
import {
  getTabAriaProps,
  getTabPanelAriaProps,
  handleTablistKeyDown,
} from '../lib/tablistA11y';

const WORLD_MAP_MODE_TAB_IDS: readonly WorldMapMode[] = ['map', 'heat'];
const WORLD_MAP_MODE_TAB_PREFIX = 'world-map-mode';

// Read public browser-restricted Maps API key from runtime config or Vite env
function resolveGoogleMapsKey(): string {
  return getPublicGoogleMapsApiKey();
}

export function WorldMap() {
  const {id: libraryId} = useParams<{id: string}>();
  const navigate = useNavigate();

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

  // Map settings and presentation controls
  const [zoom, setZoom] = useState<number>(1.5);
  const [center, setCenter] = useState<{lat: number; lng: number}>({
    lat: 10,
    lng: 0,
  });
  const [selectedCluster, setSelectedCluster] = useState<MapCluster | null>(
    null,
  );
  const [selectedSinglePin, setSelectedSinglePin] =
    useState<FlattenedLocationPin | null>(null);
  const [activeTab, setActiveTab] = useState<WorldMapMode>('map');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('all');

  // UI states for sidebar panel details and drawer
  const [isNonEarthExpanded, setIsNonEarthExpanded] = useState(false);
  const [showApiSetupModal, setShowApiSetupModal] = useState(false);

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
    successToastMessage:
      'Successfully backfilled literary settings map references!',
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

  // Handle Filtering (Search + Genre filter options)
  const filteredPins = useMemo(
    () => filterLocationPins(flattenedPins, searchQuery, selectedGenre),
    [flattenedPins, searchQuery, selectedGenre],
  );

  // Group filterable genres
  const genresList = useMemo(
    () => extractGenresList(flattenedPins),
    [flattenedPins],
  );

  // Non-Earth reference archive compiled neatly
  const nonEarthBooks = useMemo(() => {
    return books.filter(b => b.geoMetadata?.isNonEarth);
  }, [books]);

  // 4. Custom deterministic Grid-Based map clustering function
  const scaleClusters = useMemo(
    () => computeScaleClusters(filteredPins, zoom),
    [filteredPins, zoom],
  );

  const handleClusterClick = (cluster: MapCluster) => {
    setSelectedCluster(cluster);
    setSelectedSinglePin(null);

    if (cluster.pins.length === 1) {
      setSelectedSinglePin(cluster.pins[0]);
    }
  };

  const handleFallbackPinClick = (pin: FlattenedLocationPin, index: number) => {
    setSelectedSinglePin(pin);
    setSelectedCluster({
      id: `fallback-cluster-${index}`,
      center: {lat: pin.lat, lng: pin.lng},
      pins: [pin],
    });
  };

  const handleMapClick = () => {
    setSelectedCluster(null);
    setSelectedSinglePin(null);
  };

  const googleMapsKey = resolveGoogleMapsKey();
  const hasMapsApiKey = Boolean(
    googleMapsKey && googleMapsKey !== 'YOUR_API_KEY',
  );

  return (
    <div className="layout-page-content" id="world-map-layout">
      {/* Dynamic header information block */}
      <div className="layout-header border-none flex flex-col md:flex-row md:justify-between md:items-start gap-4">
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

        {/* Presentation and Map settings toggles */}
        <div className="flex flex-col items-start md:items-end gap-2.5">
          {isReadingMode && (
            <ReadingScopeToggle
              readAndReadingCount={readAndReadingCount}
              wantToReadCount={wantToReadCount}
              includeWantToRead={includeWantToRead}
              onToggleWantToRead={setIncludeWantToRead}
            />
          )}
          <div
            className="bg-surface-container p-1 rounded-lg flex border border-outline-variant/60"
            role="tablist"
            aria-label="Map visualization mode"
          >
            <button
              type="button"
              {...getTabAriaProps(
                WORLD_MAP_MODE_TAB_PREFIX,
                'map',
                activeTab === 'map',
              )}
              onClick={() => setActiveTab('map')}
              onKeyDown={e =>
                handleTablistKeyDown(
                  e,
                  WORLD_MAP_MODE_TAB_IDS,
                  activeTab,
                  setActiveTab,
                  {prefix: WORLD_MAP_MODE_TAB_PREFIX},
                )
              }
              className={`relative flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-sans font-semibold tracking-wide transition-colors cursor-pointer ${
                activeTab === 'map'
                  ? 'text-primary'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
              data-testid="toggle-cluster-view"
            >
              {activeTab === 'map' && (
                <motion.span
                  layoutId="world-map-mode-pill"
                  transition={{type: 'spring', stiffness: 500, damping: 38}}
                  className="absolute inset-0 rounded-md bg-surface shadow-2xs border border-outline-variant/50"
                  aria-hidden="true"
                />
              )}
              <Grid
                size={14}
                className={`relative z-10 ${activeTab === 'map' ? 'text-tertiary' : ''}`}
              />
              <span className="relative z-10">Pin Clusters</span>
            </button>
            <button
              type="button"
              {...getTabAriaProps(
                WORLD_MAP_MODE_TAB_PREFIX,
                'heat',
                activeTab === 'heat',
              )}
              onClick={() => setActiveTab('heat')}
              onKeyDown={e =>
                handleTablistKeyDown(
                  e,
                  WORLD_MAP_MODE_TAB_IDS,
                  activeTab,
                  setActiveTab,
                  {prefix: WORLD_MAP_MODE_TAB_PREFIX},
                )
              }
              className={`relative flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-sans font-semibold tracking-wide transition-colors cursor-pointer ${
                activeTab === 'heat'
                  ? 'text-primary'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
              data-testid="toggle-heatmap-view"
            >
              {activeTab === 'heat' && (
                <motion.span
                  layoutId="world-map-mode-pill"
                  transition={{type: 'spring', stiffness: 500, damping: 38}}
                  className="absolute inset-0 rounded-md bg-surface shadow-2xs border border-outline-variant/50"
                  aria-hidden="true"
                />
              )}
              <Flame
                size={14}
                className={`relative z-10 ${activeTab === 'heat' ? 'text-tertiary' : ''}`}
              />
              <span className="relative z-10">Heat Map</span>
            </button>
          </div>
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
        colorTheme="teal"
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

      {/* Map filters and control panel */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 mb-4">
        <div className="md:col-span-7 relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-on-surface-variant w-4.5 h-4.5 z-10 pointer-events-none" />
          <Input
            type="text"
            placeholder="Search setting place, book title or writer name..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full bg-surface-container-low border border-outline-variant/70 rounded-lg pl-11 pr-4 py-2 text-sm h-10 focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition"
            id="map-places-search"
          />
        </div>

        <div className="md:col-span-5 flex gap-2">
          <Select
            value={selectedGenre}
            onValueChange={val => setSelectedGenre(val)}
          >
            <SelectTrigger
              id="map-genre-filter"
              className="w-full bg-surface-container-low border border-outline-variant/70 rounded-lg px-3.5 py-2 text-sm h-10 focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition"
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

      {/* Primary Interactive Map Area */}
      <div
        {...getTabPanelAriaProps(WORLD_MAP_MODE_TAB_PREFIX, activeTab)}
        className="relative grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
      >
        <WorldMapCanvas
          isBooksLoading={isBooksLoading}
          hasMapsApiKey={hasMapsApiKey && isOnline}
          googleMapsKey={googleMapsKey}
          filteredPins={filteredPins}
          scaleClusters={scaleClusters}
          selectedSinglePin={selectedSinglePin}
          activeTab={activeTab}
          zoom={zoom}
          center={center}
          showApiSetupModal={showApiSetupModal}
          onSetShowApiSetupModal={setShowApiSetupModal}
          onZoomChanged={setZoom}
          onCenterChanged={setCenter}
          onClusterClick={handleClusterClick}
          onFallbackPinClick={handleFallbackPinClick}
          onMapClick={handleMapClick}
        />

        <WorldMapInspector
          selectedCluster={selectedCluster}
          selectedSinglePin={selectedSinglePin}
          nonEarthBooks={nonEarthBooks}
          isNonEarthExpanded={isNonEarthExpanded}
          onToggleNonEarthExpanded={() =>
            setIsNonEarthExpanded(!isNonEarthExpanded)
          }
          onClearSelection={() => {
            setSelectedCluster(null);
            setSelectedSinglePin(null);
          }}
          onNavigateToBook={(bookId, bookLibId) => {
            const targetLibId = bookLibId || libraryId;
            if (targetLibId) {
              void navigate(`/library/${targetLibId}/book/${bookId}`);
            }
          }}
        />
      </div>
    </div>
  );
}
