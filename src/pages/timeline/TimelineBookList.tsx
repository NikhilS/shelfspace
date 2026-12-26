import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Compass,
  GitBranch,
} from 'lucide-react';
import {CompactBookRow} from '../../components/ui/compact-book-row';
import {SearchInput} from '../../components/ui/search-input';
import {type Book} from '../../types';
import {type TimelineCluster, formatYear} from './TimelineControls';
import type {SpanArc} from './TimelineEraMarker';
import {getBookTimelineYears, type TimelineMode} from './timelineMath';

export interface TimelineInspectorRailProps {
  libraryId: string | undefined;
  mode: TimelineMode;
  selectedCluster: TimelineCluster | null;
  clusters: TimelineCluster[];
  spanArcs: Array<SpanArc & {pathD: string; midX: number; midY: number}>;
  activeSpanArcId: string | null;
  onClose: () => void;
  onJumpToCluster: (clusterKey: number) => void;
  onSelectSpanArc: (arcId: string, clusterKey: number) => void;
}

/**
 * Stable curatorial inspector rendered inside `VisualizerWorkspaceLayout`:
 * - When an epoch bend is selected: displays that epoch's full annotated roster.
 * - When no epoch is selected: displays a rich Chronicle Overview + interactive
 *   Multi-Era Spans legend so the river stage NEVER resizes or shifts columns!
 */
