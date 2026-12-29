import {useState, useMemo, useCallback, useEffect, useRef} from 'react';
import {useParams, useSearchParams} from 'react-router-dom';
import {BookOpen} from 'lucide-react';
import {Button} from '../components/ui/button';
import {ChronicleSundialIllustration} from '../components/ui/empty-state-illustrations';
import {BookLoader} from '../components/ui/loader';
import {VisualizerControlsSection} from '../components/visualizer/VisualizerControlsSection';
import {VisualizerEnrichmentCard} from '../components/visualizer/VisualizerEnrichmentCard';
import {
  VisualizerPageHeader,
  type VisualizerHeaderMetric,
} from '../components/visualizer/VisualizerPageHeader';
import {VisualizerWorkspaceLayout} from '../components/visualizer/VisualizerWorkspaceLayout';
import {scrollToVisualizerControls} from '../components/visualizer/visualizerFilters';
import {
  useVisualizerData,
  type VisualizerEnrichmentConfig,
} from '../hooks/useVisualizerData';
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
} from './timeline/timelineMath';
import {buildValleyGeometry} from './timeline/valleyGeometryBuilder';
import {
  TimelineValleyStage,
  type ValleyNavigationRequest,
} from './timeline/TimelineValleyStage';
import {type ValleyCameraSnapshot} from './timeline/valleyTypes';

export {formatYear};

const VALID_PRESETS = new Set<string>(PRESETS.map(p => p.id));
const TIMELINE_CONTROLS_ID = 'timeline-controls-section';

