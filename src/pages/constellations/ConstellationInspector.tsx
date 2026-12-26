import {Link} from 'react-router-dom';
import {
  Sparkles,
  Compass,
  ArrowUpRight,
  X,
  Layers,
  GitCompareArrows,
} from 'lucide-react';
import type {ScatterPoint} from '../../hooks/useConstellationData';
import type {CrossClusterBridge} from '../../lib/clustering';
import {Button} from '../../components/ui/button';
import {CompactBookRow} from '../../components/ui/compact-book-row';
import {ArchivalCoverImage} from '../../components/book/ArchivalCoverImage';
import {
  type ClusterGeometry,
  getClusterColor,
  getKinshipTier,
  getSharedAttributeCues,
} from './types';

interface ConstellationInspectorProps {
  isOpen: boolean;
  isDark?: boolean;
  onCloseDrawer: () => void;
  selectedStar: ScatterPoint | null;
  activeCluster: ClusterGeometry | null;
  clustersGeometry: ClusterGeometry[];
  crossClusterBridges?: CrossClusterBridge[];
  plotData: ScatterPoint[];
  clusterNames: Record<number, string>;
  starById: Map<string, {point: ScatterPoint; index: number}>;
  libraryId?: string;
  onClearStar: () => void;
  onResetView: () => void;
  onFocusCluster: (clusterId: number) => void;
  onFocusStar: (star: ScatterPoint) => void;
}

