import {useEffect, useState} from 'react';
import {ArrowUpRight, ChevronDown, ChevronUp} from 'lucide-react';
import {m, AnimatePresence} from 'motion/react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {CompactBookRow} from '@/components/ui/compact-book-row';
import {SearchInput} from '@/components/ui/search-input';
import {Book} from '../../types';
import {TimelineCluster, formatYear} from './TimelineControls';

export interface TimelineEpochDrawerProps {
  libraryId: string | undefined;
  selectedCluster: TimelineCluster | null;
  onClose: () => void;
}

export function TimelineDesktopEpochDrawer({
  libraryId,
  selectedCluster,
  onClose,
}: TimelineEpochDrawerProps) {
  return (
    <AnimatePresence>
      {selectedCluster && (
        <m.aside
          key="desktop-epoch-drawer"
          aria-label={`Selected epoch: ${selectedCluster.label}`}
          initial={{opacity: 0, x: 20}}
          animate={{opacity: 1, x: 0}}
          exit={{opacity: 0, x: 20}}
          className="hidden lg:flex lg:col-span-4 bg-surface-container-low rounded-3xl p-6 border border-outline-variant/60 sticky top-24 max-h-[calc(100vh-120px)] flex-col shadow-xs"
        >
          <div className="flex items-start justify-between gap-4 pb-4 mb-4 border-b border-outline-variant/50">
            <div>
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
              className="text-xs font-sans font-semibold text-on-surface-variant hover:text-on-surface px-2.5 py-1.5 rounded-lg border border-outline-variant/50 hover:bg-surface-container transition-colors cursor-pointer"
            >
              Close
            </button>
          </div>

          <div className="overflow-y-auto space-y-3 pr-1 flex-1">
            {selectedCluster.books.map(book => {
              const startY = book.temporalMetadata?.startYear;
              const endY = book.temporalMetadata?.endYear;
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
                      {book.temporalMetadata?.eraName && (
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
                    book.temporalMetadata?.rationale ? (
                      <p className="line-clamp-2">
                        {book.temporalMetadata.rationale}
                      </p>
                    ) : undefined
                  }
                />
              );
            })}
          </div>
        </m.aside>
      )}
    </AnimatePresence>
  );
}

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return false;
    }
    return window.matchMedia('(max-width: 1023px)').matches;
  });

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return undefined;
    }
    const mql = window.matchMedia('(max-width: 1023px)');
    const update = () => setIsMobile(mql.matches);
    update();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', update);
      return () => mql.removeEventListener('change', update);
    }
    mql.addListener(update);
    return () => mql.removeListener(update);
  }, []);

  return isMobile;
}

export function TimelineMobileEpochSheet({
  libraryId,
  selectedCluster,
  onClose,
}: TimelineEpochDrawerProps) {
  const isMobile = useIsMobileViewport();
  return (
    <Dialog
      open={isMobile && Boolean(selectedCluster)}
      onOpenChange={open => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent
        aria-label={
          selectedCluster ? `Epoch books: ${selectedCluster.label}` : undefined
        }
        overlayClassName="lg:hidden"
        className="lg:hidden top-auto bottom-0 left-0 right-0 translate-x-0 translate-y-0 w-full max-w-none max-h-[82vh] bg-surface-container-low border-x-0 border-b-0 border-t border-outline-variant/60 rounded-t-3xl rounded-b-none p-5 flex flex-col shadow-2xl"
      >
        <div
          aria-hidden="true"
          className="w-10 h-1.5 rounded-full bg-outline-variant/60 mx-auto mb-2 shrink-0"
        />
        {selectedCluster && (
          <>
            <DialogHeader className="text-left pb-3.5 mb-1 border-b border-outline-variant/50 pr-8 shrink-0">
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
              <DialogTitle className="text-lg font-display font-bold text-on-surface mt-0.5">
                {selectedCluster.label}
              </DialogTitle>
              <DialogDescription className="text-xs font-mono tabular-nums text-on-surface-variant">
                {selectedCluster.maxYear > selectedCluster.minYear
                  ? `Span: ${formatYear(selectedCluster.minYear)} – ${formatYear(selectedCluster.maxYear)}`
                  : `${selectedCluster.books.length} ${selectedCluster.books.length === 1 ? 'book' : 'books'} in this era`}
              </DialogDescription>
            </DialogHeader>

            <div className="overflow-y-auto space-y-2.5 pr-1 flex-1 pb-4">
              {selectedCluster.books.map(book => {
                const startY = book.temporalMetadata?.startYear;
                const endY = book.temporalMetadata?.endYear;
                const hasStartY = typeof startY === 'number';
                const hasEndY = typeof endY === 'number';
                const hasMultiYearSpan = hasStartY && hasEndY && endY > startY;

                return (
                  <CompactBookRow
                    key={`sheet-${book.id}`}
                    title={book.title}
                    author={book.author}
                    coverUrl={book.coverUrl}
                    publishedYear={book.publishedDate}
                    coverSize="sm"
                    to={`/library/${book.libraryId || libraryId}/book/${book.id}`}
                    titleHoverClassName="group-hover:text-atlas"
                    className="rounded-2xl bg-background/80 hover:bg-surface-container border border-outline-variant/40"
                    trailing={
                      <ArrowUpRight className="w-3.5 h-3.5 text-on-surface-variant mt-0.5" />
                    }
                    meta={
                      hasStartY ? (
                        <div className="text-[11px] font-mono tabular-nums font-semibold text-atlas">
                          {hasMultiYearSpan && hasEndY
                            ? `${formatYear(startY)} – ${formatYear(endY)} (${endY - startY} yrs)`
                            : formatYear(startY)}
                        </div>
                      ) : undefined
                    }
                    excerpt={
                      book.temporalMetadata?.rationale ? (
                        <p className="line-clamp-2">
                          {book.temporalMetadata.rationale}
                        </p>
                      ) : undefined
                    }
                  />
                );
              })}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export interface TimelineNonHistoricalAnnexProps {
  libraryId: string | undefined;
  nonHistoricalBooks: Book[];
  filteredNonHistorical: Book[];
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
}

export function TimelineNonHistoricalAnnex({
  libraryId,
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
          className="flex items-center gap-3 text-left cursor-pointer group"
        >
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-display font-bold text-on-surface group-hover:text-atlas transition-colors">
                Non-Historical &amp; Timeless Works Annex
              </h2>
              <span className="text-xs font-mono tabular-nums text-on-surface-variant">
                ({nonHistoricalBooks.length}{' '}
                {nonHistoricalBooks.length === 1 ? 'book' : 'books'})
              </span>
            </div>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Philosophy, speculative fiction, theory, and works outside a fixed
              terrestrial era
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
