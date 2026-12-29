import {useCallback, useEffect, useRef, useState} from 'react';
import {useParams} from 'react-router-dom';
import {AnimatePresence, m} from 'motion/react';
import {ArrowLeft, BookmarkPlus, Check} from 'lucide-react';
import {Button} from '../components/ui/button';
import {BookLoader} from '../components/ui/loader';
import {BackToLibrary} from '../components/layout/BackToLibrary';
import {cn, toTitleCase} from '../lib/utils';
import {
  DraggableSwipeCard,
  ReadSwipeEmptyState,
  ReadSwipeStatusBanner,
  SwipeBookFace,
  UNDO_SPRING_TRANSITION,
  cardSlotVariants,
} from './read-swipe/ReadSwipeCardDeck';
import {useReadSwipeSession} from './read-swipe/useReadSwipeSession';

export function ReadSwipeView() {
  const {id: libraryId} = useParams<{id: string}>();
  const {
    library,
    books,
    loading,
    isOnline,
    currentBook,
    nextBook,
    synopsisByBookId,
    remainingInQueueCount,
    reviewedCount,
    markedReadCount,
    allUnreadCount,
    recentlyCheckedCount,
    friendlyReturnTime,
    lastSwipe,
    exitDirection,
    transitionMode,
    rewindFromDirection,
    mutationError,
    handleSwipeDecision,
    handleUndoLastSwipe,
    handleBrowseRecentlyCheckedAgain,
  } = useReadSwipeSession(libraryId);

  const [pressedAction, setPressedAction] = useState<
    'skip' | 'want_to_read' | 'read' | null
  >(null);
  const pressTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
      }
    };
  }, []);

  const triggerInkPressDecision = useCallback(
    (action: 'skip' | 'want_to_read' | 'read') => {
      setPressedAction(action);
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
      }
      pressTimerRef.current = window.setTimeout(() => {
        setPressedAction(null);
      }, 200);
      handleSwipeDecision(action);
    },
    [handleSwipeDecision],
  );

  return (
    <div className="flex-1 min-h-0 bg-background text-on-surface flex flex-col">
      <div className="max-w-3xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-6 flex-1 flex flex-col">
        <div className="flex flex-col gap-2.5 border-b border-outline-variant/60 pb-4">
          <div className="flex items-center justify-between gap-2">
            <BackToLibrary
              libraryId={libraryId}
              label={
                library?.name
                  ? `Back to ${toTitleCase(library.name)}`
                  : 'Back to Library'
              }
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <span className="metadata-eyebrow block">Shelf Triage</span>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold text-on-surface tracking-tight mt-0.5">
                Have You Read It?
              </h1>
              <p className="font-sans text-xs sm:text-sm text-on-surface-variant mt-0.5">
                Swipe right to mark a book as read, or swipe left to set it
                aside for a couple of days.
              </p>
            </div>

            <div
              data-testid="swipe-session-stats"
              className="inline-flex items-center self-start sm:self-auto rounded-xl bg-surface-container-low border border-outline-variant/55 px-3 py-1.5 font-mono text-xs font-medium text-on-surface-variant tabular-nums shrink-0"
            >
              <span className="font-semibold text-on-surface">
                {remainingInQueueCount}
              </span>
              &nbsp;Remaining
              <span className="mx-1.5 text-outline-variant">·</span>
              <span className="font-semibold text-on-surface">
                {reviewedCount}
              </span>
              &nbsp;Reviewed
              <span className="mx-1.5 text-outline-variant">·</span>
              <span className="font-semibold text-success">
                {markedReadCount}
              </span>
              &nbsp;Marked Read
            </div>
          </div>
        </div>

        <ReadSwipeStatusBanner
          mutationError={mutationError}
          lastSwipe={lastSwipe}
          isOnline={isOnline}
          onUndoLastSwipe={handleUndoLastSwipe}
        />

        <div className="flex-1 flex flex-col items-center justify-center py-2">
          {loading ? (
            <div className="py-16 flex flex-col items-center gap-3">
              <BookLoader size="md" />
              <p className="font-sans text-xs font-medium text-on-surface-variant">
                Shuffling unread books from your shelves…
              </p>
            </div>
          ) : currentBook ? (
            <div className="w-full max-w-sm sm:max-w-md flex flex-col items-center">
              <div className="relative w-full h-[460px] sm:h-[495px]">
                {nextBook && (
                  <m.div
                    key={`next-${nextBook.id}`}
                    initial={{opacity: 0, scale: 0.93, y: 16}}
                    animate={{opacity: 0.85, scale: 0.96, y: 10}}
                    transition={UNDO_SPRING_TRANSITION}
                    className="absolute inset-0 rounded-2xl border border-outline-variant/60 bg-surface shadow-elevation-1 overflow-hidden pointer-events-none will-change-transform"
                    aria-hidden="true"
                  >
                    <SwipeBookFace
                      book={nextBook}
                      synopsisText={synopsisByBookId[nextBook.id]}
                      isTopCard={false}
                    />
                  </m.div>
                )}

                <AnimatePresence
                  initial={false}
                  custom={{
                    mode: transitionMode,
                    exitDirection,
                    rewindDirection: rewindFromDirection,
                  }}
                >
                  <m.div
                    key={currentBook.id}
                    custom={{
                      mode: transitionMode,
                      exitDirection,
                      rewindDirection: rewindFromDirection,
                    }}
                    variants={cardSlotVariants}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    className="absolute inset-0 z-10 pointer-events-none will-change-transform"
                  >
                    <DraggableSwipeCard
                      book={currentBook}
                      synopsisText={synopsisByBookId[currentBook.id]}
                      isOnline={isOnline}
                      onSwipeDecision={handleSwipeDecision}
                    />
                  </m.div>
                </AnimatePresence>
              </div>

              <div
                className="mt-5 w-full grid grid-cols-3 gap-2.5"
                role="group"
                aria-label="Reading status actions"
              >
                <Button
                  type="button"
                  variant="outline"
                  data-testid="swipe-action-skip"
                  onClick={() => triggerInkPressDecision('skip')}
                  className={cn(
                    'h-11 px-3 rounded-xl font-sans text-xs font-semibold gap-1.5',
                    pressedAction === 'skip' && 'animate-archival-ink-press',
                  )}
                >
                  <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                  <span>Not Yet</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  data-testid="swipe-action-want-to-read"
                  disabled={!isOnline}
                  title={
                    !isOnline
                      ? 'Unavailable while offline'
                      : 'Add to Want to Read (W)'
                  }
                  onClick={() => triggerInkPressDecision('want_to_read')}
                  className={cn(
                    'h-11 px-3 rounded-xl font-sans text-xs font-semibold gap-1.5 border-primary/35 text-primary hover:bg-primary/5 hover:border-primary/60',
                    pressedAction === 'want_to_read' &&
                      'animate-archival-ink-press',
                  )}
                >
                  <BookmarkPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>Want to Read</span>
                </Button>
                <Button
                  type="button"
                  data-testid="swipe-action-read"
                  disabled={!isOnline}
                  title={
                    !isOnline ? 'Unavailable while offline' : 'Mark as Read (→)'
                  }
                  onClick={() => triggerInkPressDecision('read')}
                  className={cn(
                    'h-11 px-3 rounded-xl font-sans text-xs font-semibold gap-1.5 bg-success text-on-success hover:bg-success/90',
                    pressedAction === 'read' && 'animate-archival-ink-press',
                  )}
                >
                  <Check className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
                  <span>I&apos;ve Read It</span>
                </Button>
              </div>
              <p className="mt-2.5 font-sans text-[11px] text-on-surface-variant text-center select-none">
                Drag card or use{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-surface-container border border-outline-variant/60 font-mono text-[10px] text-on-surface">
                  ←
                </kbd>{' '}
                Not Yet ·{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-surface-container border border-outline-variant/60 font-mono text-[10px] text-on-surface">
                  W
                </kbd>{' '}
                Want to Read ·{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-surface-container border border-outline-variant/60 font-mono text-[10px] text-on-surface">
                  →
                </kbd>{' '}
                Read
              </p>
            </div>
          ) : (
            <ReadSwipeEmptyState
              libraryId={libraryId}
              totalBooksCount={books.length}
              allUnreadCount={allUnreadCount}
              recentlyCheckedCount={recentlyCheckedCount}
              reviewedCount={reviewedCount}
              markedReadCount={markedReadCount}
              friendlyReturnTime={friendlyReturnTime}
              onBrowseAgain={handleBrowseRecentlyCheckedAgain}
            />
          )}
        </div>
      </div>
    </div>
  );
}
