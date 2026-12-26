import {useState, useMemo, useCallback, useEffect, useRef} from 'react';
import {useParams, useSearchParams} from 'react-router-dom';
import {BookOpen, Waves} from 'lucide-react';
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
import {
  VisualizerPerspectiveNav,
  VisualizerWorkspaceLayout,
} from '../components/visualizer/VisualizerWorkspaceLayout';
import {BookLoader} from '../components/ui/loader';
import {type Book} from '../types';
import {
  PRESETS,
  TIMELINE_PRESET_PANEL_ID,
  TIMELINE_PRESET_TAB_PREFIX,
  formatYear,
  TimelinePresetControls,
  TimelineScrubber,
} from './timeline/TimelineControls';
import {getTabPanelAriaProps} from '../lib/tablistA11y';
import {computeRiverGeometry} from './timeline/TimelineEraMarker';
import {
  TimelineInspectorRail,
  TimelineNonHistoricalAnnex,
} from './timeline/TimelineBookList';
import {
  partitionHistoricalBooks,
  buildTimelineClusters,
  computeChronologicalGaps,
  computeTimelineStats,
  filterTimelineBooks,
  parsePublicationYear,
  type TimelineMode,
  type TimelineStatusFilter,
} from './timeline/timelineMath';
import {TimelineRiverCanvas} from './timeline/TimelineRiverCanvas';

export {formatYear};

const VALID_PRESETS = new Set(PRESETS.map(p => p.id));
const VALID_STATUSES = new Set<TimelineStatusFilter>([
  'all',
  'reading',
  'finished',
  'want_to_read',
  'unread',
]);

