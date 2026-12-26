import {Link} from 'react-router-dom';
import {
  ArrowUpRight,
  Compass,
  GitCompareArrows,
  Sparkles,
  X,
} from 'lucide-react';
import type {ScatterPoint} from '../../hooks/useConstellationData';
import type {CrossClusterBridge} from '../../lib/clustering';
import {Button} from '../../components/ui/button';
import {CompactBookRow} from '../../components/ui/compact-book-row';
import {ArchivalCoverImage} from '../../components/book/ArchivalCoverImage';
import {
  type ClusterGeometry,
  type ConstellationStatusFilter,
  getClusterColor,
  getKinshipTier,
  getSharedAttributeCues,
  normalizeConstellationStatus,
} from './types';

interface ConstellationInspectorProps {
  isDark?: boolean;
  selectedStar: ScatterPoint | null;
  activeCluster: ClusterGeometry | null;
  clustersGeometry: ClusterGeometry[];
  crossClusterBridges?: CrossClusterBridge[];
  plotData: ScatterPoint[];
  clusterNames: Record<number, string>;
  starById: Map<string, {point: ScatterPoint; index: number}>;
  statusFilter?: ConstellationStatusFilter;
  statusMatchedIds?: Set<string> | null;
  libraryId?: string;
  onClearStar: () => void;
  onResetView: () => void;
  onFocusCluster: (clusterId: number) => void;
  onFocusStar: (star: ScatterPoint) => void;
}

const STATUS_DISPLAY_LABELS: Record<string, string> = {
  reading: 'Reading',
  finished: 'Finished',
  want_to_read: 'Want to Read',
  unread: 'Unread',
};

