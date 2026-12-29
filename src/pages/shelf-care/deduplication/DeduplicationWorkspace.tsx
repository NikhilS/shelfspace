import {
  BookCopy,
  Layers,
  Loader2,
  RefreshCw,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import {m} from 'motion/react';
import {useId, useMemo, useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {Button} from '../../../components/ui/button';
import {TidyShelfCheckIllustration} from '../../../components/ui/empty-state-illustrations';
import {SegmentedControl} from '../../../components/ui/segmented-control';
import {getTabPanelAriaProps} from '../../../lib/tablistA11y';
import type {
  BookDedupeCluster,
  DedupeBatchResolveProgressEvent,
  DedupeCluster,
  DedupeScanProgressEvent,
} from '../../../schemas/deduplication';
import {
  BookFieldCustomizeDialog,
  type BookCustomizeConfirmPayload,
} from './BookFieldCustomizeDialog';
import {DedupeClusterCard} from './DedupeClusterCard';

export type DeduplicationLens = 'all' | 'authors' | 'books';

export interface DeduplicationWorkspaceProps {
  readonly libraryId: string;
  readonly clusters: readonly DedupeCluster[];
  readonly isScanning: boolean;
  readonly scanProgress: DedupeScanProgressEvent | null;
  readonly pendingAiCount: number;
  readonly batchResolveProgress: DedupeBatchResolveProgressEvent | null;
  readonly resolvingClusterIds: ReadonlySet<string>;
  readonly processingBookIds: ReadonlySet<string>;
  readonly onRescan: () => void;
  readonly onResolveAuthor: (params: {
    clusterId: string;
    canonicalAuthor: string;
    variantAuthors: string[];
    bookIds: string[];
  }) => Promise<void>;
  readonly onResolveBook: (params: {
    clusterId: string;
    survivorBookId: string;
    duplicateBookIds: string[];
    mergedFields?: BookCustomizeConfirmPayload['mergedFields'];
  }) => Promise<void>;
  readonly onBatchResolveHighConfidence: (
    clustersToResolve: readonly DedupeCluster[],
  ) => Promise<void>;
  readonly onDismissCluster: (cluster: DedupeCluster) => Promise<void>;
  readonly onDeleteBookCopy?: (bookId: string) => Promise<void>;
}

export function DeduplicationWorkspace({
  libraryId,
  clusters,
  isScanning,
  scanProgress,
  pendingAiCount,
  batchResolveProgress,
  resolvingClusterIds,
  processingBookIds,
  onRescan,
  onResolveAuthor,
  onResolveBook,
  onBatchResolveHighConfidence,
  onDismissCluster,
  onDeleteBookCopy,
}: DeduplicationWorkspaceProps) {
  const progressLabelId = useId();
  const [searchParams, setSearchParams] = useSearchParams();
  const [customizingBookState, setCustomizingBookState] = useState<{
    cluster: BookDedupeCluster;
    selectedSurvivorId: string;
  } | null>(null);

  const rawLens = searchParams.get('lens');
  const activeLens: DeduplicationLens =
    rawLens === 'authors' || rawLens === 'books' ? rawLens : 'all';

  const setActiveLens = (lens: DeduplicationLens) => {
    setSearchParams(
      prev => {
        const next = new URLSearchParams(prev);
        if (lens === 'all') {
          next.delete('lens');
        } else {
          next.set('lens', lens);
        }
        return next;
      },
      {replace: true},
    );
  };

  const authorClusters = useMemo(
    () => clusters.filter(c => c.kind === 'author'),
    [clusters],
  );
  const bookClusters = useMemo(
    () => clusters.filter(c => c.kind === 'book'),
    [clusters],
  );

  const visibleClusters = useMemo(() => {
    if (activeLens === 'authors') {
      return authorClusters;
    }
    if (activeLens === 'books') {
      return bookClusters;
    }
    return clusters;
  }, [activeLens, authorClusters, bookClusters, clusters]);

  const highConfidenceVisible = useMemo(
    () => visibleClusters.filter(c => c.isAutoResolvable),
    [visibleClusters],
  );

  const isBatchResolving = Boolean(batchResolveProgress);
  const showProgressStrip = Boolean(
    isBatchResolving || (isScanning && (scanProgress || pendingAiCount > 0)),
  );

  const progressPercent = isBatchResolving
    ? batchResolveProgress?.percent
    : scanProgress?.percent;
  const progressCaption = isBatchResolving
    ? `${batchResolveProgress?.completedCount ?? 0} of ${batchResolveProgress?.totalCount ?? 0} resolved — ${batchResolveProgress?.currentLabel ?? 'Merging...'}`
    : pendingAiCount > 0 && clusters.length > 0
      ? `${clusters.length} certain ${clusters.length === 1 ? 'match' : 'matches'} ready below • ${scanProgress?.message || `AI verifying ${pendingAiCount} borderline matches...`}`
      : scanProgress?.message ||
        'Scanning authors, titles, and editions across your shelf...';

  return (
    <section className="bg-surface-container-low border border-outline-variant/30 rounded-2xl overflow-hidden shadow-sm flex flex-col">
      {/* Workspace Header */}
      <div className="p-4 sm:p-6 border-b border-outline-variant/30 bg-surface-container-low flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-lg sm:text-xl font-display font-semibold text-on-surface text-balance">
                Catalog Deduplication
              </h2>
              <span className="text-on-surface-variant font-sans text-xs font-semibold px-2.5 py-0.5 rounded-md bg-surface-container border border-outline-variant/30 tabular-nums">
                {clusters.length}{' '}
                {clusters.length === 1 ? 'cluster' : 'clusters'}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-on-surface-variant font-sans mt-1 text-pretty">
              Standardize author name variants and merge duplicate book editions
              in one atomic step, or mark intentional pairs to keep separate.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {highConfidenceVisible.length >= 2 && (
              <Button
                type="button"
                size="sm"
                disabled={isScanning || isBatchResolving}
                onClick={() =>
                  void onBatchResolveHighConfidence(highConfidenceVisible)
                }
                data-testid="batch-resolve-high-confidence-btn"
                className="min-h-[42px] sm:min-h-[36px] [@media(pointer:coarse)]:min-h-[44px] px-3.5 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
              >
                {isBatchResolving ? (
                  <Loader2
                    className="w-3.5 h-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>
                  Resolve High-Confidence ({highConfidenceVisible.length})
                </span>
              </Button>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isScanning || isBatchResolving}
              onClick={onRescan}
              data-testid="rescan-duplicates-btn"
              className="min-h-[42px] sm:min-h-[36px] [@media(pointer:coarse)]:min-h-[44px] px-3 border-outline-variant/60 text-on-surface hover:bg-surface-container font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Re-scan</span>
            </Button>
          </div>
        </div>

        {/* Unified Lens Switcher: All · Authors · Books */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <SegmentedControl<DeduplicationLens>
            ariaLabel="Deduplication category filter"
            tabPrefix="dedupe-lens"
            layoutId="dedupe-lens-pill"
            size="sm"
            className="w-full sm:w-auto"
            itemClassName="flex-1 sm:flex-initial px-2.5 sm:px-3.5"
            value={activeLens}
            onChange={setActiveLens}
            options={[
              {
                value: 'all',
                label: 'All',
                icon: (
                  <Layers
                    className="w-3.5 h-3.5 shrink-0 hidden xs:inline-block"
                    aria-hidden="true"
                  />
                ),
                testId: 'dedupe-lens-all',
                badge: (
                  <span className="px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums bg-surface-container-high text-on-surface-variant">
                    {clusters.length}
                  </span>
                ),
              },
              {
                value: 'authors',
                label: 'Authors',
                icon: (
                  <UserCheck
                    className="w-3.5 h-3.5 shrink-0 hidden xs:inline-block"
                    aria-hidden="true"
                  />
                ),
                testId: 'dedupe-lens-authors',
                badge: (
                  <span className="px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums bg-surface-container-high text-on-surface-variant">
                    {authorClusters.length}
                  </span>
                ),
              },
              {
                value: 'books',
                label: 'Books',
                icon: (
                  <BookCopy
                    className="w-3.5 h-3.5 shrink-0 hidden xs:inline-block"
                    aria-hidden="true"
                  />
                ),
                testId: 'dedupe-lens-books',
                badge: (
                  <span className="px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums bg-surface-container-high text-on-surface-variant">
                    {bookClusters.length}
                  </span>
                ),
              },
            ]}
          />
        </div>

        {/* Real-Time Server-to-Client Progress Strip (Hidden on <25ms Warm Cache Hits) */}
        {showProgressStrip && (
          <div
            data-testid="dedupe-live-progress-strip"
            className="rounded-xl bg-surface border border-primary/25 px-3.5 py-2.5 flex flex-col gap-1.5"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span
                id={progressLabelId}
                role="status"
                aria-live="polite"
                className="font-medium text-on-surface flex items-center gap-2 min-w-0"
              >
                <Loader2
                  className="w-3.5 h-3.5 text-primary animate-spin shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate">{progressCaption}</span>
              </span>
              {typeof progressPercent === 'number' && (
                <span className="font-mono text-[11px] text-primary font-semibold tabular-nums shrink-0">
                  {progressPercent}%
                </span>
              )}
            </div>
            <progress
              className="archival-progress-bar w-full h-1.5"
              max={100}
              value={
                typeof progressPercent === 'number'
                  ? progressPercent
                  : undefined
              }
              aria-labelledby={progressLabelId}
            />
          </div>
        )}
      </div>

      {/* Workspace Body */}
      <div {...getTabPanelAriaProps('dedupe-lens', activeLens)}>
        {isScanning && visibleClusters.length === 0 ? (
          <div
            data-testid="duplicate-scanning-state"
            className="p-10 sm:p-12 text-center flex flex-col items-center justify-center gap-3 bg-surface"
          >
            <Loader2
              className="w-7 h-7 text-primary animate-spin"
              aria-hidden="true"
            />
            <div>
              <h3 className="font-display text-base font-semibold text-on-surface">
                Checking Your Shelf Catalog...
              </h3>
              <p className="font-sans text-xs text-on-surface-variant mt-1 max-w-md">
                {progressCaption}
              </p>
            </div>
          </div>
        ) : visibleClusters.length === 0 ? (
          <div
            data-testid="dedupe-empty-state"
            className="p-10 sm:p-12 text-center flex flex-col items-center justify-center gap-2 bg-surface"
          >
            <TidyShelfCheckIllustration className="mb-1" />
            <h3 className="font-display text-lg font-semibold text-on-surface">
              {activeLens === 'authors'
                ? 'All Tidy — Author Names Look Consistent'
                : activeLens === 'books'
                  ? 'All Tidy — No Duplicate Books Found'
                  : 'All Tidy — No Duplicates Found'}
            </h3>
            <p className="font-sans text-sm text-on-surface-variant max-w-md text-pretty">
              {activeLens === 'authors'
                ? 'Every author credit in this library uses a consistent canonical spelling.'
                : activeLens === 'books'
                  ? 'Every book edition in this library looks unique.'
                  : 'Every author credit and book edition in this library looks consistent.'}
            </p>
          </div>
        ) : (
          <div className="p-3.5 sm:p-5 bg-surface-container-lowest/50 flex flex-col gap-3.5">
            {visibleClusters.map((cluster, idx) => (
              <m.div
                key={cluster.id}
                layout="position"
                initial={{opacity: 0, y: 6}}
                animate={{opacity: 1, y: 0}}
                transition={{duration: 0.18, ease: 'easeOut'}}
              >
                <DedupeClusterCard
                  cluster={cluster}
                  index={idx}
                  isResolving={
                    isBatchResolving || resolvingClusterIds.has(cluster.id)
                  }
                  processingBookIds={processingBookIds}
                  onResolveAuthor={onResolveAuthor}
                  onResolveBook={async payload => {
                    await onResolveBook(payload);
                  }}
                  onOpenBookCustomize={(bookCluster, selectedSurvivorId) =>
                    setCustomizingBookState({
                      cluster: bookCluster,
                      selectedSurvivorId,
                    })
                  }
                  onDismissCluster={onDismissCluster}
                  onDeleteBookCopy={onDeleteBookCopy}
                />
              </m.div>
            ))}
          </div>
        )}
      </div>

      <BookFieldCustomizeDialog
        libraryId={libraryId}
        cluster={customizingBookState?.cluster ?? null}
        initialSurvivorId={customizingBookState?.selectedSurvivorId}
        open={Boolean(customizingBookState)}
        onClose={() => setCustomizingBookState(null)}
        onConfirmMerge={async ({
          survivorBookId,
          duplicateBookIds,
          mergedFields,
        }) => {
          if (!customizingBookState) {
            return;
          }
          await onResolveBook({
            clusterId: customizingBookState.cluster.id,
            survivorBookId,
            duplicateBookIds,
            mergedFields,
          });
        }}
      />
    </section>
  );
}
