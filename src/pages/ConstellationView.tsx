import {Suspense, lazy, useMemo, useState} from 'react';
import {useParams, useNavigate} from 'react-router-dom';
import {Plus} from 'lucide-react';
import {CONSTELLATION_MIN_BOOKS} from '../constants/visualizerDescriptors';
import {useConstellationData} from '../hooks/useConstellationData';
import {Button} from '../components/ui/button';
import {ConstellationSkyIllustration} from '../components/ui/empty-state-illustrations';
import {BookLoader} from '../components/ui/loader';
import {ReadingScopeToggle} from '../components/book/ReadingScopeToggle';
import {VisualizerEnrichmentCard} from '../components/visualizer/VisualizerEnrichmentCard';
import {
  VisualizerPageHeader,
  type VisualizerHeaderMetric,
} from '../components/visualizer/VisualizerPageHeader';
import {scrollToVisualizerControls} from '../components/visualizer/visualizerFilters';

const CONSTELLATION_CONTROLS_ID = 'constellation-controls-section';

const ConstellationChart = lazy(() =>
  import('./constellation/ConstellationChart').then(m => ({
    default: m.ConstellationChart,
  })),
);

export function ConstellationView() {
  const {id: libraryId} = useParams<{id: string}>();
  const navigate = useNavigate();
  const [activeFilterCount, setActiveFilterCount] = useState(0);

  const {
    loading,
    progress,
    plotData,
    clusterNames,
    clusterTheses,
    crossClusterBridges,
    handleRecluster,
    isReadingMode,
    includeWantToRead,
    setIncludeWantToRead,
    readAndReadingCount,
    wantToReadCount,
    enrichment,
    isOnline,
  } = useConstellationData(libraryId);

  const uniqueThemeCount = useMemo(() => {
    const ids = new Set<number>();
    for (const pt of plotData) {
      if (pt.clusterId >= 0) {
        ids.add(pt.clusterId);
      }
    }
    return ids.size;
  }, [plotData]);

  const showBelowChartEnrichmentBanner =
    loading || plotData.length >= CONSTELLATION_MIN_BOOKS;

  const headerMetrics = useMemo<VisualizerHeaderMetric[]>(() => {
    if (loading || plotData.length < CONSTELLATION_MIN_BOOKS) {
      return [];
    }
    return [
      {
        id: 'charted-books',
        value: plotData.length,
        label: 'Charted Books',
      },
      {
        id: 'reading-themes',
        value: uniqueThemeCount,
        label: uniqueThemeCount === 1 ? 'Reading Theme' : 'Reading Themes',
      },
      ...(crossClusterBridges.length > 0
        ? [
            {
              id: 'cross-theme-bridges',
              value: crossClusterBridges.length,
              label:
                crossClusterBridges.length === 1
                  ? 'Cross-Theme Bridge'
                  : 'Cross-Theme Bridges',
              accent: true,
            },
          ]
        : []),
    ];
  }, [loading, plotData.length, uniqueThemeCount, crossClusterBridges.length]);

  const enrichmentBanner = (
    <VisualizerEnrichmentCard
      enrichment={enrichment}
      title="Mapping Reading Themes"
      description="Connecting books with kindred themes…"
      accent="tertiary"
      className={showBelowChartEnrichmentBanner ? 'mt-4' : 'mb-3'}
      missingLabel="theme connections"
      ctaButtonLabel="Map Missing Books"
    />
  );

  return (
    <div
      className="flex-1 min-w-0 w-full max-w-[1600px] mx-auto px-3 sm:px-5 lg:px-6 pt-3 sm:pt-4 pb-10"
      id="constellation-layout"
    >
      {/* Shared Compact Single-Strip Header so the Star Chart Leads Above the Fold */}
      <VisualizerPageHeader
        libraryId={libraryId}
        isReadingMode={isReadingMode}
        title="Thematic Constellations"
        srDescription={
          isReadingMode
            ? 'An open star chart of your reading life—books with kindred themes drift into loose constellations across the sky.'
            : 'An open star chart of your library—books with kindred themes drift into loose constellations across the sky.'
        }
        metrics={headerMetrics}
        onJumpToFilters={
          !loading && plotData.length >= CONSTELLATION_MIN_BOOKS
            ? () => scrollToVisualizerControls(CONSTELLATION_CONTROLS_ID)
            : undefined
        }
        activeFilterCount={activeFilterCount}
        isBackfilling={enrichment.isBackfilling}
        missingCount={enrichment.missingCount}
        canEditEnrichment={enrichment.canEdit}
        className="mb-3"
      />

      {/* Show missing embeddings banner up front only when fewer than 3 books are charted yet */}
      {!showBelowChartEnrichmentBanner && enrichmentBanner}

      {loading ? (
        <div className="flex flex-col items-center justify-center min-h-[65vh] bg-surface-container rounded-2xl border border-outline-variant p-8">
          <BookLoader size="lg" className="mb-4" />
          <p className="text-on-surface-variant font-medium animate-pulse">
            {progress}
          </p>
        </div>
      ) : plotData.length < CONSTELLATION_MIN_BOOKS ? (
        <div className="bento-card flex flex-col items-center justify-center min-h-[58vh] p-8 sm:p-10 text-center">
          <div className="w-36 h-26 rounded-2xl bg-surface-container-low/75 border border-outline-variant/45 flex items-center justify-center mb-4">
            <ConstellationSkyIllustration className="w-30 h-22" />
          </div>
          <span className="metadata-eyebrow text-tertiary mb-1">
            Semantic Star Chart
          </span>
          <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-on-surface mb-1.5">
            A Few More Books Needed
          </h2>
          <p className="font-sans text-sm text-on-surface-variant max-w-md leading-relaxed mb-5">
            {progress}
          </p>
          <Button
            type="button"
            disabled={!isOnline}
            title={!isOnline ? 'Unavailable while offline' : undefined}
            onClick={() =>
              void navigate(
                isReadingMode || !libraryId
                  ? '/reading/add?status=want_to_read'
                  : `/library/${libraryId}/add`,
              )
            }
            className="gap-2 rounded-xl font-sans font-semibold disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            <span>{isReadingMode ? 'Track More Books' : 'Add More Books'}</span>
          </Button>
        </div>
      ) : (
        <Suspense
          fallback={
            <div className="flex flex-col items-center justify-center min-h-[65vh] bg-surface-container rounded-2xl border border-outline-variant p-8">
              <BookLoader size="lg" className="mb-4" />
              <p className="text-on-surface-variant font-medium animate-pulse">
                Charting your constellations...
              </p>
            </div>
          }
        >
          <ConstellationChart
            plotData={plotData}
            clusterNames={clusterNames}
            clusterTheses={clusterTheses}
            crossClusterBridges={crossClusterBridges}
            libraryId={libraryId}
            isReadingMode={isReadingMode}
            isOnline={isOnline}
            isRefreshing={loading}
            onRefreshMap={() => void handleRecluster()}
            controlsSectionId={CONSTELLATION_CONTROLS_ID}
            onActiveFilterCountChange={setActiveFilterCount}
            readingScopeControls={
              isReadingMode ? (
                <ReadingScopeToggle
                  readAndReadingCount={readAndReadingCount}
                  wantToReadCount={wantToReadCount}
                  includeWantToRead={includeWantToRead}
                  onToggleWantToRead={setIncludeWantToRead}
                />
              ) : undefined
            }
          />
        </Suspense>
      )}

      {/* Below-the-Fold Shared Missing-Metadata / Live Progress Card for Semantic Embeddings */}
      {showBelowChartEnrichmentBanner && enrichmentBanner}
    </div>
  );
}
