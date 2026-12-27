import {AnimatePresence, m} from 'motion/react';
import React, {Suspense, lazy, useState, useEffect} from 'react';
import {useAppPermissions} from '../../hooks/useAppPermissions';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {toast} from 'sonner';
import {cn, toTitleCase} from '../../lib/utils';
import {Badge} from '../../components/ui/badge';
import {Button} from '../../components/ui/button';
import {LazyMarkdown} from '../../components/ui/lazy-markdown';
import {MagnifyingBookmarkIllustration} from '../../components/ui/empty-state-illustrations';
import {BookDetailsContentSkeleton} from '../../components/book/LibrarySkeletons';
import {MonographCoverFallback} from '../../components/book/MonographCoverFallback';
import {
  Loader2,
  User,
  Sparkles,
  Compass,
  MapPin,
  Clock,
  ChevronDown,
} from 'lucide-react';
import {ReviewSection} from './ReviewSection';
import {useBook} from './useBook';
import {BookHeader} from './BookHeader';
import {ReadingStatusSelect} from './ReadingStatusSelect';
import {useBookInsights} from './useBookInsights';
import {
  ARCHIVAL_COVER_SPRING,
  EDITORIAL_EASE,
  usePrefersReducedMotion,
} from '../../lib/motion';
import {
  getSharedCoverLayoutId,
  useCoverTransitionStore,
} from '../../stores/coverTransitionStore';

const LazyEditBookForm = lazy(() =>
  import('./EditBookForm').then(m => ({default: m.EditBookForm})),
);
const LazyAiInsightsPanel = lazy(() =>
  import('./AiInsightsPanel').then(m => ({default: m.AiInsightsPanel})),
);

function formatYear(year: number): string {
  if (year < 0) {
    return `${Math.abs(year)} BCE`;
  }
  return `${year} CE`;
}

function getAdminBadgeClass(level: string): string {
  switch (level) {
    case 'city':
      return 'bg-primary/10 text-primary border-primary/20';
    case 'country':
      return 'bg-tertiary/12 text-tertiary border-tertiary/25';
    default:
      return 'bg-surface-container text-on-surface-variant border-outline-variant/50';
  }
}

interface BookContentProps {
  libraryId: string;
  bookId: string;
  isActive: boolean;
  onNavigateBack: () => void;
  canEdit: boolean;
}