export function TimelineInspectorRail({
  libraryId,
  mode,
  selectedCluster,
  clusters,
  spanArcs,
  activeSpanArcId,
  onClose,
  onJumpToCluster,
  onSelectSpanArc,
}: TimelineInspectorRailProps) {
  if (selectedCluster) {
    return (
      <aside
        aria-label={`Selected epoch: ${selectedCluster.label}`}
        className="bg-surface-container-low rounded-3xl p-5 sm:p-6 border border-outline-variant/60 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-120px)] flex flex-col min-w-0 max-w-full overflow-x-hidden shadow-xs"
      >
        <div className="flex items-start justify-between gap-4 pb-4 mb-4 border-b border-outline-variant/50">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-mono tabular-nums text-atlas font-semibold">
              <span>{formatYear(selectedCluster.key)}</span>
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
                Chronological Range: {formatYear(selectedCluster.minYear)} –{' '}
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

        <div className="overflow-y-auto space-y-3 pr-1 flex-1">
          {selectedCluster.books.map(book => {
            const years = getBookTimelineYears(book, mode);
            const startY = years?.startYear;
            const endY = years?.endYear;
            const hasStartY = typeof startY === 'number';
            const hasEndY = typeof endY === 'number';
            const hasMultiYearSpan = hasStartY && hasEndY && endY > startY;

            return (
              <CompactBookRow
                key={book.id}
                title={book.title}
                author={book.author}
                coverUrl={book.coverUrl}
                publishedYear={book.publishedDate}
                coverSize="md"
                to={`/library/${book.libraryId || libraryId}/book/${book.id}`}
                titleHoverClassName="group-hover:text-atlas"
                className="p-3.5 rounded-2xl bg-background/70 hover:bg-surface-container border border-outline-variant/40 hover:border-atlas/45"
                trailing={
                  <ArrowUpRight className="w-3.5 h-3.5 text-on-surface-variant group-hover:text-atlas mt-0.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                }
                meta={
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono tabular-nums text-on-surface-variant">
                    {hasStartY && (
                      <span className="font-semibold text-atlas">
                        {hasMultiYearSpan && hasEndY
                          ? `${formatYear(startY)} – ${formatYear(endY)}`
                          : mode === 'published'
                            ? `Published ${startY}`
                            : formatYear(startY)}
                      </span>
                    )}
                    {hasMultiYearSpan && hasStartY && hasEndY && (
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
                    {mode === 'setting' && book.temporalMetadata?.eraName && (
                      <>
                        <span
                          aria-hidden="true"
                          className="text-outline-variant"
                        >
                          ·
                        </span>
                        <span className="font-sans truncate">
                          {book.temporalMetadata.eraName}
                        </span>
                      </>
                    )}
                  </div>
                }
                excerpt={
                  mode === 'setting' && book.temporalMetadata?.rationale ? (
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

  // Default Unselected Chronicle Overview & Multi-Era Spans Directory
  const topEras = [...clusters]
    .sort((a, b) => b.books.length - a.books.length || a.key - b.key)
    .slice(0, 6);

  return (
    <aside
      aria-label="Chronicle overview"
      className="bg-surface-container-low rounded-3xl p-5 sm:p-6 border border-outline-variant/60 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-120px)] flex flex-col gap-5 shadow-xs overflow-y-auto"
    >
      <div className="border-b border-outline-variant/50 pb-4">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-on-surface-variant mb-1">
          <Compass className="w-4 h-4 text-atlas shrink-0" aria-hidden="true" />
          <span>Chronicle Directory</span>
        </div>
        <h2 className="font-display text-lg font-bold text-on-surface">
          {mode === 'published' ? 'Publication Eras' : 'Historical Bends'}
        </h2>
        <p className="text-xs text-on-surface-variant leading-relaxed mt-1">
          Select any dock along the river—or pick a dense era below—to inspect
          books and chronological notes.
        </p>
      </div>

      {topEras.length > 0 && (
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant mb-2.5">
            Densest Eras
          </div>
          <div className="space-y-2">
            {topEras.map(cluster => (
              <button
                key={`overview-era-${cluster.key}`}
                type="button"
                onClick={() => onJumpToCluster(cluster.key)}
                className="w-full text-left p-3 rounded-xl bg-surface/80 hover:bg-surface-container border border-outline-variant/45 hover:border-atlas/45 transition-colors flex items-center justify-between gap-3 group cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-mono tabular-nums font-semibold text-atlas">
                    {formatYear(cluster.key)}
                  </div>
                  <div className="text-sm font-display font-semibold text-on-surface truncate group-hover:text-atlas transition-colors">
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

      {spanArcs.length > 0 && (
        <div className="border-t border-outline-variant/45 pt-4">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant mb-2.5">
            <GitBranch
              className="w-3.5 h-3.5 text-atlas shrink-0"
              aria-hidden="true"
            />
            <span>Multi-Era Span Arcs ({spanArcs.length})</span>
          </div>
          <div className="space-y-1.5">
            {spanArcs.slice(0, 6).map(arc => {
              const parentCluster = clusters[arc.fromClusterIndex];
              if (!parentCluster) {
                return null;
              }
              const isSelected = activeSpanArcId === arc.id;
              return (
                <button
                  key={`legend-${arc.id}`}
                  type="button"
                  onClick={() => onSelectSpanArc(arc.id, parentCluster.key)}
                  className={`w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-surface-container-high border-atlas'
                      : 'bg-surface/70 hover:bg-surface-container border-outline-variant/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-on-surface truncate">
                      {arc.bookTitle}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-atlas shrink-0">
                      {arc.durationYears} yrs
                    </span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-on-surface-variant mt-0.5">
                    {formatYear(arc.startYear)} → {formatYear(arc.endYear)}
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
              <h2 className="text-base font-display font-bold text-on-surface group-hover:text-atlas transition-colors">
                {mode === 'published'
                  ? 'Undated Publications Annex'
                  : 'Non-Historical & Timeless Works Annex'}
              </h2>
              <span className="text-xs font-mono tabular-nums text-on-surface-variant">
                ({nonHistoricalBooks.length}{' '}
                {nonHistoricalBooks.length === 1 ? 'book' : 'books'})
              </span>
            </div>
            <p className="text-xs text-on-surface-variant mt-0.5">
              {mode === 'published'
                ? 'Books currently missing a parsed publication year'
                : 'Philosophy, speculative fiction, theory, and works outside a fixed terrestrial era'}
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
            placeholder="Filter timeless works..."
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
                  titleHoverClassName="group-hover:text-atlas"
                  className="rounded-2xl bg-background/60 border border-outline-variant/40 hover:border-atlas/40 hover:bg-surface-container"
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
              No timeless works match &ldquo;{searchQuery}&rdquo;.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
