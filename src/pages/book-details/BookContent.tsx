import {AnimatePresence, m} from 'motion/react';
import {Suspense, lazy, useEffect, useRef, useState} from 'react';
import {Loader2, Sparkles} from 'lucide-react';
import {toast} from 'sonner';
import {BookDetailsContentSkeleton} from '../../components/book/LibrarySkeletons';
import {EditorialProseSkeleton} from './BookDetailsInlineSkeletons';
import {
  BookEnrichmentIndicator,
  EnrichmentStatusCard,
} from '../../components/enrichment';
import {Button} from '../../components/ui/button';
import {MagnifyingBookmarkIllustration} from '../../components/ui/empty-state-illustrations';
import {LazyMarkdown} from '../../components/ui/lazy-markdown';
import {useAppPermissions} from '../../hooks/useAppPermissions';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {buildResponsiveCoverUrl} from '../../lib/coverProxy';
import {EDITORIAL_EASE, usePrefersReducedMotion} from '../../lib/motion';
import {cn} from '../../lib/utils';
import {useAuth} from '../../stores/authStore';
import {
  getSharedCoverLayoutId,
  useCoverTransitionStore,
} from '../../stores/coverTransitionStore';
import type {Book} from '../../types';
import {AuthorSpreadSection} from './AuthorSpreadSection';
import {BookCoverStage} from './BookCoverStage';
import {BookHeader} from './BookHeader';
import {EditionColophon} from './EditionColophon';
import {ExpandableProse} from './ExpandableProse';
import {PersonalReadingBar} from './PersonalReadingBar';
import {ReviewSection} from './ReviewSection';
import {StoryWorldAtlas} from './StoryWorldAtlas';
import {useBook} from './useBook';
import {useBookInsights} from './useBookInsights';

const LazyEditBookForm = lazy(() =>
  import('./EditBookForm').then(mod => ({default: mod.EditBookForm})),
);
const LazyAiInsightsPanel = lazy(() =>
  import('./AiInsightsPanel').then(mod => ({default: mod.AiInsightsPanel})),
);

export interface BookContentProps {
  libraryId: string;
  bookId: string;
  isActive: boolean;
  isMobileFolio?: boolean;
  backUrl?: string;
  bookList?: string[];
  cachedBooks?: Book[];
  onNavigateBack: () => void;
  canEdit: boolean;
}

/**
 * Clean 4-Tier Exhibition Monograph orchestrator for a single book.
 * - Mobile (`isMobileFolio === true`): scrolls inside its folio deck sheet with safe-area bottom clearance.
 * - Desktop (`isMobileFolio === false`): participates in native document scroll with a sticky left cover pedestal.
 */
