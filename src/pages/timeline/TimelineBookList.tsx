import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Compass,
  GitBranch,
  Sparkles,
} from 'lucide-react';
import {CompactBookRow} from '../../components/ui/compact-book-row';
import {SearchInput} from '../../components/ui/search-input';
import {
  isEraNameChronologicallyPlausible,
  resolveSanitizedEraName,
} from '../../constants/temporalCatalog';
import {type Book} from '../../types';
import {getBookTimelineYears, type TimelineMode} from './timelineMath';
import {
  formatYear,
  type TimelineCluster,
  type ValleyEraNode,
  type ValleySpanBridge,
} from './valleyTypes';

export interface TimelineInspectorRailProps {
  libraryId: string | undefined;
  mode: TimelineMode;
  selectedCluster: TimelineCluster | null;
  selectedEraNode?: ValleyEraNode | null;
  focalEraNode?: ValleyEraNode | null;
  highlightedBookId?: string | null;
  clusters: TimelineCluster[];
  spanBridges: ValleySpanBridge[];
  activeSpanBridgeId: string | null;
  onClose: () => void;
  onJumpToCluster: (clusterKey: number) => void;
  onSelectSpanBridge: (bridgeId: string, clusterKey: number) => void;
}

/**
 * Living curatorial inspector rendered inside `VisualizerWorkspaceLayout`:
 * - When an era bend is selected: displays its archival illustration plate, curatorial
 *   note, and full annotated book roster.
 * - While scrolling freely: displays a live "Passing Through" chapter card synced to the
 *   era centered in the vertical valley, followed by Densest Eras and Multi-Era Journeys.
 */