export function BookContent({
  libraryId,
  bookId,
  isActive,
  onNavigateBack,
  canEdit: passedCanEdit,
}: BookContentProps) {
  const {hasAiPlan} = useAppPermissions();
  const isOnline = useOnlineStatus();

  const {
    book,
    bookBase,
    bookDetails,
    reviews,
    isLoading,
    canEdit,
    deleteBook,
    updateReadingStatus,
    addReview,
    updateBook,
    updateBookOptimistically,
    setReviewsOptimistically,
  } = useBook(libraryId, bookId, passedCanEdit, isActive);

  const {
    activeInsight,
    insightContent,
    isGeneratingInsight,
    isEnrichingSynopsis,
    isEnrichingBio,
    triggerManualEnrichment,
    triggerMissingDetails,
    handleGenerateInsight,
  } = useBookInsights(libraryId, book, canEdit);

  const [isEditingDetails, setIsEditingDetails] = useState(false);
  const [isSynopsisExpanded, setIsSynopsisExpanded] = useState(false);
  const [isBioExpanded, setIsBioExpanded] = useState(false);
  const [coverError, setCoverError] = useState(false);
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);

  const isDeckDragging = useCoverTransitionStore(state => state.isDeckDragging);
  const transitionPhase = useCoverTransitionStore(state => {
    const active = state.activeTransition;
    if (!active || active.libraryId !== libraryId || active.bookId !== bookId) {
      return null;
    }
    return active.phase;
  });

  const reducedMotion = usePrefersReducedMotion();
  const sharedCoverLayoutId =
    isActive && !isDeckDragging && transitionPhase && !reducedMotion
      ? getSharedCoverLayoutId(libraryId, bookId)
      : undefined;
  const shouldRevealEditorialSpread =
    isActive && transitionPhase === 'to-detail' && !reducedMotion;

  useEffect(() => {
    setIsEditingDetails(false);
    setIsSynopsisExpanded(false);
    setIsBioExpanded(false);
    setCoverError(false);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [bookId]);

  const handleDeleteBook = async () => {
    if (!book || !libraryId || !canEdit) {
      return;
    }
    try {
      await deleteBook();
      toast.success('Book deleted');
      onNavigateBack();
    } catch {
      toast.error('Failed to delete book');
      throw new Error('Failed to delete book');
    }
  };

  const startEditing = () => {
    if (!isOnline) {
      return;
    }
    setIsEditingDetails(true);
  };

  if (isLoading) {
    return <BookDetailsContentSkeleton />;
  }

  if (!book) {
    return (
      <div className="layout-page-content h-full flex flex-col items-center justify-center text-center py-16">
        <MagnifyingBookmarkIllustration className="mb-3" />
        <p className="font-display text-lg font-semibold text-primary mb-1">
          {!isOnline
            ? 'Not Available Offline Yet'
            : "We Couldn't Find That Book"}
        </p>
        <p className="font-sans text-xs text-on-surface-variant max-w-sm">
          {!isOnline
            ? "This book's details haven't been saved to your device's offline archive yet."
            : 'It may have been moved or removed from this shelf.'}
        </p>
      </div>
    );
  }

  const isMissingSynopsis = Boolean(
    book &&
    !book.synopsis &&
    !book.bookDetailsMetadata?.hasSynopsis &&
    book.enrichmentStatus?.synopsis !== 'unsupported',
  );
  const isMissingAuthorBio = Boolean(
    book &&
    !book.authorBio &&
    !book.bookDetailsMetadata?.hasAuthorBio &&
    book.author &&
    book.author !== 'Unknown Author' &&
    book.enrichmentStatus?.authorBio !== 'unsupported',
  );
  const showMissingDetailsBanner = Boolean(
    canEdit && (isMissingSynopsis || isMissingAuthorBio),
  );
  const isEnrichingAnyDetails = isEnrichingSynopsis || isEnrichingBio;
  const missingDetailsLabel =
    isMissingSynopsis && isMissingAuthorBio
      ? 'synopsis and author biography'
      : isMissingSynopsis
        ? 'synopsis'
        : 'author biography';

  return (
    <div
      ref={scrollContainerRef}
      className="layout-page-content h-full overflow-y-auto overscroll-y-contain"
    >
      <div className="grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-12 items-start">
        {/* Left Column: Edition Showcase & Archival Accession Ledger */}
        <div className="md:col-span-4 md:sticky md:top-6 flex flex-col gap-5 items-center md:items-stretch">
          {sharedCoverLayoutId ? (
            <m.div
              layoutId={sharedCoverLayoutId}
              transition={ARCHIVAL_COVER_SPRING}
              onLayoutAnimationComplete={() => {
                useCoverTransitionStore.getState().markDetailSettled();
              }}
              style={{zIndex: 30}}
              data-testid="book-detail-cover-frame"
              className="aspect-[2/3] w-3/4 max-w-[240px] md:w-full md:max-w-none mx-auto bg-surface-container rounded-xl overflow-hidden book-cover-shadow border border-outline-variant/60 relative flex-shrink-0"
            >
              {/* Subtle book spine crease */}
              <div
                className="absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/20 via-white/20 to-transparent z-10 pointer-events-none"
                aria-hidden="true"
              />
              {book.coverUrl && !coverError ? (
                <img
                  src={book.coverUrl}
                  alt={book.title}
                  onError={() => setCoverError(true)}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <MonographCoverFallback
                  title={book.title}
                  author={book.author}
                  publishedYear={book.publishedDate}
                  variant="card"
                  className="absolute inset-0 p-6"
                />
              )}
              {/* Status Badge */}
              {book.readingStatus && book.readingStatus !== 'unset' && (
                <div
                  data-no-swipe="true"
                  className="absolute top-3.5 right-3.5 shadow-xs z-20"
                >
                  <Badge
                    variant={
                      book.readingStatus === 'want_to_read'
                        ? 'status-to-read'
                        : book.readingStatus === 'reading'
                          ? 'status-reading'
                          : book.readingStatus === 'finished'
                            ? 'status-read'
                            : 'status-abandoned'
                    }
                  >
                    {book.readingStatus === 'want_to_read'
                      ? 'WANT TO READ'
                      : book.readingStatus === 'reading'
                        ? 'READING'
                        : book.readingStatus === 'finished'
                          ? 'FINISHED'
                          : 'ABANDONED'}
                  </Badge>
                </div>
              )}
            </m.div>
          ) : (
            <div
              data-testid="book-detail-cover-frame"
              className="aspect-[2/3] w-3/4 max-w-[240px] md:w-full md:max-w-none mx-auto bg-surface-container rounded-xl overflow-hidden book-cover-shadow border border-outline-variant/60 relative flex-shrink-0"
            >
              {/* Subtle book spine crease */}
              <div
                className="absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/20 via-white/20 to-transparent z-10 pointer-events-none"
                aria-hidden="true"
              />
              {book.coverUrl && !coverError ? (
                <img
                  src={book.coverUrl}
                  alt={book.title}
                  onError={() => setCoverError(true)}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <MonographCoverFallback
                  title={book.title}
                  author={book.author}
                  publishedYear={book.publishedDate}
                  variant="card"
                  className="absolute inset-0 p-6"
                />
              )}
              {/* Status Badge */}
              {book.readingStatus && book.readingStatus !== 'unset' && (
                <div
                  data-no-swipe="true"
                  className="absolute top-3.5 right-3.5 shadow-xs z-20"
                >
                  <Badge
                    variant={
                      book.readingStatus === 'want_to_read'
                        ? 'status-to-read'
                        : book.readingStatus === 'reading'
                          ? 'status-reading'
                          : book.readingStatus === 'finished'
                            ? 'status-read'
                            : 'status-abandoned'
                    }
                  >
                    {book.readingStatus === 'want_to_read'
                      ? 'WANT TO READ'
                      : book.readingStatus === 'reading'
                        ? 'READING'
                        : book.readingStatus === 'finished'
                          ? 'FINISHED'
                          : 'ABANDONED'}
                  </Badge>
                </div>
              )}
            </div>
          )}

          {/* Archival Accession Ledger */}
          <m.dl
            initial={shouldRevealEditorialSpread ? {opacity: 0, y: 8} : false}
            animate={{opacity: 1, y: 0}}
            transition={{
              duration: 0.18,
              delay: shouldRevealEditorialSpread ? 0.04 : 0,
              ease: EDITORIAL_EASE,
            }}
            className="bento-card p-4 w-full divide-y divide-outline-variant/50 text-xs font-sans"
          >
            <div className="py-2 first:pt-0 flex items-center justify-between gap-3">
              <dt className="metadata-eyebrow">Collection</dt>
              <dd className="font-medium text-on-surface text-right">
                {libraryId.startsWith('virtual_') ||
                book.ownershipStatus === 'unowned'
                  ? 'Un-owned'
                  : 'Owned Library'}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="metadata-eyebrow">Publication</dt>
              <dd className="font-mono tabular-nums font-medium text-on-surface text-right">
                {book.publishedDate || 'Unknown'}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="metadata-eyebrow">Format</dt>
              <dd className="capitalize font-medium text-on-surface text-right">
                {book.format || 'Physical'}
              </dd>
            </div>
            <div className="py-2 last:pb-0 flex items-center justify-between gap-3">
              <dt className="metadata-eyebrow">ISBN</dt>
              <dd className="font-mono tabular-nums font-medium text-on-surface text-right truncate max-w-[160px]">
                {book.isbn || 'None listed'}
              </dd>
            </div>
          </m.dl>
        </div>

        {/* Right Column: Magazine Literary Spread */}
        <m.div
          initial={shouldRevealEditorialSpread ? {opacity: 0, y: 8} : false}
          animate={{opacity: 1, y: 0}}
          transition={{
            duration: 0.2,
            delay: shouldRevealEditorialSpread ? 0.06 : 0,
            ease: EDITORIAL_EASE,
          }}
          className="md:col-span-8 flex flex-col gap-6 sm:gap-8 min-w-0"
        >
          <BookHeader
            book={book}
            canEdit={canEdit}
            onEdit={startEditing}
            libraryId={libraryId}
          />

          <ReadingStatusSelect
            libraryId={libraryId}
            bookId={bookId}
            book={book}
            bookBase={bookBase}
            bookDetails={bookDetails}
            canEdit={canEdit}
            updateBookOptimistically={updateBookOptimistically}
            updateReadingStatus={updateReadingStatus}
          />

          {/* Explicit 1-Click Missing Details CTA Banner (Zero Mount Writes) */}
          {showMissingDetailsBanner && (
            <div
              data-testid="book-missing-details-banner"
              data-no-swipe="true"
              className="bento-card bg-surface-container-low px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-tertiary/12 border border-tertiary/25 flex items-center justify-center shrink-0">
                  <Sparkles className="w-3.5 h-3.5 text-tertiary" />
                </div>
                <p className="text-xs sm:text-sm font-sans text-on-surface-variant leading-snug">
                  This record is missing a{' '}
                  <span className="font-medium text-on-surface">
                    {missingDetailsLabel}
                  </span>
                  .
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!isOnline || isEnrichingAnyDetails}
                title={!isOnline ? 'Unavailable while offline' : undefined}
                onClick={() => isOnline && void triggerMissingDetails()}
                data-testid="book-fetch-missing-details-btn"
                className="gap-1.5 h-8 px-3 text-xs font-sans font-semibold shrink-0 cursor-pointer"
              >
                {isEnrichingAnyDetails ? (
                  <>
                    <Loader2 className="animate-spin w-3.5 h-3.5" />
                    <span>Fetching details...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5 text-tertiary" />
                    <span>
                      {hasAiPlan ? 'Enrich Missing Details' : 'Fetch Details'}
                    </span>
                  </>
                )}
              </Button>
            </div>
          )}

          {/* Editorial Synopsis Spread */}
          <section className="bento-card p-5 sm:p-6">
            <div className="flex items-center justify-between gap-4 mb-3.5">
              <h3 className="font-display text-xl font-semibold text-primary">
                Synopsis
              </h3>
              {!book.synopsis && canEdit && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!isOnline || isEnrichingSynopsis}
                  title={!isOnline ? 'Unavailable while offline' : undefined}
                  onClick={() =>
                    isOnline && void triggerManualEnrichment('synopsis')
                  }
                  data-no-swipe="true"
                  className="gap-1.5 text-xs h-8 px-3"
                >
                  {isEnrichingSynopsis ? (
                    <>
                      <Loader2 className="animate-spin w-3.5 h-3.5" />
                      <span>Fetching...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5 text-tertiary" />
                      <span>
                        {hasAiPlan ? 'Generate Synopsis' : 'Fetch Synopsis'}
                      </span>
                    </>
                  )}
                </Button>
              )}
            </div>
            <div>
              {book.synopsis ? (
                <div className="relative">
                  <div
                    className={cn(
                      'text-sm sm:text-[15.5px] text-on-surface/90 font-sans leading-relaxed max-w-[70ch] transition-all duration-200',
                      book.synopsis.length > 400 &&
                        !isSynopsisExpanded &&
                        'max-h-48 overflow-hidden',
                    )}
                  >
                    <div className="markdown-body editorial-dropcap">
                      {isActive ? (
                        <LazyMarkdown>{book.synopsis}</LazyMarkdown>
                      ) : (
                        <p>{book.synopsis}</p>
                      )}
                    </div>
                  </div>
                  {book.synopsis.length > 400 && !isSynopsisExpanded && (
                    <div className="absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-surface via-surface/85 to-transparent pointer-events-none" />
                  )}
                  {book.synopsis.length > 400 && (
                    <button
                      type="button"
                      onClick={() => setIsSynopsisExpanded(!isSynopsisExpanded)}
                      className="mt-2.5 text-xs font-semibold text-primary hover:text-primary/80 flex items-center gap-1.5 transition-colors cursor-pointer py-1"
                    >
                      {isSynopsisExpanded ? 'Show less' : 'Read full synopsis'}
                      <ChevronDown
                        className={cn(
                          'w-3.5 h-3.5 transition-transform duration-200',
                          isSynopsisExpanded && 'rotate-180',
                        )}
                      />
                    </button>
                  )}
                </div>
              ) : isEnrichingSynopsis ||
                book.enrichmentStatus?.synopsis === 'in_progress' ? (
                <div className="flex items-center gap-2 text-on-surface-variant font-sans text-sm">
                  <Loader2 className="animate-spin" size={16} /> Fetching
                  synopsis...
                </div>
              ) : (
                <p className="text-on-surface-variant/80 font-sans text-sm italic">
                  No synopsis added yet.
                </p>
              )}
            </div>
          </section>

          {/* Narrative Setting Split-Row (Where & When) */}
          {(book.geoMetadata || book.temporalMetadata) && (
            <div
              className={cn(
                'grid gap-4',
                book.geoMetadata && book.temporalMetadata
                  ? 'grid-cols-1 lg:grid-cols-2'
                  : 'grid-cols-1',
              )}
            >
              {/* Literary Setting Card */}
              {book.geoMetadata && (
                <section className="bento-card p-5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-outline-variant/50">
                      <h3 className="font-display font-semibold text-base sm:text-lg text-primary truncate">
                        Literary Setting
                      </h3>
                      {book.geoMetadata.isNonEarth && (
                        <Badge
                          variant="outline"
                          size="sm"
                          className="font-label-caps-xs text-[10px] uppercase tracking-wider shrink-0"
                        >
                          Fictional
                        </Badge>
                      )}
                    </div>

                    {book.geoMetadata.isNonEarth ? (
                      <div className="flex items-start gap-2.5 py-1">
                        <Compass className="w-4 h-4 text-tertiary shrink-0 mt-0.5" />
                        <div>
                          <h4 className="font-sans font-semibold text-xs sm:text-sm text-on-surface">
                            Fictional / Non-Earth Realm
                          </h4>
                          <p className="font-sans text-xs text-on-surface-variant mt-1 leading-relaxed">
                            Set in an imagined, fantasy, or non-earth universe.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="divide-y divide-outline-variant/45">
                        {book.geoMetadata.countries &&
                        book.geoMetadata.countries.length > 0 ? (
                          book.geoMetadata.countries.map(country => (
                            <div
                              key={country.countryCode}
                              className="py-2.5 first:pt-0 last:pb-0 flex flex-col justify-between"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-sans font-semibold text-xs sm:text-sm text-on-surface flex items-center gap-1.5 truncate">
                                  <MapPin className="w-3.5 h-3.5 text-tertiary shrink-0" />
                                  {country.name}
                                </span>
                                <Badge
                                  variant="outline"
                                  size="sm"
                                  className={`text-[10px] font-bold tracking-wider uppercase shrink-0 ${getAdminBadgeClass(
                                    'country',
                                  )}`}
                                >
                                  {country.sublocations.length > 0
                                    ? country.macroRegion
                                    : 'Nationwide'}
                                </Badge>
                              </div>
                              {country.sublocations.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5 mt-1.5 pl-5">
                                  {country.sublocations.map(sub => (
                                    <Badge
                                      key={`${country.countryCode}-${sub.name}`}
                                      variant="outline"
                                      size="sm"
                                      className={`text-[10px] font-semibold tracking-wide ${getAdminBadgeClass(
                                        sub.adminLevel,
                                      )}`}
                                    >
                                      {sub.name}
                                    </Badge>
                                  ))}
                                </div>
                              )}
                              {country.rationale && (
                                <p className="font-sans text-xs text-on-surface-variant mt-1 leading-relaxed line-clamp-2 pl-5">
                                  {country.rationale}
                                </p>
                              )}
                            </div>
                          ))
                        ) : (
                          <p className="font-sans text-xs text-on-surface-variant italic py-1">
                            No specific geographical locations mapped yet.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* Temporal Setting Card */}
              {book.temporalMetadata && (
                <section
                  id="book-temporal-setting-section"
                  className="bento-card p-5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-outline-variant/50">
                      <h3 className="font-display font-semibold text-base sm:text-lg text-primary truncate">
                        Temporal Setting
                      </h3>
                      {book.temporalMetadata.isNonHistorical && (
                        <Badge
                          variant="outline"
                          size="sm"
                          className="font-label-caps-xs text-[10px] uppercase tracking-wider shrink-0"
                        >
                          Contemporary
                        </Badge>
                      )}
                    </div>

                    {book.temporalMetadata.isNonHistorical ? (
                      <div
                        id="temporal-non-historical-badge"
                        className="flex items-start gap-2.5 py-1"
                      >
                        <Clock className="w-4 h-4 text-tertiary shrink-0 mt-0.5" />
                        <div>
                          <h4 className="font-sans font-semibold text-xs sm:text-sm text-on-surface">
                            Contemporary Era
                          </h4>
                          <p className="font-sans text-xs text-on-surface-variant mt-1 leading-relaxed">
                            Set in contemporary/modern times without a specific
                            historical era.
                          </p>
                          {book.temporalMetadata.rationale && (
                            <p className="font-sans text-xs text-on-surface-variant/90 mt-2.5 pt-2.5 border-t border-outline-variant/45 leading-relaxed line-clamp-2">
                              &ldquo;{book.temporalMetadata.rationale}&rdquo;
                            </p>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div
                        id="temporal-historical-details"
                        className="space-y-2.5 py-0.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {book.temporalMetadata.eraName && (
                            <h4 className="font-sans font-semibold text-xs sm:text-sm text-on-surface flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5 text-tertiary shrink-0" />
                              <span>{book.temporalMetadata.eraName}</span>
                            </h4>
                          )}
                          <div data-no-swipe="true">
                            <Badge
                              variant="temporal"
                              size="sm"
                              className="text-[11px] font-mono tabular-nums"
                            >
                              {typeof book.temporalMetadata.startYear ===
                                'number' &&
                              typeof book.temporalMetadata.endYear === 'number'
                                ? `${formatYear(book.temporalMetadata.startYear)} – ${formatYear(book.temporalMetadata.endYear)}`
                                : typeof book.temporalMetadata.startYear ===
                                    'number'
                                  ? `Circa ${formatYear(book.temporalMetadata.startYear)}`
                                  : 'Historical Epoch'}
                            </Badge>
                          </div>
                        </div>
                        {book.temporalMetadata.rationale && (
                          <div className="pt-2.5 border-t border-outline-variant/45">
                            <p className="font-sans text-xs text-on-surface-variant leading-relaxed">
                              &ldquo;{book.temporalMetadata.rationale}&rdquo;
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* Author Bio Bento Box */}
          <section className="bento-card p-5 sm:p-6">
            <div className="flex items-start gap-3.5 sm:gap-4">
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-full overflow-hidden shrink-0 border border-tertiary/25 bg-tertiary/10 flex items-center justify-center">
                {book.author && book.author !== 'Unknown Author' ? (
                  <span className="font-display font-semibold text-base text-tertiary select-none">
                    {toTitleCase(book.author).charAt(0)}
                  </span>
                ) : (
                  <User className="w-5 h-5 text-tertiary" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <h3 className="font-display text-base sm:text-lg font-semibold text-primary">
                    About {toTitleCase(book.author)}
                  </h3>
                  {!book.authorBio &&
                    canEdit &&
                    book.author &&
                    book.author !== 'Unknown Author' && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!isOnline || isEnrichingBio}
                        title={
                          !isOnline ? 'Unavailable while offline' : undefined
                        }
                        onClick={() =>
                          isOnline && void triggerManualEnrichment('authorBio')
                        }
                        data-no-swipe="true"
                        className="gap-1.5 text-xs h-7 px-2.5"
                      >
                        {isEnrichingBio ? (
                          <>
                            <Loader2 className="animate-spin w-3 h-3" />
                            <span>Fetching...</span>
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3 h-3 text-tertiary" />
                            <span>
                              {hasAiPlan ? 'Generate Bio' : 'Fetch Bio'}
                            </span>
                          </>
                        )}
                      </Button>
                    )}
                </div>

                <div className="mt-2.5">
                  {book.authorBio ? (
                    <div className="relative">
                      <div
                        className={cn(
                          'text-xs sm:text-sm text-on-surface-variant leading-relaxed font-sans transition-all duration-200',
                          book.authorBio.length > 320 &&
                            !isBioExpanded &&
                            'max-h-24 sm:max-h-28 overflow-hidden',
                        )}
                      >
                        <div className="markdown-body">
                          {isActive ? (
                            <LazyMarkdown>{book.authorBio}</LazyMarkdown>
                          ) : (
                            <p>{book.authorBio}</p>
                          )}
                        </div>
                      </div>
                      {book.authorBio.length > 320 && !isBioExpanded && (
                        <div className="absolute bottom-0 left-0 right-0 h-10 bg-gradient-to-t from-surface via-surface/85 to-transparent pointer-events-none" />
                      )}
                      {book.authorBio.length > 320 && (
                        <button
                          type="button"
                          onClick={() => setIsBioExpanded(!isBioExpanded)}
                          className="mt-1.5 text-xs font-semibold text-primary hover:text-primary/80 flex items-center gap-1 transition-colors cursor-pointer py-0.5"
                        >
                          {isBioExpanded ? 'Show less' : 'Read full biography'}
                          <ChevronDown
                            className={cn(
                              'w-3.5 h-3.5 transition-transform duration-200',
                              isBioExpanded && 'rotate-180',
                            )}
                          />
                        </button>
                      )}
                    </div>
                  ) : isEnrichingBio ||
                    book.enrichmentStatus?.authorBio === 'in_progress' ? (
                    <div className="flex items-center gap-2 text-on-surface-variant font-sans text-xs sm:text-sm">
                      <Loader2 className="animate-spin" size={16} /> Fetching
                      bio...
                    </div>
                  ) : (
                    <p className="text-on-surface-variant/80 font-sans text-xs sm:text-sm italic">
                      No author bio added yet.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* AI Features & Reviews (Mounted on Active Slot Only to Keep Flanking Drag Slots Lightweight) */}
          {isActive && (
            <>
              <Suspense fallback={null}>
                <LazyAiInsightsPanel
                  libraryId={libraryId}
                  book={book}
                  canEdit={canEdit}
                  activeInsight={activeInsight}
                  insightContent={insightContent}
                  isGeneratingInsight={isGeneratingInsight}
                  handleGenerateInsight={handleGenerateInsight}
                />
              </Suspense>

              <ReviewSection
                libraryId={libraryId}
                book={book}
                reviews={reviews}
                setReviewsOptimistically={setReviewsOptimistically}
                canEdit={canEdit}
                addReview={addReview}
              />
            </>
          )}
        </m.div>
      </div>

      <AnimatePresence>
        {isEditingDetails && (
          <Suspense fallback={null}>
            <LazyEditBookForm
              libraryId={libraryId}
              book={book}
              bookBase={bookBase}
              bookDetails={bookDetails}
              updateBook={updateBook}
              updateBookOptimistically={updateBookOptimistically}
              onClose={() => setIsEditingDetails(false)}
              onDelete={handleDeleteBook}
            />
          </Suspense>
        )}
      </AnimatePresence>
    </div>
  );
}
