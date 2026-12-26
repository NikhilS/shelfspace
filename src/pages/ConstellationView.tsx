import {Suspense, lazy, useMemo} from 'react';
import {useParams, useNavigate} from 'react-router-dom';
import {Plus} from 'lucide-react';
import {CONSTELLATION_MIN_BOOKS} from '../constants/visualizerDescriptors';
import {useConstellationData} from '../hooks/useConstellationData';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {Button} from '../components/ui/button';
import {ConstellationSkyIllustration} from '../components/ui/empty-state-illustrations';
import {BookLoader} from '../components/ui/loader';
import {BulkEnrichmentBanner} from '../components/import/BulkEnrichmentBanner';
import {BackToLibrary} from '../components/layout/BackToLibrary';
import {ReadingScopeToggle} from '../components/book/ReadingScopeToggle';

const ConstellationChart = lazy(() =>
  import('./constellation/ConstellationChart').then(m => ({
    default: m.ConstellationChart,
  })),
);

export function ConstellationView() {
  const {id: libraryId} = useParams<{id: string}>();
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();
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
    canEditEnrichment,
    hasAiPlan,
    missingEmbeddingsCount,
    isEmbeddingBackfilling,
    embeddingProgress,
    embeddingInFlightCount,
    embeddingActiveWave,
    handleStartEmbeddingEnrichment,
    cancelEmbeddingEnrichment,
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

  const enrichmentBanner = (
    <BulkEnrichmentBanner
      isBackfilling={isEmbeddingBackfilling}
      completed={embeddingProgress.completed}
      failed={embeddingProgress.failed}
      total={embeddingProgress.total}
      activeWave={embeddingActiveWave}
      title="Indexing Semantic Constellations"
      description="Computing thematic embeddings for your books..."
      accent="tertiary"
      className={showBelowChartEnrichmentBanner ? 'mt-4' : 'mb-3'}
      inFlightCount={embeddingInFlightCount}
      missingCount={missingEmbeddingsCount}
      missingLabel="semantic embeddings"
      ctaButtonLabel="Analyze Missing Books"
      canEdit={canEditEnrichment}
      hasAiPlan={hasAiPlan}
      requiresAiPlan={true}
      isOnline={isOnline}
      onStartEnrichment={handleStartEmbeddingEnrichment}
      onCancel={() => void cancelEmbeddingEnrichment()}
    />
  );

  return (
    <div
      className="flex-1 min-w-0 w-full max-w-[1600px] mx-auto px-3 sm:px-5 lg:px-6 pt-3 sm:pt-4 pb-10"
      id="constellation-layout"
    >
      {/* Compact Single-Strip Header so the Star Chart Dominates Above the Fold */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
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
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-on-surface leading-tight text-balance">
            Thematic Constellations
          </h1>
        </div>

        {/* Unboxed Archival Metrics Strip (Zero-Pill Discipline) */}
        {!loading && plotData.length >= CONSTELLATION_MIN_BOOKS && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-on-surface-variant font-sans">
            <span>
              <strong className="font-mono tabular-nums text-on-surface font-semibold">
                {plotData.length}
              </strong>{' '}
              Charted Books
            </span>
            <span aria-hidden="true" className="text-outline-variant">
              ·
            </span>
            <span>
              <strong className="font-mono tabular-nums text-on-surface font-semibold">
                {uniqueThemeCount}
              </strong>{' '}
              Reading {uniqueThemeCount === 1 ? 'Theme' : 'Themes'}
            </span>
            {crossClusterBridges.length > 0 && (
              <>
                <span aria-hidden="true" className="text-outline-variant">
                  ·
                </span>
                <span>
                  <strong className="font-mono tabular-nums text-tertiary font-semibold">
                    {crossClusterBridges.length}
                  </strong>{' '}
                  Cross-Theme{' '}
                  {crossClusterBridges.length === 1 ? 'Bridge' : 'Bridges'}
                </span>
              </>
            )}
          </div>
        )}
      </div>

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
        <div className="flex flex-col items-center justify-center min-h-[60vh] bg-surface-container-low rounded-2xl border border-outline-variant/50 p-8 text-center">
          <ConstellationSkyIllustration className="mb-3" />
          <h2 className="font-display text-xl font-semibold text-on-surface mb-1.5">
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
            className="gap-2 rounded-lg font-sans font-semibold disabled:opacity-50"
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

      {/* Below-the-Fold 2-State Action CTA / Live Progress Banner for Semantic Embeddings */}
      {showBelowChartEnrichmentBanner && enrichmentBanner}
    </div>
  );
}
