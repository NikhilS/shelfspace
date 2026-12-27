import {useState, useMemo, useCallback, useEffect, useRef} from 'react';
import {useParams, useSearchParams} from 'react-router-dom';
import {BookOpen, SlidersHorizontal} from 'lucide-react';
import {ChronicleSundialIllustration} from '../components/ui/empty-state-illustrations';
import {Button} from '../components/ui/button';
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
import {VisualizerWorkspaceLayout} from '../components/visualizer/VisualizerWorkspaceLayout';
import {BookLoader} from '../components/ui/loader';
import {getTabPanelAriaProps} from '../lib/tablistA11y';
import {type Book} from '../types';
import {
  PRESETS,
  TIMELINE_PRESET_PANEL_ID,
  TIMELINE_PRESET_TAB_PREFIX,
  formatYear,
  TimelinePresetControls,
  TimelineScrubber,
  type TimelineFocusPreset,
  type TimelineGroupingScale,
} from './timeline/TimelineControls';
import {
  TimelineInspectorRail,
  TimelineNonHistoricalAnnex,
} from './timeline/TimelineBookList';
import {
  partitionHistoricalBooks,
  buildAdaptiveValleyClusters,
  computeTimelineStats,
  filterTimelineBooks,
  parsePublicationYear,
  type TimelineMode,
  type TimelineStatusFilter,
} from './timeline/timelineMath';
import {buildValleyGeometry} from './timeline/valleyGeometryBuilder';
import {
  TimelineValleyStage,
  type ValleyNavigationRequest,
} from './timeline/TimelineValleyStage';
import {type ValleyCameraSnapshot} from './timeline/valleyTypes';

export {formatYear};

const VALID_PRESETS = new Set<string>(PRESETS.map(p => p.id));
const VALID_STATUSES = new Set<TimelineStatusFilter>([
  'all',
  'reading',
  'finished',
  'want_to_read',
  'unread',
]);

function parseGroupingParam(raw: string | null): TimelineGroupingScale {
  if (raw === '1') {
    return '1';
  }
  if (raw === '5') {
    return '5';
  }
  if (raw === '20') {
    return '20';
  }
  return 'adaptive';
}