export function TimelineInspectorRail({
  libraryId,
  mode,
  selectedCluster,
  selectedEraNode = null,
  focalEraNode = null,
  highlightedBookId = null,
  clusters,
  spanBridges,
  activeSpanBridgeId,
  onClose,
  onJumpToCluster,
  onSelectSpanBridge,
}: TimelineInspectorRailProps) {
  if (selectedCluster) {
    return (
      <aside
        aria-label={`Selected epoch: ${selectedCluster.label}`}
        className="bg-surface-container-low rounded-3xl p-5 sm:p-6 border border-outline-variant/60 lg:max-h-[calc(100dvh-12rem)] flex flex-col min-w-0 max-w-full overflow-x-hidden shadow-xs"
      >
        <div className="flex items-start justify-between gap-4 pb-3.5 mb-3.5 border-b border-outline-variant/50">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-mono tabular-nums text-tertiary font-semibold">
              <span>{formatYear(selectedCluster.minYear)}</span>
              <span
                aria-hidden="true"
                className="text-outline-variant font-normal"
              >
                ·
              </span>
              <span>
                {selectedCluster.books.length}{' '}
                {selectedCluster.books.length === 1 ? 'Book' : 'Books'}
              </span>
            </div>
            <h2 className="text-xl font-display font-bold text-on-surface mt-1">
              {selectedCluster.label}
            </h2>
            {selectedCluster.maxYear > selectedCluster.minYear && (
              <p className="text-xs font-mono tabular-nums text-on-surface-variant mt-0.5">
                Span: {formatYear(selectedCluster.minYear)} –{' '}
                {formatYear(selectedCluster.maxYear)}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-sans font-semibold text-on-surface-variant hover:text-on-surface px-2.5 py-1.5 rounded-lg border border-outline-variant/50 hover:bg-surface-container transition-colors cursor-pointer shrink-0"
          >
            Close
          </button>
        </div>

        {/* Minimalist Line-Art Era Vignette Plate & Narrative Summary */}
        {selectedEraNode && (
          <div className="mb-4 rounded-2xl overflow-hidden border border-outline-variant/45 bg-background shrink-0">
            <div className="relative h-32 w-full overflow-hidden bg-background flex items-center justify-center p-2 border-b border-outline-variant/35">
              <img
                src={selectedEraNode.bankArt.imageUrl}
                alt={selectedEraNode.bankArt.caption}
                loading="lazy"
                className="w-full h-full object-contain object-center brightness-[1.03] contrast-[1.04] mix-blend-multiply dark:mix-blend-screen dark:invert dark:hue-rotate-180 dark:contrast-[1.15] dark:brightness-95"
              />
            </div>
            <div className="px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-wider text-on-surface-variant mb-1">
                <span className="truncate">
                  {selectedEraNode.bankArt.regionLabel}
                </span>
                <span className="truncate text-tertiary">
                  {selectedEraNode.biomeLabel}
                </span>
              </div>
              <p className="text-xs font-sans text-on-surface-variant leading-relaxed">
                {selectedEraNode.narrativeSummary}
              </p>
            </div>
          </div>
        )}

        <div className="overflow-y-auto space-y-3 pr-1 flex-1">
          {selectedCluster.books.map(book => {
            const years = getBookTimelineYears(book, mode);
            const startY = years?.startYear;
            const endY = years?.endYear;
            const hasStartY = typeof startY === 'number';
            const hasEndY = typeof endY === 'number';
            const hasMultiYearSpan = hasStartY && hasEndY && endY > startY;
            const spansBeyondEra =
              mode === 'setting' &&
              hasStartY &&
              hasEndY &&
              (startY < selectedCluster.minYear ||
                endY > selectedCluster.maxYear);
            const isHighlighted = highlightedBookId === book.id;

            return (
              <CompactBookRow
                key={book.id}
                title={book.title}
                author={book.author}
                coverUrl={book.coverUrl}
                publishedYear={book.publishedDate}
                coverSize="md"
                to={`/library/${book.libraryId || libraryId}/book/${book.id}`}
                titleHoverClassName="group-hover:text-tertiary"
                className={
                  isHighlighted
                    ? 'p-3.5 rounded-2xl bg-surface-container border border-tertiary ring-1 ring-tertiary/25'
                    : 'p-3.5 rounded-2xl bg-background/70 hover:bg-surface-container border border-outline-variant/40 hover:border-tertiary/45'
                }
                trailing={
                  <ArrowUpRight className="w-3.5 h-3.5 text-on-surface-variant group-hover:text-tertiary mt-0.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                }
                meta={
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono tabular-nums text-on-surface-variant">
                    {hasStartY && (
                      <span className="font-semibold text-tertiary">
                        {hasMultiYearSpan && hasEndY
                          ? `${formatYear(startY)} – ${formatYear(endY)}`
                          : mode === 'published'
                            ? `Published ${startY}`
                            : formatYear(startY)}
                      </span>
                    )}
                    {spansBeyondEra && (
                      <>
                        <span
                          aria-hidden="true"
                          className="text-outline-variant"
                        >
                          ·
                        </span>
                        <span className="text-atlas font-medium">
                          spans multiple eras
                        </span>
                      </>
                    )}
                    {hasMultiYearSpan &&
                      hasStartY &&
                      hasEndY &&
                      !spansBeyondEra && (
                        <>
                          <span
                            aria-hidden="true"
                            className="text-outline-variant"
                          >
                            ·
                          </span>
                          <span>{endY - startY} yr span</span>
                        </>
                      )}
                    {mode === 'setting' &&
                      book.temporalMetadata?.eraName &&
                      hasStartY && (
                        <>
                          <span
                            aria-hidden="true"
                            className="text-outline-variant"
                          >
                            ·
                          </span>
                          <span className="font-sans truncate">
                            {resolveSanitizedEraName(
                              book.temporalMetadata.eraName,
                              startY,
                              hasEndY ? endY : startY,
                            )}
                          </span>
                        </>
                      )}
                  </div>
                }
                excerpt={
                  mode === 'setting' &&
                  book.temporalMetadata?.rationale &&
                  (!hasStartY ||
                    !book.temporalMetadata.eraName ||
                    isEraNameChronologicallyPlausible(
                      book.temporalMetadata.eraName,
                      startY,
                      hasEndY ? endY : startY,
                    )) ? (
                    <p className="line-clamp-2">
                      {book.temporalMetadata.rationale}
                    </p>
                  ) : undefined
                }
              />
            );
          })}
        </div>
      </aside>
    );
  }

  const topEras = [...clusters]
    .sort((a, b) => b.books.length - a.books.length || a.key - b.key)
    .slice(0, 6);

  return (
    <aside
      aria-label="Chronicle overview"
      className="bg-surface-container-low rounded-3xl p-5 sm:p-6 border border-outline-variant/60 lg:max-h-[calc(100dvh-12rem)] flex flex-col gap-5 shadow-xs overflow-y-auto"
    >
      {/* Living Chapter Spotlight synced with Vertical Scroll */}
      {focalEraNode ? (
        <div
          data-testid="timeline-passing-through-card"
          className="rounded-2xl overflow-hidden border border-outline-variant/55 bg-surface/90 shadow-2xs shrink-0"
        >
          <div className="relative h-32 w-full overflow-hidden bg-background flex items-center justify-center p-2 border-b border-outline-variant/35">
            <img
              src={focalEraNode.bankArt.imageUrl}
              alt={focalEraNode.bankArt.caption}
              loading="lazy"
              className="w-full h-full object-contain object-center brightness-[1.03] contrast-[1.04] mix-blend-multiply dark:mix-blend-screen dark:invert dark:hue-rotate-180 dark:contrast-[1.15] dark:brightness-95"
            />
            <div className="absolute top-2 left-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-background/92 border border-outline-variant/50 text-[10px] font-mono uppercase tracking-wider font-semibold text-tertiary">
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              <span>Passing Through</span>
            </div>
          </div>

          <div className="p-3.5 pt-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-on-surface-variant">
              <span className="font-semibold text-tertiary">
                {focalEraNode.cluster.maxYear > focalEraNode.cluster.minYear
                  ? `${formatYear(focalEraNode.cluster.minYear)} – ${formatYear(focalEraNode.cluster.maxYear)}`
                  : formatYear(focalEraNode.cluster.minYear)}
              </span>
              <span>
                {focalEraNode.cluster.books.length}{' '}
                {focalEraNode.cluster.books.length === 1 ? 'book' : 'books'}
              </span>
            </div>
            <h2 className="font-display text-base font-bold text-on-surface mt-0.5 leading-snug">
              {focalEraNode.cluster.label}
            </h2>
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-wider text-on-surface-variant mt-0.5">
              <span className="truncate">
                {focalEraNode.bankArt.regionLabel}
              </span>
              <span className="truncate text-on-surface-variant/80">
                {focalEraNode.biomeLabel}
              </span>
            </div>
            <p className="text-xs font-sans text-on-surface-variant leading-relaxed mt-1 line-clamp-2">
              {focalEraNode.narrativeSummary}
            </p>

            {focalEraNode.cluster.books.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {focalEraNode.cluster.books.slice(0, 3).map(book => {
                  const years = getBookTimelineYears(book, mode);
                  const startY = years?.startYear;
                  const endY = years?.endYear;
                  const hasStartY = typeof startY === 'number';
                  const hasEndY = typeof endY === 'number';
                  const hasMultiYearSpan =
                    hasStartY && hasEndY && endY > startY;
                  const spansBeyondEra =
                    mode === 'setting' &&
                    hasStartY &&
                    hasEndY &&
                    (startY < focalEraNode.cluster.minYear ||
                      endY > focalEraNode.cluster.maxYear);

                  return (
                    <CompactBookRow
                      key={`focal-${book.id}`}
                      title={book.title}
                      author={book.author}
                      coverUrl={book.coverUrl}
                      publishedYear={book.publishedDate}
                      coverSize="sm"
                      to={`/library/${book.libraryId || libraryId}/book/${book.id}`}
                      titleHoverClassName="group-hover:text-tertiary"
                      className="p-2 rounded-xl bg-background/70 hover:bg-surface-container border border-outline-variant/35 hover:border-tertiary/45"
                      meta={
                        hasStartY ? (
                          <div className="flex flex-wrap items-center gap-x-1.5 text-[10px] font-mono tabular-nums text-on-surface-variant">
                            <span className="font-semibold text-tertiary">
                              {hasMultiYearSpan && hasEndY
                                ? `${formatYear(startY)} – ${formatYear(endY)}`
                                : mode === 'published'
                                  ? `Published ${startY}`
                                  : formatYear(startY)}
                            </span>
                            {spansBeyondEra && (
                              <>
                                <span
                                  aria-hidden="true"
                                  className="text-outline-variant"
                                >
                                  ·
                                </span>
                                <span className="text-atlas font-medium">
                                  spans multiple eras
                                </span>
                              </>
                            )}
                          </div>
                        ) : undefined
                      }
                    />
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={() => onJumpToCluster(focalEraNode.cluster.key)}
              className="mt-3 w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface-container hover:bg-surface-container-high border border-outline-variant/55 text-xs font-sans font-semibold text-on-surface hover:text-tertiary transition-colors cursor-pointer"
            >
              <span>
                Inspect{' '}
                {focalEraNode.cluster.books.length === 1
                  ? 'this era'
                  : `all ${focalEraNode.cluster.books.length} books`}
              </span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <div className="border-b border-outline-variant/50 pb-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-on-surface-variant mb-1">
            <Compass
              className="w-4 h-4 text-tertiary shrink-0"
              aria-hidden="true"
            />
            <span>Chronicle Directory</span>
          </div>
          <h2 className="font-display text-lg font-bold text-on-surface">
            {mode === 'published' ? 'Publication Eras' : 'Historical Eras'}
          </h2>
          <p className="text-xs text-on-surface-variant leading-relaxed mt-1">
            Scroll down through the valley—or click any era bend—to unfurl books
            and trace multi-era journeys.
          </p>
        </div>
      )}

      {topEras.length > 0 && (
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant mb-2.5">
            <Compass
              className="w-3.5 h-3.5 text-tertiary shrink-0"
              aria-hidden="true"
            />
            <span>Densest Eras</span>
          </div>
          <div className="space-y-2">
            {topEras.map(cluster => (
              <button
                key={`overview-era-${cluster.key}`}
                type="button"
                onClick={() => onJumpToCluster(cluster.key)}
                className="w-full text-left p-2.5 rounded-xl bg-surface/80 hover:bg-surface-container border border-outline-variant/45 hover:border-tertiary/45 transition-colors flex items-center justify-between gap-3 group cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-mono tabular-nums font-semibold text-tertiary">
                    {formatYear(cluster.minYear)}
                  </div>
                  <div className="text-sm font-display font-semibold text-on-surface truncate group-hover:text-tertiary transition-colors">
                    {cluster.label}
                  </div>
                </div>
                <span className="font-mono tabular-nums text-xs font-semibold text-on-surface-variant bg-surface-container px-2 py-1 rounded-md border border-outline-variant/40 shrink-0">
                  {cluster.books.length}{' '}
                  {cluster.books.length === 1 ? 'book' : 'books'}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {spanBridges.length > 0 && (
        <div className="border-t border-outline-variant/45 pt-4">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant mb-2.5">
            <GitBranch
              className="w-3.5 h-3.5 text-tertiary shrink-0"
              aria-hidden="true"
            />
            <span>Multi-Era Journeys ({spanBridges.length})</span>
          </div>
          <div className="space-y-1.5">
            {spanBridges.slice(0, 6).map(bridge => {
              const isSelected = activeSpanBridgeId === bridge.id;
              return (
                <button
                  key={`legend-${bridge.id}`}
                  type="button"
                  onClick={() =>
                    onSelectSpanBridge(bridge.id, bridge.fromClusterKey)
                  }
                  className={`w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-surface-container-high border-tertiary'
                      : 'bg-surface/70 hover:bg-surface-container border-outline-variant/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-on-surface truncate">
                      {bridge.bookTitle}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-tertiary shrink-0">
                      {bridge.durationYears} yrs
                    </span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-on-surface-variant mt-0.5">
                    {formatYear(bridge.startYear)} →{' '}
                    {formatYear(bridge.endYear)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}

export interface TimelineNonHistoricalAnnexProps {
  libraryId: string | undefined;
  mode?: TimelineMode;
  nonHistoricalBooks: Book[];
  filteredNonHistorical: Book[];
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
}

export function TimelineNonHistoricalAnnex({
  libraryId,
  mode = 'setting',
  nonHistoricalBooks,
  filteredNonHistorical,
  isCollapsed,
  onToggleCollapse,
  searchQuery,
  onSearchQueryChange,
}: TimelineNonHistoricalAnnexProps) {
  if (nonHistoricalBooks.length === 0) {
    return null;
  }

  return (
    <div className="mt-10 bg-surface-container-low rounded-3xl p-6 border border-outline-variant/50">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-expanded={!isCollapsed}
          className="flex items-center gap-3 text-left cursor-pointer group"
        >
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-display font-bold text-on-surface group-hover:text-tertiary transition-colors">
                {mode === 'published'
                  ? 'Undated Publications'
                  : 'Timeless & Beyond-History Books'}
              </h2>
              <span className="text-xs font-mono tabular-nums text-on-surface-variant">
                ({nonHistoricalBooks.length}{' '}
                {nonHistoricalBooks.length === 1 ? 'book' : 'books'})
              </span>
            </div>
            <p className="text-xs text-on-surface-variant mt-0.5">
              {mode === 'published'
                ? 'Books currently missing a parsed publication year'
                : 'Philosophy, speculative worlds, theory, and stories outside a fixed historical era'}
            </p>
          </div>
          <span className="p-1.5 rounded-lg border border-outline-variant/40 text-on-surface-variant group-hover:text-on-surface">
            {isCollapsed ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronUp className="w-4 h-4" />
            )}
          </span>
        </button>

        {!isCollapsed && (
          <SearchInput
            containerClassName="w-full sm:w-72"
            inputClassName="text-xs h-9 bg-background border-outline-variant/60 rounded-xl"
            placeholder="Filter timeless books..."
            value={searchQuery}
            onValueChange={onSearchQueryChange}
          />
        )}
      </div>

      {!isCollapsed && (
        <div className="mt-6 pt-5 border-t border-outline-variant/40">
          {filteredNonHistorical.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {filteredNonHistorical.map(book => (
                <CompactBookRow
                  key={book.id}
                  title={book.title}
                  author={book.author}
                  coverUrl={book.coverUrl}
                  publishedYear={book.publishedDate}
                  coverSize="sm"
                  to={`/library/${book.libraryId || libraryId}/book/${book.id}`}
                  titleHoverClassName="group-hover:text-tertiary"
                  className="rounded-2xl bg-background/60 border border-outline-variant/40 hover:border-tertiary/40 hover:bg-surface-container"
                  excerpt={
                    book.temporalMetadata?.rationale ? (
                      <p className="text-[10px] line-clamp-2">
                        {book.temporalMetadata.rationale}
                      </p>
                    ) : undefined
                  }
                />
              ))}
            </div>
          ) : (
            <p className="text-center py-8 text-xs text-on-surface-variant">
              No timeless books match &ldquo;{searchQuery}&rdquo;.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