export function BookContent({
  libraryId,
  bookId,
  isActive,
  isMobileFolio = false,
  backUrl,
  bookList,
  cachedBooks,
  onNavigateBack,
  canEdit: passedCanEdit,
}: BookContentProps) {
  const {user} = useAuth();
  const {hasAiPlan} = useAppPermissions();
  const isOnline = useOnlineStatus();

  const {
    book,
    bookBase,
    bookDetails,
    libraryName,
    reviews,
    isLoading,
    isFetchingDetails,
    isLoadingReviews,
    canEdit,
    deleteBook,
    updateReadingStatus,
    addReview,
    updateBook,
    updateBookOptimistically,
  } = useBook(libraryId, bookId, passedCanEdit, isActive);

  const {
    activeInsight,
    insightContent,
    isGeneratingInsight,
    isEnrichingSynopsis,
    isEnrichingBio,
    isBookEnrichmentLocked,
    bookEnrichment,
    triggerManualEnrichment,
    triggerMissingDetails,
    clearInsight,
    handleGenerateInsight,
  } = useBookInsights(libraryId, book, canEdit);

  const [isEditingDetails, setIsEditingDetails] = useState(false);
  const [composerTriggerCount, setComposerTriggerCount] = useState(0);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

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
    setComposerTriggerCount(0);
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
        <p className="font-display text-lg font-semibold text-on-surface mb-1">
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

  const isStreamingSynopsis = Boolean(
    !book.synopsis &&
    isFetchingDetails &&
    book.bookDetailsMetadata?.hasSynopsis !== false &&
    book.enrichmentStatus?.synopsis !== 'unsupported',
  );
  const isStreamingAuthorBio = Boolean(
    !book.authorBio &&
    isFetchingDetails &&
    book.author &&
    book.author !== 'Unknown Author' &&
    book.bookDetailsMetadata?.hasAuthorBio !== false &&
    book.enrichmentStatus?.authorBio !== 'unsupported',
  );

  const isMissingSynopsis = Boolean(
    !isStreamingSynopsis &&
    !book.synopsis &&
    !book.bookDetailsMetadata?.hasSynopsis &&
    book.enrichmentStatus?.synopsis !== 'unsupported',
  );
  const isMissingAuthorBio = Boolean(
    !isStreamingAuthorBio &&
    !book.authorBio &&
    !book.bookDetailsMetadata?.hasAuthorBio &&
    book.author &&
    book.author !== 'Unknown Author' &&
    book.enrichmentStatus?.authorBio !== 'unsupported',
  );
  const missingDetailsCount =
    (isMissingSynopsis ? 1 : 0) + (isMissingAuthorBio ? 1 : 0);
  const missingDetailsLabel =
    isMissingSynopsis && isMissingAuthorBio
      ? 'a summary and author bio'
      : isMissingSynopsis
        ? 'a summary'
        : 'an author bio';

  const ownReview = user ? reviews.find(r => r.userId === user.uid) : undefined;
  const effectiveBackUrl =
    backUrl ||
    (libraryId.startsWith('virtual_') ? '/' : `/library/${libraryId}`);

  const ambientCoverSrc =
    isActive && book.coverUrl
      ? buildResponsiveCoverUrl(book.coverUrl, 160) || book.coverUrl
      : undefined;

  return (
    <div
      ref={isMobileFolio ? scrollContainerRef : undefined}
      className={cn(
        'relative w-full',
        isMobileFolio && 'h-full overflow-y-auto overscroll-y-contain',
      )}
    >
      {/* Subtle GPU Cover-Derived Studio Aura (Active Slide Only) */}
      {ambientCoverSrc && (
        <div
          aria-hidden="true"
          data-testid="book-ambient-cover-aura"
          className="pointer-events-none absolute inset-x-0 top-0 h-72 sm:h-88 overflow-hidden select-none z-0 [mask-image:linear-gradient(to_bottom,black_0%,rgba(0,0,0,0.42)_55%,transparent_100%)]"
        >
          <img
            src={ambientCoverSrc}
            alt=""
            decoding="async"
            loading="lazy"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover blur-3xl scale-125 saturate-125 opacity-[0.11] dark:opacity-[0.18]"
          />
        </div>
      )}

      <div
        className={cn(
          'layout-page-content relative z-10',
          isMobileFolio
            ? 'pt-5 pb-[calc(2.75rem+env(safe-area-inset-bottom,0px))]'
            : 'py-8 lg:py-10',
        )}
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5 md:gap-9 lg:gap-12 items-start">
          {/* Left Column: Unobstructed Exhibition Cover Stage + Desktop Colophon */}
          <div className="md:col-span-4 md:sticky md:top-28 flex flex-col gap-5 items-center md:items-stretch">
            <BookCoverStage
              book={book}
              isActive={isActive}
              sharedCoverLayoutId={sharedCoverLayoutId}
            />

            <m.div
              initial={shouldRevealEditorialSpread ? {opacity: 0, y: 8} : false}
              animate={{opacity: 1, y: 0}}
              transition={{
                duration: 0.18,
                delay: shouldRevealEditorialSpread ? 0.04 : 0,
                ease: EDITORIAL_EASE,
              }}
              className="hidden md:block w-full"
            >
              <EditionColophon
                book={book}
                libraryId={libraryId}
                libraryName={libraryName}
              />
            </m.div>
          </div>

          {/* Right Column: Monograph Header, Personal Reading Bar & Open-Paper Literary Spread */}
          <m.div
            initial={shouldRevealEditorialSpread ? {opacity: 0, y: 8} : false}
            animate={{opacity: 1, y: 0}}
            transition={{
              duration: 0.2,
              delay: shouldRevealEditorialSpread ? 0.06 : 0,
              ease: EDITORIAL_EASE,
            }}
            className="md:col-span-8 flex flex-col gap-6 sm:gap-7 min-w-0"
          >
            <BookHeader
              book={book}
              canEdit={canEdit}
              onEdit={startEditing}
              libraryId={libraryId}
            />

            <PersonalReadingBar
              book={book}
              ownReviewRating={ownReview?.rating}
              hasOwnReview={Boolean(ownReview)}
              updateReadingStatus={updateReadingStatus}
              onJumpToReview={
                isActive
                  ? () => setComposerTriggerCount(prev => prev + 1)
                  : undefined
              }
            />

            <EnrichmentStatusCard
              variant="book"
              bookState={bookEnrichment}
              libraryId={libraryId}
              canEdit={canEdit}
              hasAiPlan={hasAiPlan}
              isOnline={isOnline}
              missingCount={missingDetailsCount}
              missingLabel={missingDetailsLabel}
              onStart={() => {
                if (isOnline && !isBookEnrichmentLocked) {
                  void triggerMissingDetails();
                }
              }}
            />

            {/* Open-Paper Editorial Synopsis */}
            <section
              aria-label="Synopsis"
              className="border-t border-outline-variant/55 pt-6 sm:pt-7 space-y-3.5"
            >
              <div className="flex items-center justify-between gap-4">
                <h3 className="font-display text-lg sm:text-xl font-semibold text-on-surface">
                  Synopsis
                </h3>

                {!book.synopsis &&
                  !isStreamingSynopsis &&
                  canEdit &&
                  (isBookEnrichmentLocked && !isEnrichingSynopsis ? (
                    <BookEnrichmentIndicator
                      libraryId={libraryId}
                      bookId={book.id}
                      variant="inline-lock"
                      stateOverride={bookEnrichment}
                    />
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={
                        !isOnline ||
                        isEnrichingSynopsis ||
                        isBookEnrichmentLocked
                      }
                      title={
                        !isOnline
                          ? 'Unavailable while offline'
                          : isBookEnrichmentLocked
                            ? 'Enrichment already in progress for this book'
                            : undefined
                      }
                      onClick={() =>
                        isOnline &&
                        !isBookEnrichmentLocked &&
                        void triggerManualEnrichment('synopsis')
                      }
                      data-no-swipe="true"
                      className="gap-1.5 text-xs h-8 px-3 bg-surface"
                    >
                      {isEnrichingSynopsis ? (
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
                          <span>
                            {hasAiPlan ? 'Generate Synopsis' : 'Fetch Synopsis'}
                          </span>
                        </>
                      )}
                    </Button>
                  ))}
              </div>

              <div>
                {book.synopsis ? (
                  <ExpandableProse
                    resetKey={book.id}
                    testId="book-synopsis-prose"
                    collapsedClassName="max-h-52 sm:max-h-56"
                    proseClassName="text-[15px] sm:text-[16px] text-on-surface font-sans leading-[1.72] max-w-[68ch] [text-wrap:pretty]"
                    expandLabel="Read full synopsis"
                    collapseLabel="Show less"
                  >
                    <div className="markdown-body editorial-dropcap">
                      <LazyMarkdown>{book.synopsis}</LazyMarkdown>
                    </div>
                  </ExpandableProse>
                ) : isStreamingSynopsis ? (
                  <EditorialProseSkeleton
                    lines={4}
                    testId="book-synopsis-skeleton"
                  />
                ) : isEnrichingSynopsis ||
                  book.enrichmentStatus?.synopsis === 'in_progress' ? (
                  <div className="flex items-center gap-2 text-on-surface-variant font-sans text-sm">
                    <Loader2 className="animate-spin" size={16} />
                    <span>Fetching synopsis...</span>
                  </div>
                ) : (
                  <p className="text-on-surface-variant font-sans text-sm italic">
                    No synopsis added yet.
                  </p>
                )}
              </div>
            </section>

            {/* Connected Story World, Era & Theme Atlas */}
            <StoryWorldAtlas book={book} libraryId={libraryId} />

            {/* Author Biography + "More on Your Shelf" Sibling Strip */}
            <AuthorSpreadSection
              book={book}
              libraryId={libraryId}
              backUrl={effectiveBackUrl}
              bookList={bookList}
              cachedBooks={cachedBooks}
              canEdit={canEdit}
              hasAiPlan={hasAiPlan}
              isOnline={isOnline}
              isFetchingDetails={isFetchingDetails}
              isEnrichingBio={isEnrichingBio}
              isBookEnrichmentLocked={isBookEnrichmentLocked}
              onTriggerBioEnrichment={() => {
                void triggerManualEnrichment('authorBio');
              }}
            />

            {/* Active-Slot Interactive Companion & Reviews */}
            {isActive && (
              <>
                <Suspense fallback={null}>
                  <LazyAiInsightsPanel
                    hasAiPlan={hasAiPlan}
                    activeInsight={activeInsight}
                    insightContent={insightContent}
                    isGeneratingInsight={isGeneratingInsight}
                    handleGenerateInsight={type => {
                      void handleGenerateInsight(type);
                    }}
                    onClearInsight={clearInsight}
                  />
                </Suspense>

                <ReviewSection
                  libraryId={libraryId}
                  book={book}
                  reviews={reviews}
                  isLoading={isLoadingReviews}
                  addReview={addReview}
                  composerTriggerCount={composerTriggerCount}
                />
              </>
            )}

            {/* Mobile-Demoted Edition & Catalog Colophon */}
            <div className="md:hidden pt-1">
              <EditionColophon
                book={book}
                libraryId={libraryId}
                libraryName={libraryName}
              />
            </div>
          </m.div>
        </div>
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