export function TimelineView() {
  const {id: libraryId} = useParams<{id: string}>();
  const [searchParams, setSearchParams] = useSearchParams();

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

  const [mode, setMode] = useState<TimelineMode>(() =>
    searchParams.get('mode') === 'published' ? 'published' : 'setting',
  );
  const [groupingScale, setGroupingScale] = useState<TimelineGroupingScale>(
    () => parseGroupingParam(searchParams.get('zoom')),
  );
  const [selectedPreset, setSelectedPreset] = useState<TimelineFocusPreset>(
    () => {
      const raw = searchParams.get('preset');
      return raw && VALID_PRESETS.has(raw)
        ? (raw as TimelineFocusPreset)
        : 'all';
    },
  );
  const [selectedClusterKey, setSelectedClusterKey] = useState<number | null>(
    () => {
      const raw = searchParams.get('era');
      if (raw === null || raw === '') {
        return null;
      }
      const parsed = Number(raw);
      return Number.isFinite(parsed) ? parsed : null;
    },
  );
  const [hoveredClusterKey, setHoveredClusterKey] = useState<number | null>(
    null,
  );
  const [highlightedBookId, setHighlightedBookId] = useState<string | null>(
    null,
  );
  const [activeSpanBridgeId, setActiveSpanBridgeId] = useState<string | null>(
    null,
  );
  const [isMobileDirectoryOpen, setIsMobileDirectoryOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState(
    () => searchParams.get('q') ?? '',
  );
  const [statusFilter, setStatusFilter] = useState<TimelineStatusFilter>(() => {
    const raw = searchParams.get('status');
    return raw && VALID_STATUSES.has(raw as TimelineStatusFilter)
      ? (raw as TimelineStatusFilter)
      : 'all';
  });
  const [isNonHistoricalCollapsed, setIsNonHistoricalCollapsed] =
    useState(true);
  const [artSeed, setArtSeed] = useState<number>(() =>
    Math.floor(Math.random() * 100000),
  );
  const [shuffleCount, setShuffleCount] = useState<number>(0);
  const [cameraSnapshot, setCameraSnapshot] = useState<ValleyCameraSnapshot>({
    s: 0.1,
    panX: 0,
    zoom: 1,
    focalYear: null,
    focalEraKey: null,
  });
  const [navigationRequest, setNavigationRequest] =
    useState<ValleyNavigationRequest | null>(null);
  const navNonceRef = useRef(0);

  // Sync timeline filters and active era to URL search params cleanly
  useEffect(() => {
    const nextMode = mode === 'setting' ? null : mode;
    const nextPreset = selectedPreset === 'all' ? null : selectedPreset;
    const nextZoom = groupingScale === 'adaptive' ? null : groupingScale;
    const nextEra =
      selectedClusterKey !== null ? String(selectedClusterKey) : null;
    const nextStatus = statusFilter === 'all' ? null : statusFilter;
    const nextQ = searchQuery.trim() ? searchQuery.trim() : null;

    if (
      searchParams.get('mode') === nextMode &&
      searchParams.get('preset') === nextPreset &&
      searchParams.get('zoom') === nextZoom &&
      searchParams.get('era') === nextEra &&
      searchParams.get('status') === nextStatus &&
      searchParams.get('q') === nextQ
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
    apply('mode', nextMode);
    apply('preset', nextPreset);
    apply('zoom', nextZoom);
    apply('era', nextEra);
    apply('status', nextStatus);
    apply('q', nextQ);
    setSearchParams(updated, {replace: true});
  }, [
    mode,
    selectedPreset,
    groupingScale,
    selectedClusterKey,
    statusFilter,
    searchQuery,
    searchParams,
    setSearchParams,
  ]);

  const filterTemporalPredicate = useCallback(
    (b: Book) => !b.temporalMetadata,
    [],
  );

  const temporalQueueSummary = useMemo(
    () =>
      buildEnrichmentLibraryQueue({
        books,
        isReadingMode,
        libraryId,
        canEdit,
        canonicalType: 'temporal',
        filterPredicate: filterTemporalPredicate,
      }),
    [books, isReadingMode, libraryId, canEdit, filterTemporalPredicate],
  );

  const isDrainingQueue = drainQueue.length > 0;
  const targetEnrichmentLibId = libraryId
    ? libraryId
    : drainQueue[0] || temporalQueueSummary.librariesQueue[0]?.libraryId;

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
    ? temporalQueueSummary.hasEnrichableBooks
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
    providerKey: 'temporal',
    metadataField: 'temporal',
    filterPredicate: filterTemporalPredicate,
    autoTrigger: isDrainingQueue,
    autoReattach: true,
    canEdit: Boolean(effectiveCanEditEnrichment && hasAiPlan),
    successToastMessage: 'Historical timeline mapping complete!',
    errorToastMessage: 'Historical mapping failed',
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
    const libIds = temporalQueueSummary.librariesQueue.map(
      entry => entry.libraryId,
    );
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
    temporalQueueSummary.librariesQueue,
    targetEnrichmentLibId,
    triggerBackfill,
  ]);

  const handlePresetSelect = useCallback((presetId: string) => {
    const resolved: TimelineFocusPreset = VALID_PRESETS.has(presetId)
      ? (presetId as TimelineFocusPreset)
      : 'all';
    setSelectedPreset(resolved);
    setSelectedClusterKey(null);
    setHighlightedBookId(null);
    setActiveSpanBridgeId(null);
  }, []);

  const handleModeChange = useCallback((nextMode: TimelineMode) => {
    setMode(nextMode);
    setSelectedClusterKey(null);
    setHighlightedBookId(null);
    setActiveSpanBridgeId(null);
  }, []);

  const publishableCount = useMemo(
    () =>
      books.filter(b => parsePublicationYear(b.publishedDate) !== null).length,
    [books],
  );

  const filteredBooks = useMemo(
    () => filterTimelineBooks(books, searchQuery, statusFilter),
    [books, searchQuery, statusFilter],
  );

  const {historicalBooks, nonHistoricalBooks} = useMemo(
    () => partitionHistoricalBooks(filteredBooks, mode),
    [filteredBooks, mode],
  );

  const clusters = useMemo(
    () =>
      buildAdaptiveValleyClusters(
        historicalBooks,
        selectedPreset,
        mode,
        groupingScale,
      ),
    [historicalBooks, selectedPreset, mode, groupingScale],
  );

  const timelineStats = useMemo(
    () => computeTimelineStats(clusters),
    [clusters],
  );

  const valleyGeometry = useMemo(
    () => buildValleyGeometry(clusters, mode, artSeed, shuffleCount === 0),
    [clusters, mode, artSeed, shuffleCount],
  );

  const selectedEraNode = useMemo(() => {
    if (selectedClusterKey === null) {
      return null;
    }
    return (
      valleyGeometry.eraNodes.find(n => n.cluster.key === selectedClusterKey) ??
      null
    );
  }, [valleyGeometry.eraNodes, selectedClusterKey]);

  const selectedCluster = selectedEraNode?.cluster ?? null;

  const focalEraNode = useMemo(() => {
    if (valleyGeometry.eraNodes.length === 0) {
      return null;
    }
    const targetKey = hoveredClusterKey ?? cameraSnapshot.focalEraKey;
    if (targetKey !== null) {
      const matched = valleyGeometry.eraNodes.find(
        n => n.cluster.key === targetKey,
      );
      if (matched) {
        return matched;
      }
    }
    return valleyGeometry.eraNodes[0];
  }, [valleyGeometry.eraNodes, hoveredClusterKey, cameraSnapshot.focalEraKey]);

  const handleSelectCluster = useCallback((clusterKey: number | null) => {
    setSelectedClusterKey(clusterKey);
    setActiveSpanBridgeId(null);
    if (clusterKey === null) {
      setHighlightedBookId(null);
    }
  }, []);

  const handleJumpToCluster = useCallback((clusterKey: number) => {
    setSelectedClusterKey(clusterKey);
    setHighlightedBookId(null);
    navNonceRef.current += 1;
    setNavigationRequest({
      type: 'era',
      clusterKey,
      nonce: navNonceRef.current,
    });
  }, []);

  const handleScrubProgress = useCallback(
    (progress: number, immediate = false) => {
      navNonceRef.current += 1;
      setNavigationRequest({
        type: 'progress',
        progress,
        immediate,
        nonce: navNonceRef.current,
      });
    },
    [],
  );

  const handleSelectSpanBridge = useCallback(
    (bridgeId: string, clusterKey: number) => {
      setActiveSpanBridgeId(bridgeId);
      handleJumpToCluster(clusterKey);
    },
    [handleJumpToCluster],
  );

  const handleSelectBook = useCallback((bookId: string, clusterKey: number) => {
    setSelectedClusterKey(clusterKey);
    setHighlightedBookId(bookId);
    setActiveSpanBridgeId(null);
  }, []);

  const hasActiveFilter = Boolean(
    searchQuery.trim() ||
    statusFilter !== 'all' ||
    selectedPreset !== 'all' ||
    mode !== 'setting' ||
    groupingScale !== 'adaptive',
  );
  const missingTemporalCount = isBooksLoading
    ? 0
    : temporalQueueSummary.totalMissingCount;
  const inspectorSheetOpen = Boolean(selectedCluster || isMobileDirectoryOpen);

  const handleScrollToControls = useCallback(() => {
    const el = document.getElementById('timeline-controls-section');
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({behavior: 'smooth', block: 'start'});
    }
  }, []);

  const handleClearFilters = useCallback(() => {
    setSearchQuery('');
    setStatusFilter('all');
    setSelectedPreset('all');
    setGroupingScale('adaptive');
    setMode('setting');
    setSelectedClusterKey(null);
    setHighlightedBookId(null);
    setActiveSpanBridgeId(null);
  }, []);

  return (
    <div
      className="flex-1 min-w-0 w-full max-w-[1600px] mx-auto px-3 sm:px-5 lg:px-6 pt-3 sm:pt-4 pb-10"
      id="timeline-layout"
    >
      {/* 1. Ultra-Compact Single-Strip Header so the Chronicle River Leads Immediately Above the Fold */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
          <BackToLibrary
            libraryId={libraryId}
            label={isReadingMode ? 'Back to Reading Room' : 'Back to Library'}
            className="mb-0"
          />
          <span
            aria-hidden="true"
            className="text-outline-variant hidden sm:inline"
          >
            ·
          </span>
          <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight text-on-surface leading-tight text-balance">
            Historical Timeline
          </h1>
          <span className="sr-only">
            {isReadingMode
              ? 'Follow your reading life through history—scroll south from ancient headwaters to the modern day along an illustrated chronicle river.'
              : 'Follow your books through history—scroll south from ancient headwaters to the modern day along an illustrated chronicle river.'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          {!isBooksLoading && timelineStats.totalHistorical > 0 && (
            <div className="hidden md:flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-on-surface-variant font-sans">
              <span>
                <strong className="font-mono tabular-nums text-on-surface font-semibold">
                  {timelineStats.totalHistorical}
                </strong>{' '}
                {mode === 'published' ? 'Published Books' : 'Historical Books'}
              </span>
              <span aria-hidden="true" className="text-outline-variant">
                ·
              </span>
              <span>
                <strong className="font-mono tabular-nums text-on-surface font-semibold">
                  {timelineStats.earliestYear !== null
                    ? formatYear(timelineStats.earliestYear)
                    : '—'}
                </strong>{' '}
                →{' '}
                <strong className="font-mono tabular-nums text-on-surface font-semibold">
                  {timelineStats.latestYear !== null
                    ? formatYear(timelineStats.latestYear)
                    : '—'}
                </strong>
              </span>
              <span aria-hidden="true" className="text-outline-variant">
                ·
              </span>
              <span>
                <strong className="font-mono tabular-nums text-on-surface font-semibold">
                  {clusters.length}
                </strong>{' '}
                {clusters.length === 1 ? 'Era' : 'Eras'}
              </span>
            </div>
          )}

          {isReadingMode && (
            <ReadingScopeToggle
              readAndReadingCount={readAndReadingCount}
              wantToReadCount={wantToReadCount}
              includeWantToRead={includeWantToRead}
              onToggleWantToRead={setIncludeWantToRead}
            />
          )}

          <button
            type="button"
            onClick={handleScrollToControls}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-sans font-medium transition-colors cursor-pointer ${
              hasActiveFilter || isBackfilling
                ? 'bg-surface-container border-tertiary/60 text-tertiary font-semibold'
                : 'bg-surface border-outline-variant/60 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {isBackfilling
                ? 'Mapping…'
                : missingTemporalCount > 0 && !hasActiveFilter
                  ? `Filters · ${missingTemporalCount} unmapped`
                  : 'Filters'}
            </span>
          </button>
        </div>
      </div>

      {/* 2. Pinned Valley Profile Scrubber + Vertical Scroll Chronicle River Workspace (Hero Focus) */}
      <div
        {...getTabPanelAriaProps(
          TIMELINE_PRESET_TAB_PREFIX,
          selectedPreset,
          TIMELINE_PRESET_PANEL_ID,
        )}
      >
        {!isBooksLoading && clusters.length > 0 && (
          <TimelineScrubber
            eraNodes={valleyGeometry.eraNodes}
            selectedClusterKey={selectedClusterKey}
            focalEraKey={cameraSnapshot.focalEraKey}
            hoveredClusterKey={hoveredClusterKey}
            cameraProgress={cameraSnapshot.s}
            cameraZoom={cameraSnapshot.zoom}
            onJumpToCluster={handleJumpToCluster}
            onScrubProgress={handleScrubProgress}
            onHoverCluster={setHoveredClusterKey}
          />
        )}

        <VisualizerWorkspaceLayout
          desktopRailMode="persistent-rail"
          railClassName="lg:sticky lg:top-[176px]"
          inspectorOpen={inspectorSheetOpen}
          onInspectorOpenChange={open => {
            if (!open) {
              setSelectedClusterKey(null);
              setHighlightedBookId(null);
              setActiveSpanBridgeId(null);
              setIsMobileDirectoryOpen(false);
            }
          }}
          mobileSheet={true}
          mobileSheetTitle={selectedCluster?.label ?? 'Chronicle Directory'}
          mobileSheetDescription={
            selectedCluster
              ? `${selectedCluster.books.length} ${selectedCluster.books.length === 1 ? 'book' : 'books'} in ${selectedCluster.label}`
              : 'Browse historical eras and multi-era journeys.'
          }
          mobileSheetAriaLabel={
            selectedCluster
              ? `Epoch books: ${selectedCluster.label}`
              : 'Chronicle overview'
          }
          stage={
            isBooksLoading ? (
              <div className="bento-card min-h-[480px] flex flex-col items-center justify-center p-8">
                <BookLoader size="lg" className="mb-4" />
                <p className="text-on-surface-variant text-sm font-medium">
                  Charting your river of history...
                </p>
              </div>
            ) : clusters.length > 0 ? (
              <TimelineValleyStage
                geometry={valleyGeometry}
                totalBooks={timelineStats.totalHistorical}
                modeLabel={
                  mode === 'published'
                    ? 'Publication Chronology'
                    : 'Historical Eras & Spans'
                }
                selectedClusterKey={selectedClusterKey}
                hoveredClusterKey={hoveredClusterKey}
                highlightedBookId={highlightedBookId}
                activeSpanBridgeId={activeSpanBridgeId}
                navigationRequest={navigationRequest}
                onSelectCluster={handleSelectCluster}
                onHoverCluster={setHoveredClusterKey}
                onSelectBook={handleSelectBook}
                onShuffleArt={() => {
                  setArtSeed(prev => prev + 1);
                  setShuffleCount(prev => prev + 1);
                }}
                onOpenMobileDirectory={() => setIsMobileDirectoryOpen(true)}
                onCameraSnapshotChange={setCameraSnapshot}
              />
            ) : (
              <div className="bg-surface-container-lowest rounded-3xl border border-outline-variant/40 flex flex-col items-center justify-center py-24 px-6 text-center">
                <ChronicleSundialIllustration className="mb-3" />
                <h4 className="text-base font-display font-semibold text-on-surface">
                  {hasActiveFilter
                    ? 'No Books Match Your Timeline Filters'
                    : mode === 'published'
                      ? 'No Publication Years Found'
                      : 'No Historical Eras Mapped Yet'}
                </h4>
                <p className="text-xs text-on-surface-variant max-w-sm mt-1 leading-relaxed">
                  {hasActiveFilter
                    ? 'Try clearing your search term, preset, or reading status filter.'
                    : selectedPreset === 'bce'
                      ? isReadingMode
                        ? 'No books on your reading shelf are set in the Ancient or BCE era.'
                        : 'No books in this library are set in the Ancient or BCE era.'
                      : selectedPreset === 'modern'
                        ? 'No charted books fall in 1800 CE or later under the current mode.'
                        : mode === 'published'
                          ? 'Add publication dates to your books to plot them chronologically.'
                          : isReadingMode
                            ? 'Track books set in a historical period—or switch to Publication Year view.'
                            : 'Add books set in a historical period—or switch to Publication Year view.'}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {hasActiveFilter && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleClearFilters}
                      className="rounded-lg"
                    >
                      Reset Filters
                    </Button>
                  )}
                  {mode === 'setting' &&
                    !hasActiveFilter &&
                    selectedPreset === 'all' &&
                    publishableCount > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleModeChange('published')}
                        className="gap-1.5 rounded-lg"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        <span>
                          Explore by Publication Year ({publishableCount})
                        </span>
                      </Button>
                    )}
                </div>
              </div>
            )
          }
          inspector={
            <TimelineInspectorRail
              libraryId={libraryId}
              mode={mode}
              selectedCluster={selectedCluster}
              selectedEraNode={selectedEraNode}
              focalEraNode={focalEraNode}
              highlightedBookId={highlightedBookId}
              clusters={clusters}
              spanBridges={valleyGeometry.spanBridges}
              activeSpanBridgeId={activeSpanBridgeId}
              onClose={() => {
                setSelectedClusterKey(null);
                setHighlightedBookId(null);
                setActiveSpanBridgeId(null);
                setIsMobileDirectoryOpen(false);
              }}
              onJumpToCluster={handleJumpToCluster}
              onSelectSpanBridge={handleSelectSpanBridge}
            />
          }
        />
      </div>

      {/* 3. Below-the-Visual Controls: Filters, Mode, Presets, Search & Missing-Metadata Enrichment */}
      <section
        id="timeline-controls-section"
        aria-label="Timeline filters and historical era mapping"
        className="mt-8 space-y-4 scroll-mt-24"
      >
        <TimelinePresetControls
          mode={mode}
          selectedPreset={selectedPreset}
          groupingScale={groupingScale}
          searchQuery={searchQuery}
          statusFilter={statusFilter}
          className="mb-0"
          onModeChange={handleModeChange}
          onPresetSelect={handlePresetSelect}
          onGroupingChange={nextScale => {
            setGroupingScale(nextScale);
            setSelectedClusterKey(null);
            setHighlightedBookId(null);
            setActiveSpanBridgeId(null);
          }}
          onSearchChange={setSearchQuery}
          onStatusFilterChange={setStatusFilter}
        />

        <BulkEnrichmentBanner
          isBackfilling={isBackfilling}
          completed={backfillProgress.completed}
          failed={backfillProgress.failed}
          total={backfillProgress.total}
          activeWave={activeWave}
          title="Scanning Literary Chronologies"
          description="Mapping historical eras..."
          colorTheme="indigo"
          className="mb-0"
          inFlightCount={inFlightCount}
          missingCount={missingTemporalCount}
          missingLabel="historical eras"
          ctaButtonLabel="Map Historical Eras"
          canEdit={effectiveCanEditEnrichment}
          hasAiPlan={hasAiPlan}
          requiresAiPlan={true}
          isOnline={isOnline}
          onStartEnrichment={handleStartEnrichment}
          onCancel={() => void cancelEnrichment()}
        />
      </section>

      {!isBooksLoading && (
        <TimelineNonHistoricalAnnex
          libraryId={libraryId}
          mode={mode}
          nonHistoricalBooks={nonHistoricalBooks}
          filteredNonHistorical={nonHistoricalBooks}
          isCollapsed={isNonHistoricalCollapsed}
          onToggleCollapse={() =>
            setIsNonHistoricalCollapsed(!isNonHistoricalCollapsed)
          }
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
        />
      )}
    </div>
  );
}