export function ConstellationInspector({
  isOpen,
  isDark = false,
  onCloseDrawer,
  selectedStar,
  activeCluster,
  clustersGeometry,
  crossClusterBridges = [],
  plotData,
  clusterNames,
  starById,
  libraryId,
  onClearStar,
  onResetView,
  onFocusCluster,
  onFocusStar,
}: ConstellationInspectorProps) {
  if (!isOpen) {
    return null;
  }

  const activeClusterBridges = activeCluster
    ? crossClusterBridges.filter(
        b =>
          b.sourceClusterId === activeCluster.clusterId ||
          b.targetClusterId === activeCluster.clusterId,
      )
    : [];

  return (
    <aside
      aria-label="Curatorial Constellation Inspector"
      className="w-full bento-card bg-surface p-4 sm:p-5 flex flex-col justify-between lg:h-[calc(100dvh-13rem)] lg:min-h-[560px] lg:max-h-[820px] lg:overflow-y-auto custom-scrollbar"
    >
      {selectedStar ? (
        /* ===============================================================
           STATE A: Selected Book Star & Semantic Nearest Neighbors
           =============================================================== */
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-outline-variant/50 pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-4 h-4 text-tertiary shrink-0" />
              <span className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant truncate">
                Selected Book
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onClearStar}
                className="text-xs text-on-surface-variant hover:text-on-surface inline-flex items-center gap-1 whitespace-nowrap min-h-[36px] px-1.5 cursor-pointer"
              >
                <span>All Stars</span>
              </button>
              <button
                type="button"
                onClick={onCloseDrawer}
                aria-label="Close inspector drawer"
                className="p-1.5 rounded-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Book Header & Artwork */}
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
              <p className="text-xs sm:text-sm text-on-surface-variant mb-2">
                {selectedStar.book.author || 'Unknown Author'}
              </p>

              {/* Unboxed Metadata Line (Zero-Pill Discipline) */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-on-surface-variant">
                {selectedStar.book.primaryGenre && (
                  <span>{selectedStar.book.primaryGenre}</span>
                )}
                {selectedStar.book.publishedDate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {selectedStar.book.publishedDate.slice(0, 4)}
                    </span>
                  </>
                )}
              </div>

              {/* Parent & Transitional Secondary Constellation Selector Buttons */}
              {selectedStar.clusterId >= 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onFocusCluster(selectedStar.clusterId)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-surface-container hover:bg-surface-container-high text-on-surface border border-outline-variant/50 transition-colors cursor-pointer"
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
                        `Constellation ${selectedStar.clusterId + 1}`}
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
                        title="Transitional theme affinity"
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-medium bg-surface-container/60 hover:bg-surface-container text-on-surface-variant hover:text-on-surface border border-outline-variant/40 transition-colors cursor-pointer"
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
                            `Constellation ${secondaryClusterId + 1}`}
                        </span>
                      </button>
                    );
                  })()}
                </div>
              )}
            </div>
          </div>

          {selectedStar.book.synopsis && (
            <p className="text-xs text-on-surface-variant leading-relaxed line-clamp-3 border-t border-outline-variant/40 pt-3">
              {selectedStar.book.synopsis}
            </p>
          )}

          {/* Semantic Nearest Neighbors List with Calibrated Kinship Tiers & Shared Cues */}
          <div className="border-t border-outline-variant/50 pt-3">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                Nearest Semantic Neighbors
              </span>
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
                    className="w-full text-left p-2.5 rounded-lg bg-surface-container/60 hover:bg-surface-container border border-outline-variant/40 transition-colors flex items-start justify-between gap-2.5 group cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="w-2 h-2 rounded-xs shrink-0"
                          style={{backgroundColor: nbColor}}
                        />
                        <p className="text-xs font-semibold text-on-surface truncate group-hover:text-primary transition-colors">
                          {nb.title}
                        </p>
                      </div>
                      <p className="text-[11px] text-on-surface-variant truncate pl-3.5">
                        {nb.author}
                        {isCrossCluster &&
                          nb.clusterId >= 0 &&
                          ` · ${clusterNames[nb.clusterId] || `Cluster ${nb.clusterId + 1}`}`}
                      </p>
                      {sharedCues.length > 0 && (
                        <p className="text-[10px] text-on-surface-variant/85 truncate pl-3.5 mt-0.5">
                          Shared: {sharedCues.join(' · ')}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-0.5 shrink-0">
                      <span className="font-mono tabular-nums text-xs font-semibold text-primary">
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
           STATE B: Active Constellation Territory Roster
           =============================================================== */
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-outline-variant/50 pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span
                aria-hidden="true"
                className="w-3 h-3 rounded-xs shrink-0"
                style={{backgroundColor: activeCluster.color}}
              />
              <span className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant truncate">
                Constellation Territory
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onResetView}
                className="text-xs text-on-surface-variant hover:text-on-surface inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <span>All</span>
              </button>
              <button
                type="button"
                onClick={onCloseDrawer}
                aria-label="Close inspector drawer"
                className="p-1 rounded-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div>
            <h2 className="font-display text-lg font-bold text-on-surface mb-1">
              {activeCluster.name}
            </h2>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-on-surface-variant">
              <span className="font-mono tabular-nums font-semibold text-on-surface">
                {activeCluster.pointIndices.length} books
              </span>
              {activeCluster.dominantGenres.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{activeCluster.dominantGenres.join(' / ')}</span>
                </>
              )}
            </div>
            {activeCluster.thesis && (
              <p className="mt-2.5 pt-2.5 border-t border-outline-variant/45 font-sans text-xs text-on-surface-variant leading-relaxed">
                &ldquo;{activeCluster.thesis}&rdquo;
              </p>
            )}
          </div>

          {activeClusterBridges.length > 0 && (
            <div className="border-t border-outline-variant/40 pt-3">
              <div className="flex items-center gap-1.5 mb-2">
                <GitCompareArrows className="w-3.5 h-3.5 text-tertiary shrink-0" />
                <span className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                  Cross-Constellation Bridges
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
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
                    `Constellation ${otherPt.clusterId + 1}`;
                  const kinship = getKinshipTier(bridge.similarity);

                  return (
                    <button
                      key={`${bridge.sourceIndex}:${bridge.targetIndex}`}
                      type="button"
                      onClick={() => onFocusStar(otherPt)}
                      className="w-full text-left p-2 rounded-lg bg-surface-container/40 hover:bg-surface-container border border-outline-variant/40 transition-colors flex items-center justify-between gap-2 group cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-on-surface truncate group-hover:text-primary transition-colors">
                          {ownPt.book.title} → {otherPt.book.title}
                        </p>
                        <div className="flex items-center gap-1.5 text-[11px] text-on-surface-variant truncate mt-0.5">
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
                        <span className="font-mono tabular-nums text-xs font-semibold text-primary">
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

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5 border-t border-outline-variant/40 pt-3">
            {activeCluster.pointIndices.map(idx => {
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
                  className="p-2 bg-surface-container/50 hover:bg-surface-container border border-outline-variant/40"
                  trailing={
                    <Compass className="w-3.5 h-3.5 text-on-surface-variant mt-0.5" />
                  }
                />
              );
            })}
          </div>
        </div>
      ) : (
        /* ===============================================================
           STATE C: Default Atlas Directory & Constellation Index
           =============================================================== */
        <div className="flex flex-col gap-4">
          <div className="border-b border-outline-variant/50 pb-3">
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="flex items-center gap-2 min-w-0">
                <Layers className="w-4 h-4 text-tertiary shrink-0" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant truncate">
                  Celestial Atlas Index
                </h2>
              </div>
              <button
                type="button"
                onClick={onCloseDrawer}
                aria-label="Close inspector drawer"
                className="p-1 rounded-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              Click any star or constellation title on the map to trace its
              kindred books, or select a constellation below to explore its
              emergent theme.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
            {clustersGeometry.map(cluster => (
              <button
                key={cluster.clusterId}
                type="button"
                onClick={() => onFocusCluster(cluster.clusterId)}
                className="w-full text-left p-3 rounded-xl bg-surface-container/50 hover:bg-surface-container border border-outline-variant/50 transition-colors flex items-start justify-between gap-3 group cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 mb-0.5">
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{backgroundColor: cluster.color}}
                    />
                    <p className="text-sm font-semibold text-on-surface truncate group-hover:text-primary transition-colors">
                      {cluster.name}
                    </p>
                  </div>
                  {cluster.thesis && (
                    <p className="text-xs text-on-surface-variant leading-snug line-clamp-2 pl-4.5 mt-0.5">
                      {cluster.thesis}
                    </p>
                  )}
                  {cluster.dominantGenres.length > 0 && (
                    <p className="text-[11px] text-on-surface-variant/80 truncate pl-4.5 mt-1">
                      {cluster.dominantGenres.join(' · ')}
                    </p>
                  )}
                </div>
                <span className="font-mono tabular-nums text-xs font-semibold text-on-surface-variant bg-surface px-2 py-1 rounded-md border border-outline-variant/40 shrink-0">
                  {cluster.pointIndices.length}
                </span>
              </button>
            ))}
          </div>

          {crossClusterBridges.length > 0 && (
            <div className="border-t border-outline-variant/50 pt-3">
              <div className="flex items-center gap-1.5 mb-2">
                <GitCompareArrows className="w-3.5 h-3.5 text-tertiary shrink-0" />
                <span className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                  Unexpected Cross-Cluster Bridges
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                {crossClusterBridges.slice(0, 4).map(bridge => {
                  const ptA = plotData[bridge.sourceIndex];
                  const ptB = plotData[bridge.targetIndex];
                  if (!ptA || !ptB) {
                    return null;
                  }
                  const cnameA =
                    clusterNames[ptA.clusterId] ||
                    `Constellation ${ptA.clusterId + 1}`;
                  const cnameB =
                    clusterNames[ptB.clusterId] ||
                    `Constellation ${ptB.clusterId + 1}`;

                  return (
                    <button
                      key={`${bridge.sourceIndex}:${bridge.targetIndex}`}
                      type="button"
                      onClick={() => onFocusStar(ptA)}
                      className="w-full text-left p-2 rounded-lg bg-surface-container/40 hover:bg-surface-container border border-outline-variant/40 transition-colors flex items-center justify-between gap-2 group cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-on-surface truncate group-hover:text-primary transition-colors">
                          {ptA.book.title} ↔ {ptB.book.title}
                        </p>
                        <p className="text-[11px] text-on-surface-variant truncate mt-0.5">
                          {cnameA} · {cnameB}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums text-xs font-semibold text-primary shrink-0">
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