function parseZoomParam(raw: string | null): 1 | 5 | 20 {
  if (raw === '5') {
    return 5;
  }
  if (raw === '20') {
    return 20;
  }
  return 1;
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
  const [zoomLevel, setZoomLevel] = useState<1 | 5 | 20>(() =>
    parseZoomParam(searchParams.get('zoom')),
  );
  const [selectedPreset, setSelectedPreset] = useState<string>(() => {
    const raw = searchParams.get('preset');
    return raw && VALID_PRESETS.has(raw) ? raw : 'all';
  });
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
  const [activeSpanArcId, setActiveSpanArcId] = useState<string | null>(null);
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
  const [stageWidth, setStageWidth] = useState<number>(780);

  const stageContainerRef = useRef<HTMLDivElement | null>(null);

  // Sync timeline filters and active era to URL search params cleanly
  useEffect(() => {
    const nextMode = mode === 'setting' ? null : mode;
    const nextPreset = selectedPreset === 'all' ? null : selectedPreset;
    const nextZoom = zoomLevel === 1 ? null : String(zoomLevel);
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
    zoomLevel,
    selectedClusterKey,
    statusFilter,
    searchQuery,
    searchParams,
    setSearchParams,
  ]);

  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) {
      return;
    }

    const updateWidth = () => {
      if (el.clientWidth && el.clientWidth > 200) {
        setStageWidth(prev =>
          Math.abs(prev - el.clientWidth) < 2 ? prev : el.clientWidth,
        );
      }
    };
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateWidth);
      observer.observe(el);
      return () => observer.disconnect();
    }
    return undefined;
  }, [books.length, mode]);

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
    successToastMessage: 'Historical temporal analysis complete!',
    errorToastMessage: 'Analysis backfill failed',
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

  const handlePresetSelect = (presetId: string) => {
    setSelectedPreset(presetId);
    setSelectedClusterKey(null);
    setActiveSpanArcId(null);
    const preset = PRESETS.find(p => p.id === presetId);
    if (preset) {
      setZoomLevel(preset.zoom);
    }
  };

  const handleModeChange = (nextMode: TimelineMode) => {
    setMode(nextMode);
    setSelectedClusterKey(null);
    setActiveSpanArcId(null);
    if (nextMode === 'published' && zoomLevel === 1) {
      setZoomLevel(20);
    }
  };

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
      buildTimelineClusters(historicalBooks, zoomLevel, selectedPreset, mode),
    [historicalBooks, zoomLevel, selectedPreset, mode],
  );

  const chronologicalGaps = useMemo(
    () => computeChronologicalGaps(clusters, zoomLevel),
    [clusters, zoomLevel],
  );

  const timelineStats = useMemo(
    () => computeTimelineStats(clusters),
    [clusters],
  );

  const riverGeometry = useMemo(
    () => computeRiverGeometry(clusters, stageWidth),
    [clusters, stageWidth],
  );

  const selectedCluster = useMemo(() => {
    if (selectedClusterKey === null) {
      return null;
    }
    return clusters.find(c => c.key === selectedClusterKey) || null;
  }, [clusters, selectedClusterKey]);

  const handleJumpToCluster = useCallback((clusterKey: number) => {
    setSelectedClusterKey(clusterKey);
    const el = document.getElementById(`river-dock-${clusterKey}`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({behavior: 'smooth', block: 'center'});
    }
  }, []);

  const handleSelectSpanArc = useCallback(
    (arcId: string, clusterKey: number) => {
      setActiveSpanArcId(arcId);
      handleJumpToCluster(clusterKey);
    },
    [handleJumpToCluster],
  );

  const maxClusterCount = useMemo(() => {
    if (clusters.length === 0) {
      return 1;
    }
    return Math.max(1, ...clusters.map(c => c.books.length));
  }, [clusters]);

  const hasActiveFilter = Boolean(searchQuery.trim() || statusFilter !== 'all');

  return (
    <div className="layout-page-content" id="timeline-layout">
      {/* 1. Cartographic Header & Cross-Visualizer Navigation */}
      <div className="layout-header border-none flex flex-col lg:flex-row lg:justify-between lg:items-start gap-4 pb-2">
        <div>
          <BackToLibrary
            libraryId={libraryId}
            label={isReadingMode ? 'Back to Reading Room' : 'Back to Library'}
            className="mb-2"
          />
          <h1 className="layout-header-title text-balance">
            Historical Timeline
          </h1>
          <p className="layout-header-subtitle max-w-2xl">
            {isReadingMode
              ? 'Follow your reading life through history—from ancient eras to the modern day—along a winding river of time.'
              : 'Follow your books through history—from ancient eras to the modern day—along a winding river of time.'}
          </p>

          {/* Unboxed Archival Metrics Strip (Zero-Pill Discipline) */}
          {!isBooksLoading && timelineStats.totalHistorical > 0 && (
            <div className="mt-4 pt-3 border-t border-outline-variant/40 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-on-surface-variant font-sans">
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
                Earliest:{' '}
                <strong className="font-mono tabular-nums text-on-surface font-semibold">
                  {timelineStats.earliestYear !== null
                    ? formatYear(timelineStats.earliestYear)
                    : '—'}
                </strong>
              </span>
              <span aria-hidden="true" className="text-outline-variant">
                ·
              </span>
              <span>
                Latest:{' '}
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
                {clusters.length === 1 ? 'Epoch Bend' : 'Epoch Bends'}
              </span>
              {timelineStats.totalSpanning > 0 && (
                <>
                  <span aria-hidden="true" className="text-outline-variant">
                    ·
                  </span>
                  <span>
                    <strong className="font-mono tabular-nums text-primary font-semibold">
                      {timelineStats.totalSpanning}
                    </strong>{' '}
                    Multi-Era Span{' '}
                    {timelineStats.totalSpanning === 1 ? 'Arc' : 'Arcs'}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <VisualizerPerspectiveNav
            activeVisualizer="timeline"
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

      {/* 2-State Action CTA / Live Progress Banner (Story Setting Era enrichment) */}
      <BulkEnrichmentBanner
        isBackfilling={isBackfilling}
        completed={backfillProgress.completed}
        failed={backfillProgress.failed}
        total={backfillProgress.total}
        activeWave={activeWave}
        title="Scanning Literary Chronologies"
        description="Mapping historical eras..."
        colorTheme="indigo"
        className="ml-1 mb-5"
        inFlightCount={inFlightCount}
        missingCount={
          isBooksLoading ? 0 : temporalQueueSummary.totalMissingCount
        }
        missingLabel="historical eras"
        ctaButtonLabel="Map Historical Eras"
        canEdit={effectiveCanEditEnrichment}
        hasAiPlan={hasAiPlan}
        requiresAiPlan={true}
        isOnline={isOnline}
        onStartEnrichment={handleStartEnrichment}
        onCancel={() => void cancelEnrichment()}
      />

      {/* Unified Mode, Preset, Scale, Search & Reading Status Toolbar */}
      <TimelinePresetControls
        mode={mode}
        selectedPreset={selectedPreset}
        zoomLevel={zoomLevel}
        searchQuery={searchQuery}
        statusFilter={statusFilter}
        onModeChange={handleModeChange}
        onPresetSelect={handlePresetSelect}
        onZoomChange={z => {
          setZoomLevel(z);
          setSelectedClusterKey(null);
          setActiveSpanArcId(null);
        }}
        onSearchChange={setSearchQuery}
        onStatusFilterChange={setStatusFilter}
      />

      {/* 2. Interactive Century Scrubber & Hydrographic Minimap Bar */}
      {!isBooksLoading && (
        <TimelineScrubber
          clusters={clusters}
          selectedClusterKey={selectedClusterKey}
          hoveredClusterKey={hoveredClusterKey}
          maxClusterCount={maxClusterCount}
          onJumpToCluster={handleJumpToCluster}
          onHoverCluster={setHoveredClusterKey}
        />
      )}

      {/* 3. Stable Non-Thrashing Workspace Split (River Stage + Persistent Curatorial Rail / Mobile Sheet) */}
      <div
        {...getTabPanelAriaProps(
          TIMELINE_PRESET_TAB_PREFIX,
          selectedPreset,
          TIMELINE_PRESET_PANEL_ID,
        )}
      >
        <VisualizerWorkspaceLayout
          desktopRailMode="persistent-rail"
          inspectorOpen={Boolean(selectedCluster)}
          onInspectorOpenChange={open => {
            if (!open) {
              setSelectedClusterKey(null);
              setActiveSpanArcId(null);
            }
          }}
          mobileSheet={true}
          mobileSheetTitle={selectedCluster?.label ?? 'Epoch Books'}
          mobileSheetDescription={
            selectedCluster
              ? `${selectedCluster.books.length} ${selectedCluster.books.length === 1 ? 'book' : 'books'} in ${selectedCluster.label}`
              : 'Inspect books in this historical epoch.'
          }
          mobileSheetAriaLabel={
            selectedCluster
              ? `Epoch books: ${selectedCluster.label}`
              : undefined
          }
          stage={
            <div className="bg-surface-container-lowest rounded-3xl p-3 sm:p-8 border border-outline-variant/40 min-h-[540px] relative overflow-hidden">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-25"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, color-mix(in srgb, var(--color-outline-variant) 26%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in srgb, var(--color-outline-variant) 26%, transparent) 1px, transparent 1px)',
                  backgroundSize: '72px 72px',
                }}
              />

              {isBooksLoading ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-8 bg-background/60 rounded-3xl z-20">
                  <BookLoader size="lg" className="mb-4" />
                  <p className="text-on-surface-variant text-sm font-medium">
                    Charting chronological river bends...
                  </p>
                </div>
              ) : (
                <div className="relative z-10">
                  {clusters.length > 0 ? (
                    <div className="relative w-full">
                      <div className="flex items-center justify-between text-xs font-mono tabular-nums text-on-surface-variant pb-4 mb-2 border-b border-outline-variant/30">
                        <span className="inline-flex items-center gap-1.5">
                          <Waves className="w-3.5 h-3.5 text-atlas" />
                          <span>
                            EARLIEST · {formatYear(clusters[0].minYear)}
                          </span>
                        </span>
                        <span className="hidden sm:inline">
                          {mode === 'published'
                            ? 'PUBLICATION CHRONOLOGY'
                            : 'HISTORICAL ERAS & SPANS'}
                        </span>
                        <span>
                          SCALE ·{' '}
                          {zoomLevel === 1
                            ? '500 YR / BEND'
                            : zoomLevel === 5
                              ? '100 YR / BEND'
                              : '10 YR / BEND'}
                        </span>
                      </div>

                      <TimelineRiverCanvas
                        clusters={clusters}
                        riverGeometry={riverGeometry}
                        chronologicalGaps={chronologicalGaps}
                        selectedClusterKey={selectedClusterKey}
                        hoveredClusterKey={hoveredClusterKey}
                        activeSpanArcId={activeSpanArcId}
                        onSelectCluster={key => {
                          setSelectedClusterKey(key);
                          setActiveSpanArcId(null);
                        }}
                        onHoverCluster={setHoveredClusterKey}
                        onSelectSpanArc={handleSelectSpanArc}
                        stageContainerRef={stageContainerRef}
                      />

                      <div className="flex items-center justify-between text-xs font-mono tabular-nums text-on-surface-variant pt-4 mt-2 border-t border-outline-variant/30">
                        <span className="inline-flex items-center gap-1.5">
                          <Waves className="w-3.5 h-3.5 text-atlas" />
                          <span>
                            LATEST ·{' '}
                            {formatYear(
                              clusters[clusters.length - 1]?.maxYear ?? 2025,
                            )}
                          </span>
                        </span>
                        <span>
                          {timelineStats.totalHistorical}{' '}
                          {timelineStats.totalHistorical === 1
                            ? 'BOOK'
                            : 'BOOKS'}{' '}
                          CHARTED
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center py-24 text-center">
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
                          ? 'Try clearing your search term or switching the reading status filter.'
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
                      {mode === 'setting' &&
                        !hasActiveFilter &&
                        selectedPreset === 'all' &&
                        publishableCount > 0 && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleModeChange('published')}
                            className="mt-4 gap-1.5 rounded-lg"
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                            <span>
                              Explore by Publication Year ({publishableCount})
                            </span>
                          </Button>
                        )}
                    </div>
                  )}
                </div>
              )}
            </div>
          }
          inspector={
            <TimelineInspectorRail
              libraryId={libraryId}
              mode={mode}
              selectedCluster={selectedCluster}
              clusters={clusters}
              spanArcs={riverGeometry.spanArcs}
              activeSpanArcId={activeSpanArcId}
              onClose={() => {
                setSelectedClusterKey(null);
                setActiveSpanArcId(null);
              }}
              onJumpToCluster={handleJumpToCluster}
              onSelectSpanArc={handleSelectSpanArc}
            />
          }
        />
      </div>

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
