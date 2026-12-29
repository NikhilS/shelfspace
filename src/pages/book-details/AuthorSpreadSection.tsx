import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Link} from 'react-router-dom';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Sparkles,
  User,
} from 'lucide-react';
import {ArchivalCoverImage} from '../../components/book/ArchivalCoverImage';
import {EditorialProseSkeleton} from './BookDetailsInlineSkeletons';
import {Button} from '../../components/ui/button';
import {LazyMarkdown} from '../../components/ui/lazy-markdown';
import {computeAuthorCanonicalKey} from '../../lib/authorNormalization';
import {trpc} from '../../lib/trpc';
import {toTitleCase} from '../../lib/utils';
import type {Book} from '../../types';
import {ExpandableProse} from './ExpandableProse';

export interface AuthorSpreadSectionProps {
  book: Book;
  libraryId: string;
  backUrl: string;
  bookList?: string[];
  cachedBooks?: Book[];
  canEdit: boolean;
  hasAiPlan: boolean;
  isOnline: boolean;
  isFetchingDetails?: boolean;
  isEnrichingBio: boolean;
  isBookEnrichmentLocked: boolean;
  onTriggerBioEnrichment: () => void;
}

const MAX_SHELF_RAIL_BOOKS = 24;
const SCROLL_EDGE_TOLERANCE_PX = 4;

function normalizeLookup(value: string | undefined | null): string {
  return (value || '').trim().toLowerCase();
}