export function ConstellationInspector({
  isDark = false,
  selectedStar,
  activeCluster,
  clustersGeometry,
  crossClusterBridges = [],
  plotData,
  clusterNames,
  starById,
  statusFilter = 'all',
  statusMatchedIds = null,
  libraryId,
  onClearStar,
  onResetView,
  onFocusCluster,
  onFocusStar,
}: ConstellationInspectorProps) {
  const activeClusterBridges = activeCluster
    ? crossClusterBridges.filter(
        b =>
          b.sourceClusterId === activeCluster.clusterId ||
          b.targetClusterId === activeCluster.clusterId,
      )
    : [];

  const activeClusterIndices = activeCluster
    ? statusMatchedIds
      ? activeCluster.pointIndices.filter(idx => {
          const pt = plotData[idx];
          return Boolean(pt && statusMatchedIds.has(pt.id || pt.book.id));
        })
      : activeCluster.pointIndices
    : [];

  return (
    <aside
      aria-label="Theme and Book Inspector"
      className="w-full min-w-0 max-w-full bento-card p-4 sm:p-5 flex flex-col justify-between lg:h-[calc(100dvh-9rem)] lg:min-h-[540px] lg:max-h-[960px] lg:overflow-y-auto overflow-x-hidden custom-scrollbar"
    >
      {selectedStar ? (
        /* ===============================================================
           STATE A: Selected Book & Kindred Books
           =============================================================== */
        <div className="flex flex-col gap-4 min-w-0">
          <div className="flex items-start justify-between gap-2 border-b border-outline-variant/50 pb-3">
            <div className="min-w-0">
              <span className="metadata-eyebrow flex items-center gap-1.5">
                <Sparkles
                  className="w-3.5 h-3.5 text-tertiary shrink-0"
                  aria-hidden="true"
                />
                <span>Selected Book</span>
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onClearStar}
                className="text-xs font-sans text-on-surface-variant hover:text-on-surface px-2 py-1 rounded-md hover:bg-surface-container transition-colors cursor-pointer whitespace-nowrap"
              >
                All Themes
              </button>
              <button
                type="button"
                onClick={onResetView}
                aria-label="Clear selection"
                className="p-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Book Header & Unobstructed Archival Cover */}
          <div className="flex gap-3.5 items-start">
            <ArchivalCoverImage
              src={selectedStar.book.coverUrl}
              alt={selectedStar.book.title}
              author={selectedStar.book.author}
              publishedYear={selectedStar.book.publishedDate}
              variant="compact"
              loading="lazy"
              className="w-20 h-28 rounded-md border border-outline-variant/40 shadow-xs shrink-0"
            />

            <div className="min-w-0 flex-1">
              <h2 className="font-display text-base sm:text-lg font-bold text-on-surface leading-snug mb-1">
                {selectedStar.book.title}
              </h2>
              <p className="text-xs sm:text-sm font-sans text-on-surface-variant mb-2">
                {selectedStar.book.author || 'Unknown Author'}
              </p>

              {/* Unboxed Metadata Row (Zero-Pill Discipline) */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-sans text-on-surface-variant">
                {selectedStar.book.primaryGenre && (
                  <span>{selectedStar.book.primaryGenre}</span>
                )}
                {selectedStar.book.publishedDate && (
                  <>
                    {selectedStar.book.primaryGenre && (
                      <span aria-hidden="true">·</span>
                    )}
                    <span className="font-mono tabular-nums">
                      {selectedStar.book.publishedDate.slice(0, 4)}
                    </span>
                  </>
                )}
                {selectedStar.book.readingStatus && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {
                        STATUS_DISPLAY_LABELS[
                          normalizeConstellationStatus(
                            selectedStar.book.readingStatus,
                          )
                        ]
                      }
                    </span>
                  </>
                )}
              </div>

              {/* Parent & Transitional Reading Theme Links */}
              {selectedStar.clusterId >= 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onFocusCluster(selectedStar.clusterId)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-sans font-medium bg-surface-container hover:bg-surface-container-high text-on-surface border border-outline-variant/50 transition-colors cursor-pointer"
                  >
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{
                        backgroundColor: getClusterColor(
                          selectedStar.clusterId,
                          isDark,
                        ),
                      }}
                    />
                    <span className="truncate">
                      {clusterNames[selectedStar.clusterId] ||
                        `Theme ${selectedStar.clusterId + 1}`}
                    </span>
                  </button>

                  {(() => {
                    const secondaryClusterId = selectedStar.secondaryClusterId;
                    if (
                      typeof secondaryClusterId !== 'number' ||
                      secondaryClusterId < 0 ||
                      (selectedStar.secondaryWeight ?? 0) < 0.16
                    ) {
                      return null;
                    }
                    return (
                      <button
                        type="button"
                        onClick={() => onFocusCluster(secondaryClusterId)}
                        title="Bridge theme affinity"
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-sans font-medium bg-surface-container-low hover:bg-surface-container text-on-surface-variant hover:text-on-surface border border-outline-variant/45 transition-colors cursor-pointer"
                      >
                        <span
                          aria-hidden="true"
                          className="w-2 h-2 rounded-xs shrink-0"
                          style={{
                            backgroundColor: getClusterColor(
                              secondaryClusterId,
                              isDark,
                            ),
                          }}
                        />
                        <span className="truncate">
                          ↔{' '}
                          {clusterNames[secondaryClusterId] ||
                            `Theme ${secondaryClusterId + 1}`}
                        </span>
                      </button>
                    );
                  })()}
                </div>
              )}
            </div>
          </div>

          {selectedStar.book.synopsis && (
            <p className="text-xs font-sans text-on-surface-variant leading-relaxed line-clamp-3 border-t border-outline-variant/40 pt-3">
              {selectedStar.book.synopsis}
            </p>
          )}

          {/* Kindred Books List */}
          <div className="border-t border-outline-variant/50 pt-3">
            <div className="flex items-center justify-between mb-2.5">
              <span className="metadata-eyebrow">Kindred Books</span>
              <span className="text-[11px] font-mono tabular-nums text-on-surface-variant">
                Top {selectedStar.neighbors.length}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5">
              {selectedStar.neighbors.map(nb => {
                const nbStarEntry = starById.get(nb.bookId);
                const isCrossCluster = nb.clusterId !== selectedStar.clusterId;
                const nbColor = getClusterColor(nb.clusterId, isDark);
                const kinship = getKinshipTier(nb.similarity);
                const sharedCues = nbStarEntry
                  ? getSharedAttributeCues(
                      selectedStar.book,
                      nbStarEntry.point.book,
                    )
                  : [];

                return (
                  <button
                    key={nb.bookId}
                    type="button"
                    onClick={() => {
                      if (nbStarEntry) {
                        onFocusStar(nbStarEntry.point);
                      }
                    }}
                    className="w-full text-left p-2.5 rounded-lg bg-surface-container-low/70 hover:bg-surface-container border border-outline-variant/45 transition-colors flex items-start justify-between gap-2.5 group cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="w-2 h-2 rounded-xs shrink-0"
                          style={{backgroundColor: nbColor}}
                        />
                        <p className="text-xs font-display font-semibold text-on-surface truncate group-hover:text-tertiary transition-colors">
                          {nb.title}
                        </p>
                      </div>
                      <p className="text-[11px] font-sans text-on-surface-variant truncate pl-3.5">
                        {nb.author}
                        {isCrossCluster &&
                          nb.clusterId >= 0 &&
                          ` · ${clusterNames[nb.clusterId] || `Theme ${nb.clusterId + 1}`}`}
                      </p>
                      {sharedCues.length > 0 && (
                        <p className="text-[10px] font-sans text-on-surface-variant truncate pl-3.5 mt-0.5">
                          Shared: {sharedCues.join(' · ')}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-0.5 shrink-0">
                      <span className="font-mono tabular-nums text-xs font-semibold text-on-surface">
                        {Math.round(nb.similarity * 100)}%
                      </span>
                      <span
                        className={`text-[10px] font-sans font-semibold px-1.5 py-0.5 rounded border leading-none ${kinship.badgeClass}`}
                      >
                        {kinship.label}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {(selectedStar.book.libraryId || libraryId) && (
            <div className="pt-2 border-t border-outline-variant/40">
              <Link
                to={`/library/${selectedStar.book.libraryId || libraryId}/book/${selectedStar.book.id}`}
                className="block w-full"
              >
                <Button className="w-full rounded-lg gap-2">
                  <span>Open Book Details</span>
                  <ArrowUpRight className="w-4 h-4" />
                </Button>
              </Link>
            </div>
          )}
        </div>
      ) : activeCluster ? (
        /* ===============================================================
           STATE B: Active Reading Theme Roster
           =============================================================== */
        <div className="flex flex-col gap-4 min-w-0">
          <div className="flex items-start justify-between gap-2 border-b border-outline-variant/50 pb-3 min-w-0">
            <div className="min-w-0 flex-1">
              <span className="metadata-eyebrow flex items-center gap-1.5 mb-1">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{backgroundColor: activeCluster.color}}
                />
                <span>Reading Theme</span>
              </span>
              <h2 className="font-display text-lg font-bold text-on-surface leading-snug break-words">
                {activeCluster.name}
              </h2>
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-sans text-on-surface-variant mt-1">
                <span className="font-mono tabular-nums font-semibold text-on-surface">
                  {activeClusterIndices.length}
                  {statusMatchedIds
                    ? ` of ${activeCluster.pointIndices.length}`
                    : ''}{' '}
                  {activeClusterIndices.length === 1 ? 'book' : 'books'}
                </span>
                {activeCluster.dominantGenres.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeCluster.dominantGenres.join(' / ')}</span>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onResetView}
                className="lg:hidden text-xs font-sans font-medium text-on-surface-variant hover:text-on-surface px-2.5 py-1.5 rounded-md border border-outline-variant/50 hover:bg-surface-container transition-colors cursor-pointer whitespace-nowrap"
              >
                All Themes
              </button>
              <button
                type="button"
                onClick={onResetView}
                aria-label="Clear selected theme"
                className="hidden lg:inline-flex p-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {activeCluster.thesis && (
            <p className="font-sans text-xs text-on-surface-variant leading-relaxed break-words">
              &ldquo;{activeCluster.thesis}&rdquo;
            </p>
          )}

          {activeClusterBridges.length > 0 && (
            <div className="border-t border-outline-variant/45 pt-3 min-w-0">
              <div className="flex items-center gap-1.5 mb-2">
                <GitCompareArrows
                  className="w-3.5 h-3.5 text-tertiary shrink-0"
                  aria-hidden="true"
                />
                <span className="metadata-eyebrow">Connected Themes</span>
              </div>
              <div className="flex flex-col gap-1.5 min-w-0">
                {activeClusterBridges.slice(0, 4).map(bridge => {
                  const isSourceHere =
                    bridge.sourceClusterId === activeCluster.clusterId;
                  const ownPt =
                    plotData[
                      isSourceHere ? bridge.sourceIndex : bridge.targetIndex
                    ];
                  const otherPt =
                    plotData[
                      isSourceHere ? bridge.targetIndex : bridge.sourceIndex
                    ];
                  if (!ownPt || !otherPt) {
                    return null;
                  }
                  const otherClusterColor = getClusterColor(
                    otherPt.clusterId,
                    isDark,
                  );
                  const otherClusterName =
                    clusterNames[otherPt.clusterId] ||
                    `Theme ${otherPt.clusterId + 1}`;
                  const kinship = getKinshipTier(bridge.similarity);

                  return (
                    <button
                      key={`${bridge.sourceIndex}:${bridge.targetIndex}`}
                      type="button"
                      onClick={() => onFocusStar(otherPt)}
                      className="w-full min-w-0 overflow-hidden text-left p-2.5 rounded-lg bg-surface-container-low/70 hover:bg-surface-container border border-outline-variant/45 transition-colors flex items-start justify-between gap-2.5 group cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-display font-semibold text-on-surface leading-snug line-clamp-2 break-words group-hover:text-tertiary transition-colors">
                          {ownPt.book.title} → {otherPt.book.title}
                        </p>
                        <div className="flex items-center gap-1.5 text-[11px] font-sans text-on-surface-variant min-w-0 mt-1">
                          <span
                            aria-hidden="true"
                            className="w-2 h-2 rounded-xs shrink-0"
                            style={{backgroundColor: otherClusterColor}}
                          />
                          <span className="truncate">
                            Bridges to {otherClusterName}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-0.5 shrink-0">
                        <span className="font-mono tabular-nums text-xs font-semibold text-on-surface">
                          {Math.round(bridge.similarity * 100)}%
                        </span>
                        <span
                          className={`text-[10px] font-sans font-semibold px-1.5 py-0.5 rounded border leading-none ${kinship.badgeClass}`}
                        >
                          {kinship.label}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5 border-t border-outline-variant/45 pt-3 min-w-0">
            {activeClusterIndices.length === 0 ? (
              <p className="text-xs font-sans text-on-surface-variant py-4 text-center">
                No books in this theme match the selected status filter.
              </p>
            ) : (
              activeClusterIndices.map(idx => {
                const pt = plotData[idx];
                return (
                  <CompactBookRow
                    key={pt.id || pt.book.id}
                    title={pt.book.title}
                    author={
                      pt.book.primaryGenre
                        ? `${pt.book.author || 'Unknown'} · ${pt.book.primaryGenre}`
                        : pt.book.author
                    }
                    coverUrl={pt.book.coverUrl}
                    publishedYear={pt.book.publishedDate}
                    coverSize="xs"
                    onClick={() => onFocusStar(pt)}
                    className="p-2 bg-surface-container-low/65 hover:bg-surface-container border border-outline-variant/45"
                    trailing={
                      <Compass className="w-3.5 h-3.5 text-on-surface-variant mt-0.5" />
                    }
                  />
                );
              })
            )}
          </div>
        </div>
      ) : (
        /* ===============================================================
           STATE C: Default Theme Directory & Unexpected Connections
           =============================================================== */
        <div className="flex flex-col gap-4 min-w-0">
          <div className="border-b border-outline-variant/50 pb-3">
            <span className="metadata-eyebrow block mb-1">Theme Directory</span>
            <h2 className="font-display text-lg font-semibold text-on-surface">
              Your Reading Themes
            </h2>
            <p className="text-xs font-sans text-on-surface-variant leading-relaxed mt-1">
              Click any star or theme title on the chart to trace kindred books,
              or choose a reading theme below.
            </p>
          </div>

          {/* Unboxed Overview Metrics matching WorldMapInspector */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-3 rounded-xl bg-surface-container-low border border-outline-variant/45">
              <span className="metadata-eyebrow block text-[10px]">
                {statusFilter === 'all' ? 'Charted Books' : 'Matching Books'}
              </span>
              <span className="font-mono tabular-nums text-lg font-bold text-on-surface">
                {statusMatchedIds ? statusMatchedIds.size : plotData.length}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-surface-container-low border border-outline-variant/45">
              <span className="metadata-eyebrow block text-[10px]">Themes</span>
              <span className="font-mono tabular-nums text-lg font-bold text-on-surface">
                {clustersGeometry.length}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
            {clustersGeometry.map(cluster => {
              let countDisplay = cluster.pointIndices.length;
              if (statusMatchedIds) {
                countDisplay = cluster.pointIndices.filter(idx => {
                  const pt = plotData[idx];
                  return Boolean(
                    pt && statusMatchedIds.has(pt.id || pt.book.id),
                  );
                }).length;
              }
              return (
                <button
                  key={cluster.clusterId}
                  type="button"
                  onClick={() => onFocusCluster(cluster.clusterId)}
                  className={`w-full text-left p-3 rounded-xl bg-surface-container-low/70 hover:bg-surface-container border border-outline-variant/45 transition-colors flex items-start justify-between gap-3 group cursor-pointer ${
                    statusMatchedIds && countDisplay === 0 ? 'opacity-50' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-0.5">
                      <span
                        aria-hidden="true"
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{backgroundColor: cluster.color}}
                      />
                      <p className="text-sm font-display font-semibold text-on-surface truncate group-hover:text-tertiary transition-colors">
                        {cluster.name}
                      </p>
                    </div>
                    {cluster.thesis && (
                      <p className="text-xs font-sans text-on-surface-variant leading-snug line-clamp-2 pl-4.5 mt-0.5">
                        {cluster.thesis}
                      </p>
                    )}
                    {cluster.dominantGenres.length > 0 && (
                      <p className="text-[11px] font-sans text-on-surface-variant truncate pl-4.5 mt-1">
                        {cluster.dominantGenres.join(' · ')}
                      </p>
                    )}
                  </div>
                  <span className="font-mono tabular-nums text-xs font-semibold text-on-surface-variant bg-surface px-2 py-1 rounded-md border border-outline-variant/45 shrink-0">
                    {countDisplay}
                  </span>
                </button>
              );
            })}
          </div>

          {crossClusterBridges.length > 0 && (
            <div className="border-t border-outline-variant/50 pt-3">
              <div className="flex items-center gap-1.5 mb-2">
                <GitCompareArrows
                  className="w-3.5 h-3.5 text-tertiary shrink-0"
                  aria-hidden="true"
                />
                <span className="metadata-eyebrow">Unexpected Connections</span>
              </div>
              <div className="flex flex-col gap-1.5">
                {crossClusterBridges.slice(0, 4).map(bridge => {
                  const ptA = plotData[bridge.sourceIndex];
                  const ptB = plotData[bridge.targetIndex];
                  if (!ptA || !ptB) {
                    return null;
                  }
                  const cnameA =
                    clusterNames[ptA.clusterId] || `Theme ${ptA.clusterId + 1}`;
                  const cnameB =
                    clusterNames[ptB.clusterId] || `Theme ${ptB.clusterId + 1}`;

                  return (
                    <button
                      key={`${bridge.sourceIndex}:${bridge.targetIndex}`}
                      type="button"
                      onClick={() => onFocusStar(ptA)}
                      className="w-full min-w-0 overflow-hidden text-left p-2.5 rounded-lg bg-surface-container-low/65 hover:bg-surface-container border border-outline-variant/45 transition-colors flex items-start justify-between gap-2.5 group cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-display font-semibold text-on-surface leading-snug line-clamp-2 break-words group-hover:text-tertiary transition-colors">
                          {ptA.book.title} ↔ {ptB.book.title}
                        </p>
                        <p className="text-[11px] font-sans text-on-surface-variant truncate mt-0.5">
                          {cnameA} · {cnameB}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums text-xs font-semibold text-tertiary shrink-0">
                        {Math.round(bridge.similarity * 100)}%
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