const TEMPORAL_ENRICHMENT_CONFIG: VisualizerEnrichmentConfig = {
  canonicalType: 'temporal',
  providerKey: 'temporal',
  metadataField: 'temporal',
  filterPredicate: (b: Book) => !b.temporalMetadata,
  successToastMessage: 'Historical timeline mapping complete!',
  errorToastMessage: 'Historical mapping failed',
};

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

  // 1. Unified visualizer data, search/status filters, and temporal enrichment orchestration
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
    enrichment: TEMPORAL_ENRICHMENT_CONFIG,
  });

  // 2. Timeline-specific view & navigation state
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

  // Sync timeline-specific params functionally so common params (?q=, ?status=, ?wantToRead=) stay intact
  useEffect(() => {
    const nextMode = mode === 'setting' ? null : mode;
    const nextPreset = selectedPreset === 'all' ? null : selectedPreset;
    const nextZoom = groupingScale === 'adaptive' ? null : groupingScale;
    const nextEra =
      selectedClusterKey !== null ? String(selectedClusterKey) : null;

    if (
      searchParams.get('mode') === nextMode &&
      searchParams.get('preset') === nextPreset &&
      searchParams.get('zoom') === nextZoom &&
      searchParams.get('era') === nextEra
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
        apply('mode', nextMode);
        apply('preset', nextPreset);
        apply('zoom', nextZoom);
        apply('era', nextEra);
        return updated;
      },
      {replace: true},
    );
  }, [
    mode,
    selectedPreset,
    groupingScale,
    selectedClusterKey,
    searchParams,
    setSearchParams,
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

  const activeFilterCount =
    activeCommonFilterCount +
    (selectedPreset !== 'all' ? 1 : 0) +
    (mode !== 'setting' ? 1 : 0) +
    (groupingScale !== 'adaptive' ? 1 : 0);
  const hasActiveFilter = activeFilterCount > 0;
  const inspectorSheetOpen = Boolean(selectedCluster || isMobileDirectoryOpen);

  const handleClearFilters = useCallback(() => {
    resetCommonFilters();
    setSelectedPreset('all');
    setGroupingScale('adaptive');
    setMode('setting');
    setSelectedClusterKey(null);
    setHighlightedBookId(null);
    setActiveSpanBridgeId(null);
  }, [resetCommonFilters]);

  const headerMetrics = useMemo<VisualizerHeaderMetric[]>(() => {
    if (isBooksLoading || timelineStats.totalHistorical === 0) {
      return [];
    }
    return [
      {
        id: 'historical-books',
        value: timelineStats.totalHistorical,
        label: mode === 'published' ? 'Published Books' : 'Historical Books',
      },
      {
        id: 'year-range',
        value: `${timelineStats.earliestYear !== null ? formatYear(timelineStats.earliestYear) : '—'} → ${timelineStats.latestYear !== null ? formatYear(timelineStats.latestYear) : '—'}`,
        label: '',
      },
      {
        id: 'era-count',
        value: clusters.length,
        label: clusters.length === 1 ? 'Era' : 'Eras',
      },
    ];
  }, [isBooksLoading, timelineStats, mode, clusters.length]);

  return (
    <div
      className="flex-1 min-w-0 w-full max-w-[1600px] mx-auto px-3 sm:px-5 lg:px-6 pt-3 sm:pt-4 pb-10"
      id="timeline-layout"
    >
      {/* 1. Shared Compact Single-Strip Header so the Chronicle River Leads Above the Fold */}
      <VisualizerPageHeader
        libraryId={libraryId}
        isReadingMode={isReadingMode}
        title="Historical Timeline"
        srDescription={
          isReadingMode
            ? 'Follow your reading life through history—scroll south from ancient headwaters to the modern day along an illustrated chronicle river.'
            : 'Follow your books through history—scroll south from ancient headwaters to the modern day along an illustrated chronicle river.'
        }
        metrics={headerMetrics}
        includeWantToRead={includeWantToRead}
        onToggleWantToRead={setIncludeWantToRead}
        readAndReadingCount={readAndReadingCount}
        wantToReadCount={wantToReadCount}
        onJumpToFilters={() => scrollToVisualizerControls(TIMELINE_CONTROLS_ID)}
        activeFilterCount={activeFilterCount}
        isBackfilling={enrichment.isBackfilling}
        missingCount={enrichment.missingCount}
        canEditEnrichment={enrichment.canEdit}
      />

      {/* 2. Pinned Valley Profile Scrubber + Vertical Scroll Chronicle River Workspace */}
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
              <div className="bento-card flex flex-col items-center justify-center py-20 sm:py-24 px-6 text-center">
                <div className="w-32 h-24 rounded-2xl bg-surface-container-low/75 border border-outline-variant/45 flex items-center justify-center mb-4">
                  <ChronicleSundialIllustration className="w-28 h-20" />
                </div>
                <span className="metadata-eyebrow text-tertiary mb-1">
                  Chronological Archive
                </span>
                <h4 className="text-lg font-display font-bold tracking-tight text-on-surface">
                  {hasActiveFilter
                    ? 'No Books Match Your Timeline Filters'
                    : mode === 'published'
                      ? 'No Publication Years Found'
                      : 'No Historical Eras Mapped Yet'}
                </h4>
                <p className="text-xs sm:text-sm text-on-surface-variant max-w-sm mt-1.5 leading-relaxed">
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
                      className="rounded-xl"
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
                        className="gap-1.5 rounded-xl"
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

      {/* 3. Below-the-Visual Shared Controls Deck & Missing-Metadata Enrichment Card */}
      <VisualizerControlsSection
        id={TIMELINE_CONTROLS_ID}
        ariaLabel="Timeline filters and historical era mapping"
        className="mt-8"
      >
        <TimelinePresetControls
          mode={mode}
          selectedPreset={selectedPreset}
          groupingScale={groupingScale}
          searchQuery={searchQuery}
          statusFilter={statusFilter}
          statusCounts={statusCounts}
          activeFilterCount={activeFilterCount}
          isReadingMode={isReadingMode}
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
          onResetFilters={handleClearFilters}
        />

        <VisualizerEnrichmentCard
          enrichment={enrichment}
          title="Scanning Literary Chronologies"
          description="Mapping historical eras..."
          accent="primary"
          missingLabel="historical eras"
          ctaButtonLabel="Map Historical Eras"
        />
      </VisualizerControlsSection>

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
