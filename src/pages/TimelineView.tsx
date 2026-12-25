import {useState, useMemo, useCallback, useEffect, useRef} from 'react';
import {useParams} from 'react-router-dom';
import {Waves} from 'lucide-react';
import {ChronicleSundialIllustration} from '@/components/ui/empty-state-illustrations';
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
import {BookLoader} from '@/components/ui/loader';
import {Book} from '../types';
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
  TimelineDesktopEpochDrawer,
  TimelineMobileEpochSheet,
  TimelineNonHistoricalAnnex,
} from './timeline/TimelineBookList';
import {
  partitionHistoricalBooks,
  buildTimelineClusters,
  computeTimelineStats,
} from './timeline/timelineMath';
import {TimelineRiverCanvas} from './timeline/TimelineRiverCanvas';

export {formatYear};

export function TimelineView() {
  const {id: libraryId} = useParams<{id: string}>();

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

  const [zoomLevel, setZoomLevel] = useState<1 | 5 | 20>(1);
  const [selectedPreset, setSelectedPreset] = useState<string>('all');
  const [selectedClusterKey, setSelectedClusterKey] = useState<number | null>(
    null,
  );
  const [hoveredClusterKey, setHoveredClusterKey] = useState<number | null>(
    null,
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [isNonHistoricalCollapsed, setIsNonHistoricalCollapsed] =
    useState(true);
  const [stageWidth, setStageWidth] = useState<number>(920);

  const stageContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) {
      return;
    }

    const updateWidth = () => {
      if (el.clientWidth && el.clientWidth > 200) {
        setStageWidth(el.clientWidth);
      }
    };
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateWidth);
      observer.observe(el);
      return () => observer.disconnect();
    }
    return undefined;
  }, [books.length]);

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
    const preset = PRESETS.find(p => p.id === presetId);
    if (preset) {
      setZoomLevel(preset.zoom);
    }
  };

  const {historicalBooks, nonHistoricalBooks} = useMemo(
    () => partitionHistoricalBooks(books),
    [books],
  );

  const clusters = useMemo(
    () => buildTimelineClusters(historicalBooks, zoomLevel, selectedPreset),
    [historicalBooks, zoomLevel, selectedPreset],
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

  const handleJumpToCluster = (clusterKey: number) => {
    setSelectedClusterKey(clusterKey);
    const el = document.getElementById(`river-dock-${clusterKey}`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({behavior: 'smooth', block: 'center'});
    }
  };

  const filteredNonHistorical = useMemo(() => {
    const query = searchQuery.toLowerCase().trim();
    if (!query) {
      return nonHistoricalBooks;
    }
    return nonHistoricalBooks.filter(
      b =>
        b.title.toLowerCase().includes(query) ||
        (b.author || '').toLowerCase().includes(query),
    );
  }, [nonHistoricalBooks, searchQuery]);

  const maxClusterCount = useMemo(() => {
    if (clusters.length === 0) {
      return 1;
    }
    return Math.max(1, ...clusters.map(c => c.books.length));
  }, [clusters]);

  return (
    <div className="layout-page-content" id="timeline-layout">
      {/* 1. Cartographic Header & Controls Bar */}
      <div className="layout-header border-none flex flex-col lg:flex-row lg:justify-between lg:items-end gap-6 pb-2">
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
                Historical Books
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

        <div className="flex flex-col items-start lg:items-end gap-2.5">
          {isReadingMode && (
            <ReadingScopeToggle
              readAndReadingCount={readAndReadingCount}
              wantToReadCount={wantToReadCount}
              includeWantToRead={includeWantToRead}
              onToggleWantToRead={setIncludeWantToRead}
            />
          )}
          <TimelinePresetControls
            selectedPreset={selectedPreset}
            zoomLevel={zoomLevel}
            onPresetSelect={handlePresetSelect}
            onZoomChange={z => {
              setZoomLevel(z);
              setSelectedClusterKey(null);
            }}
          />
        </div>
      </div>

      {/* 2-State Action CTA / Live Progress Banner */}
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

      {/* 3. Primary Interactive Meandering River Stage & Epoch Curatorial Drawer */}
      <div
        {...getTabPanelAriaProps(
          TIMELINE_PRESET_TAB_PREFIX,
          selectedPreset,
          TIMELINE_PRESET_PANEL_ID,
        )}
        className="relative grid grid-cols-1 lg:grid-cols-12 gap-8 items-start"
      >
        <div
          className={`transition-all duration-300 ${
            selectedCluster ? 'lg:col-span-8' : 'lg:col-span-12'
          }`}
        >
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
                        HISTORICAL ERAS &amp; SPANS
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
                      selectedClusterKey={selectedClusterKey}
                      hoveredClusterKey={hoveredClusterKey}
                      onSelectCluster={setSelectedClusterKey}
                      onHoverCluster={setHoveredClusterKey}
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
                        {timelineStats.totalHistorical === 1 ? 'BOOK' : 'BOOKS'}{' '}
                        CHARTED
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-24 text-center">
                    <ChronicleSundialIllustration className="mb-3" />
                    <h4 className="text-base font-serif font-semibold text-on-surface">
                      No Historical Eras Mapped Yet
                    </h4>
                    <p className="text-xs text-on-surface-variant max-w-sm mt-1 leading-relaxed">
                      {selectedPreset === 'bce'
                        ? isReadingMode
                          ? 'No books on your reading shelf are set in the Ancient or BCE era.'
                          : 'No books in this library are set in the Ancient or BCE era.'
                        : isReadingMode
                          ? 'Track books set in a historical period—or give us a moment to finish mapping your reading shelf.'
                          : 'Add books set in a historical period—or give us a moment to finish mapping this library.'}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <TimelineDesktopEpochDrawer
          libraryId={libraryId}
          selectedCluster={selectedCluster}
          onClose={() => setSelectedClusterKey(null)}
        />
      </div>

      <TimelineMobileEpochSheet
        libraryId={libraryId}
        selectedCluster={selectedCluster}
        onClose={() => setSelectedClusterKey(null)}
      />

      {!isBooksLoading && (
        <TimelineNonHistoricalAnnex
          libraryId={libraryId}
          nonHistoricalBooks={nonHistoricalBooks}
          filteredNonHistorical={filteredNonHistorical}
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