function compareNaturalTitle(a: Book, b: Book): number {
  return (a.title || '').localeCompare(b.title || '', undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

export function AuthorSpreadSection({
  book,
  libraryId,
  backUrl,
  bookList,
  cachedBooks,
  canEdit,
  hasAiPlan,
  isOnline,
  isFetchingDetails = false,
  isEnrichingBio,
  isBookEnrichmentLocked,
  onTriggerBioEnrichment,
}: AuthorSpreadSectionProps) {
  const hasNamedAuthor = Boolean(
    book.author && book.author.trim() && book.author !== 'Unknown Author',
  );
  const isVirtualShelf = libraryId.startsWith('virtual_');
  const hasWarmLibraryCatalog = Boolean(cachedBooks && cachedBooks.length > 1);

  // When BookDetailsView opens cold (deep link or jump from Reading Room without 1,000-book list),
  // query only books by this author via the dedicated `(authorKey ASC, addedAt DESC)` index.
  const authorSiblingsQuery = trpc.books?.list?.useQuery
    ? trpc.books.list.useQuery(
        {
          libraryId,
          filter: {author: book.author.trim()},
          pageSize: 25,
        },
        {
          enabled: Boolean(
            !hasWarmLibraryCatalog &&
            !isVirtualShelf &&
            hasNamedAuthor &&
            isOnline,
          ),
          staleTime: 1000 * 60 * 5,
        },
      )
    : undefined;

  const effectiveCatalogBooks = useMemo<Book[] | undefined>(() => {
    if (hasWarmLibraryCatalog) {
      return cachedBooks;
    }
    const raw = authorSiblingsQuery?.data;
    if (Array.isArray(raw)) {
      return raw as Book[];
    }
    if (
      raw &&
      typeof raw === 'object' &&
      Array.isArray((raw as {books?: unknown}).books)
    ) {
      return (raw as {books: Book[]}).books;
    }
    return cachedBooks;
  }, [authorSiblingsQuery?.data, cachedBooks, hasWarmLibraryCatalog]);

  const isStreamingAuthorBio = Boolean(
    !book.authorBio &&
    isFetchingDetails &&
    hasNamedAuthor &&
    book.bookDetailsMetadata?.hasAuthorBio !== false &&
    book.enrichmentStatus?.authorBio !== 'unsupported',
  );

  const railRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const {siblingBooks, totalSiblingCount, siblingHeading, viewAllHref} =
    useMemo(() => {
      if (!effectiveCatalogBooks || effectiveCatalogBooks.length === 0) {
        return {
          siblingBooks: [] as Book[],
          totalSiblingCount: 0,
          siblingHeading: '',
          viewAllHref: null as string | null,
        };
      }

      const authorNorm = hasNamedAuthor
        ? computeAuthorCanonicalKey(book.author) || normalizeLookup(book.author)
        : '';
      const seriesRaw =
        book.series && book.series !== 'Standalone'
          ? String(book.series).trim()
          : '';
      const seriesNorm = normalizeLookup(seriesRaw);

      if (!authorNorm && !seriesNorm) {
        return {
          siblingBooks: [] as Book[],
          totalSiblingCount: 0,
          siblingHeading: '',
          viewAllHref: null as string | null,
        };
      }

      const seriesMatches: Book[] = [];
      const authorMatches: Book[] = [];

      for (const candidate of effectiveCatalogBooks) {
        if (!candidate || candidate.id === book.id) {
          continue;
        }
        const candidateSeriesNorm =
          candidate.series && candidate.series !== 'Standalone'
            ? normalizeLookup(String(candidate.series))
            : '';
        if (seriesNorm && candidateSeriesNorm === seriesNorm) {
          seriesMatches.push(candidate);
          continue;
        }
        if (
          authorNorm &&
          (computeAuthorCanonicalKey(candidate.author) ||
            normalizeLookup(candidate.author)) === authorNorm
        ) {
          authorMatches.push(candidate);
        }
      }

      seriesMatches.sort(compareNaturalTitle);
      authorMatches.sort(compareNaturalTitle);

      const allMatches = [...seriesMatches, ...authorMatches];
      if (allMatches.length === 0) {
        return {
          siblingBooks: [] as Book[],
          totalSiblingCount: 0,
          siblingHeading: '',
          viewAllHref: null as string | null,
        };
      }

      const isPureSeries =
        seriesMatches.length > 0 &&
        authorMatches.length === 0 &&
        Boolean(seriesRaw);
      const heading = isPureSeries
        ? `Also in ${seriesRaw} on Your Shelf`
        : hasNamedAuthor
          ? `More by ${toTitleCase(book.author)} on Your Shelf`
          : 'Related on Your Shelf';

      let href: string | null = null;
      if (!isVirtualShelf) {
        if (isPureSeries && seriesRaw) {
          href = `/library/${encodeURIComponent(libraryId)}/collection?q=${encodeURIComponent(seriesRaw)}`;
        } else if (hasNamedAuthor) {
          const params = new URLSearchParams({
            author: book.author,
            filters: 'true',
          });
          href = `/library/${encodeURIComponent(libraryId)}/collection?${params.toString()}`;
        }
      }

      return {
        siblingBooks: allMatches.slice(0, MAX_SHELF_RAIL_BOOKS),
        totalSiblingCount: allMatches.length,
        siblingHeading: heading,
        viewAllHref: href,
      };
    }, [
      book.author,
      book.id,
      book.series,
      effectiveCatalogBooks,
      hasNamedAuthor,
      isVirtualShelf,
      libraryId,
    ]);

  const updateScrollAffordance = useCallback(() => {
    const el = railRef.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    const maxScrollLeft = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > SCROLL_EDGE_TOLERANCE_PX);
    setCanScrollRight(
      maxScrollLeft > SCROLL_EDGE_TOLERANCE_PX &&
        el.scrollLeft < maxScrollLeft - SCROLL_EDGE_TOLERANCE_PX,
    );
  }, []);

  useEffect(() => {
    const el = railRef.current;
    if (!el) {
      return undefined;
    }
    el.scrollLeft = 0;
    updateScrollAffordance();

    const handleScroll = () => updateScrollAffordance();
    el.addEventListener('scroll', handleScroll, {passive: true});

    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        updateScrollAffordance();
      });
      resizeObserver.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', handleScroll);
      resizeObserver?.disconnect();
    };
  }, [book.id, siblingBooks.length, updateScrollAffordance]);

  const scrollRailBy = (direction: -1 | 1) => {
    const el = railRef.current;
    if (!el) {
      return;
    }
    const step = Math.max(220, Math.round(el.clientWidth * 0.72));
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({left: direction * step, behavior: 'smooth'});
    } else {
      el.scrollLeft += direction * step;
    }
  };

  const isHorizontallyScrollable = canScrollLeft || canScrollRight;

  return (
    <section
      aria-label={`About ${toTitleCase(book.author)}`}
      className="border-t border-outline-variant/55 pt-6 sm:pt-7 space-y-6"
    >
      <div className="flex items-start gap-3.5 sm:gap-4">
        <div
          aria-hidden="true"
          className="w-10 h-10 sm:w-11 sm:h-11 rounded-full overflow-hidden shrink-0 border border-tertiary/25 bg-tertiary/10 flex items-center justify-center"
        >
          {hasNamedAuthor ? (
            <span className="font-display font-semibold text-base text-tertiary select-none">
              {toTitleCase(book.author).charAt(0)}
            </span>
          ) : (
            <User className="w-5 h-5 text-tertiary" />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h3 className="font-display text-lg sm:text-xl font-semibold text-on-surface">
              About {toTitleCase(book.author)}
            </h3>

            {!book.authorBio &&
              !isStreamingAuthorBio &&
              canEdit &&
              hasNamedAuthor && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-no-swipe="true"
                  disabled={
                    !isOnline || isEnrichingBio || isBookEnrichmentLocked
                  }
                  title={
                    !isOnline
                      ? 'Unavailable while offline'
                      : isBookEnrichmentLocked
                        ? 'Enrichment already in progress for this book'
                        : undefined
                  }
                  onClick={() => {
                    if (isOnline && !isBookEnrichmentLocked) {
                      onTriggerBioEnrichment();
                    }
                  }}
                  className="gap-1.5 text-xs h-8 px-3 bg-surface"
                >
                  {isEnrichingBio ? (
                    <>
                      <Loader2
                        className="animate-spin w-3.5 h-3.5"
                        aria-hidden="true"
                      />
                      <span>Fetching...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles
                        className="w-3.5 h-3.5 text-tertiary"
                        aria-hidden="true"
                      />
                      <span>{hasAiPlan ? 'Generate Bio' : 'Fetch Bio'}</span>
                    </>
                  )}
                </Button>
              )}
          </div>

          <div className="mt-2.5">
            {book.authorBio ? (
              <ExpandableProse
                resetKey={book.id}
                testId="book-author-bio-prose"
                collapsedClassName="max-h-32 sm:max-h-36"
                proseClassName="text-sm text-on-surface-variant leading-relaxed font-sans max-w-[68ch] [text-wrap:pretty]"
                expandLabel="Read full biography"
                collapseLabel="Show less"
              >
                <div className="markdown-body">
                  <LazyMarkdown>{book.authorBio}</LazyMarkdown>
                </div>
              </ExpandableProse>
            ) : isStreamingAuthorBio ? (
              <EditorialProseSkeleton
                lines={3}
                testId="book-author-bio-skeleton"
              />
            ) : isEnrichingBio ||
              book.enrichmentStatus?.authorBio === 'in_progress' ? (
              <div className="flex items-center gap-2 text-on-surface-variant font-sans text-sm">
                <Loader2 className="animate-spin" size={16} />
                <span>Fetching biography...</span>
              </div>
            ) : (
              <p className="text-on-surface-variant font-sans text-sm italic">
                No author biography added yet.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Self-Contained Horizontal Shelf Tray ("More on Your Shelf") */}
      {siblingBooks.length > 0 && (
        <div
          data-testid="more-on-shelf-strip"
          data-no-swipe="true"
          data-horizontal-scroll="true"
          className="rounded-xl border border-outline-variant/65 bg-surface p-3.5 sm:p-4 space-y-3 shadow-2xs"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-baseline gap-2 min-w-0">
              <h4 className="metadata-eyebrow truncate">{siblingHeading}</h4>
              <span className="font-mono tabular-nums text-[11px] text-on-surface-variant shrink-0">
                {totalSiblingCount}{' '}
                {totalSiblingCount === 1 ? 'volume' : 'volumes'}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {viewAllHref && totalSiblingCount > 3 && (
                <Link
                  to={viewAllHref}
                  data-testid="more-on-shelf-view-all"
                  className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-xs font-sans font-semibold text-tertiary hover:text-primary hover:bg-surface-container-low transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span>View all</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              )}

              {isHorizontallyScrollable && (
                <div
                  className="flex items-center gap-0.5 rounded-lg border border-outline-variant/60 bg-surface-container-low p-0.5"
                  aria-label="Scroll shelf books"
                >
                  <button
                    type="button"
                    data-testid="more-on-shelf-scroll-left"
                    aria-label="Scroll shelf left"
                    disabled={!canScrollLeft}
                    onClick={() => scrollRailBy(-1)}
                    className="inline-flex items-center justify-center w-7 h-7 rounded-md text-on-surface-variant hover:text-primary hover:bg-surface disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    data-testid="more-on-shelf-scroll-right"
                    aria-label="Scroll shelf right"
                    disabled={!canScrollRight}
                    onClick={() => scrollRailBy(1)}
                    className="inline-flex items-center justify-center w-7 h-7 rounded-md text-on-surface-variant hover:text-primary hover:bg-surface disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Recessed Shelf Tray visually & gesture-isolated from full-page mobile swipe */}
          <div className="rounded-lg border border-outline-variant/45 bg-surface-container-low/75 px-2.5 pt-3 pb-2">
            <div
              ref={railRef}
              role="region"
              tabIndex={0}
              aria-label={siblingHeading}
              data-testid="more-on-shelf-rail"
              data-no-swipe="true"
              data-horizontal-scroll="true"
              data-can-scroll-left={canScrollLeft ? 'true' : 'false'}
              data-can-scroll-right={canScrollRight ? 'true' : 'false'}
              className="horizontal-shelf-rail custom-scrollbar flex items-start gap-3 overflow-x-auto snap-x snap-proximity scroll-px-3 pb-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-md"
            >
              {siblingBooks.map(sibling => (
                <Link
                  key={sibling.id}
                  to={`/library/${encodeURIComponent(libraryId)}/book/${encodeURIComponent(sibling.id)}`}
                  state={{
                    from: backUrl,
                    ...(bookList && bookList.length > 0 ? {bookList} : {}),
                  }}
                  className="group snap-start w-[92px] sm:w-[104px] shrink-0 flex flex-col gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-lg"
                >
                  <div className="aspect-[2/3] w-full rounded-lg overflow-hidden border border-outline-variant/60 bg-surface-container shadow-2xs transition-transform duration-150 group-hover:-translate-y-0.5">
                    <ArchivalCoverImage
                      src={sibling.coverUrl}
                      alt={sibling.title}
                      author={sibling.author}
                      publishedYear={sibling.publishedDate}
                      variant="compact"
                      loading="lazy"
                      draggable={false}
                      className="w-full h-full"
                      fallbackClassName="w-full h-full p-2"
                    />
                  </div>
                  <p className="font-sans text-xs font-semibold text-on-surface leading-snug line-clamp-2 group-hover:text-tertiary transition-colors">
                    {toTitleCase(sibling.title)}
                  </p>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
