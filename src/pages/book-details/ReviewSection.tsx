import {useEffect, useRef, useState} from 'react';
import {PenLine} from 'lucide-react';
import {toast} from 'sonner';
import {ReviewListSkeleton} from './BookDetailsInlineSkeletons';
import {Button} from '../../components/ui/button';
import {StarRating} from '../../components/ui/star-rating';
import {Textarea} from '../../components/ui/textarea';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {formatShortDate} from '../../lib/date';
import {useAuth} from '../../stores/authStore';
import type {Book, FirestoreDate} from '../../types';
import type {Review} from './useBook';

export interface ReviewSectionProps {
  libraryId: string;
  book: Book;
  reviews: Review[];
  isLoading?: boolean;
  addReview: (rating: number, text: string) => Promise<void>;
  composerTriggerCount?: number;
}

function formatReviewTimestamp(createdAt: FirestoreDate | string): string {
  if (typeof createdAt === 'string') {
    const parsed = new Date(createdAt);
    return Number.isNaN(parsed.getTime())
      ? 'Just now'
      : formatShortDate(parsed);
  }
  if (createdAt instanceof Date) {
    return Number.isNaN(createdAt.getTime())
      ? 'Just now'
      : formatShortDate(createdAt);
  }
  if (
    typeof createdAt === 'object' &&
    createdAt !== null &&
    'toDate' in createdAt &&
    typeof createdAt.toDate === 'function'
  ) {
    const parsed = createdAt.toDate();
    return Number.isNaN(parsed.getTime())
      ? 'Just now'
      : formatShortDate(parsed);
  }
  return 'Just now';
}

/**
 * Reader Notes & Reviews section supporting both initial review creation
 * (pre-populated with `book.userRating`) and idempotent self-review editing
 * (`Edit Your Note`), backed by single-source optimistic cache upsert in `useBook`.
 */
export function ReviewSection({
  libraryId,
  book,
  reviews,
  isLoading = false,
  addReview,
  composerTriggerCount = 0,
}: ReviewSectionProps) {
  const {user} = useAuth();
  const isOnline = useOnlineStatus();
  const sectionRef = useRef<HTMLElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const ownReview = user ? reviews.find(r => r.userId === user.uid) : undefined;

  const [isReviewing, setIsReviewing] = useState(false);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewText, setReviewText] = useState('');
  const [isSavingReview, setIsSavingReview] = useState(false);

  const openComposer = () => {
    if (!user) {
      return;
    }
    const seedRating =
      ownReview?.rating ??
      (typeof book.userRating === 'number' && book.userRating > 0
        ? book.userRating
        : 0);
    setReviewRating(seedRating);
    setReviewText(ownReview?.text ?? '');
    setIsReviewing(true);
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  useEffect(() => {
    setIsReviewing(false);
    setReviewRating(0);
    setReviewText('');
  }, [book.id]);

  useEffect(() => {
    if (composerTriggerCount <= 0) {
      return;
    }
    sectionRef.current?.scrollIntoView({behavior: 'smooth', block: 'center'});
    if (user) {
      const seedRating =
        ownReview?.rating ??
        (typeof book.userRating === 'number' && book.userRating > 0
          ? book.userRating
          : 0);
      setReviewRating(seedRating);
      setReviewText(ownReview?.text ?? '');
      setIsReviewing(true);
      window.setTimeout(() => {
        textareaRef.current?.focus();
      }, 160);
    }
  }, [composerTriggerCount, book.userRating, ownReview, user]);

  const handleSaveReview = async () => {
    if (!book || !libraryId || !user) {
      return;
    }
    const trimmed = reviewText.trim();
    if (!trimmed) {
      toast.error('Please write a brief note or review');
      return;
    }

    const effectiveRating = reviewRating > 0 ? reviewRating : 5;
    const wasEditingExisting = Boolean(ownReview);

    setIsSavingReview(true);
    setIsReviewing(false);

    try {
      await addReview(effectiveRating, trimmed);
      toast.success(
        !isOnline
          ? wasEditingExisting
            ? 'Note saved offline · will sync online'
            : 'Review saved offline · will sync online'
          : wasEditingExisting
            ? 'Note updated'
            : 'Review added',
      );
    } catch {
      setIsReviewing(true);
      setReviewRating(reviewRating);
      setReviewText(trimmed);
      toast.error('Failed to save review');
    } finally {
      setIsSavingReview(false);
    }
  };

  return (
    <section
      ref={sectionRef}
      data-testid="book-reviews-section"
      aria-label="Reader Notes and Reviews"
      className="border-t border-outline-variant/55 pt-6 sm:pt-7 space-y-4"
    >
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-baseline gap-2.5">
          <h3 className="font-display text-lg sm:text-xl font-semibold text-on-surface">
            Reader Notes &amp; Reviews
          </h3>
          {reviews.length > 0 && (
            <span className="font-mono tabular-nums text-xs text-on-surface-variant">
              ({reviews.length})
            </span>
          )}
        </div>

        {Boolean(user) && !isReviewing && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-no-swipe="true"
            data-testid={ownReview ? 'edit-own-review-btn' : 'write-review-btn'}
            title={
              !isOnline ? 'Saves locally and syncs when online' : undefined
            }
            onClick={openComposer}
            className="min-h-[36px] px-3.5 text-xs font-sans font-semibold rounded-xl gap-1.5 bg-surface"
          >
            <PenLine className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{ownReview ? 'Edit Your Note' : 'Write Review'}</span>
          </Button>
        )}
      </div>

      {Boolean(user) && isReviewing && (
        <div
          data-no-swipe="true"
          className="bg-surface rounded-xl p-4 sm:p-5 border border-outline-variant/70 shadow-2xs space-y-3.5"
        >
          <div
            data-no-swipe="true"
            className="flex items-center justify-between flex-wrap gap-2"
          >
            <span className="metadata-eyebrow text-[10px]">Your Rating</span>
            <StarRating
              interactive
              rating={reviewRating}
              onRatingChange={setReviewRating}
              size="lg"
              label="Review star rating"
            />
          </div>
          <Textarea
            ref={textareaRef}
            value={reviewText}
            onChange={e => setReviewText(e.target.value)}
            placeholder="Capture a favorite passage, takeaway, or what you thought of this book..."
            data-no-swipe="true"
            className="w-full bg-surface-container-low/60 border-outline-variant/70 rounded-lg p-3.5 text-sm text-on-surface min-h-[116px] resize-y"
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-no-swipe="true"
              onClick={() => {
                setIsReviewing(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              data-no-swipe="true"
              onClick={() => void handleSaveReview()}
              disabled={isSavingReview}
              title={
                !isOnline ? 'Saves locally and syncs when online' : undefined
              }
            >
              {isSavingReview
                ? 'Saving...'
                : ownReview
                  ? 'Update Note'
                  : 'Save Review'}
            </Button>
          </div>
        </div>
      )}

      {isLoading && reviews.length === 0 ? (
        <ReviewListSkeleton />
      ) : reviews.length === 0 ? (
        <p className="text-on-surface-variant italic text-sm font-sans">
          No notes or reviews yet. Share your thoughts when you&apos;re ready.
        </p>
      ) : (
        <div className="rounded-xl border border-outline-variant/60 bg-surface divide-y divide-outline-variant/50 px-4 sm:px-5 shadow-2xs">
          {reviews.map(review => {
            const isOwn = Boolean(user && review.userId === user.uid);
            return (
              <article key={review.id} className="py-4">
                <div className="flex items-center justify-between gap-3 mb-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      aria-hidden="true"
                      className="w-9 h-9 rounded-full bg-tertiary/12 border border-tertiary/25 flex items-center justify-center text-tertiary font-display font-semibold text-sm shrink-0"
                    >
                      {review.userName?.charAt(0)?.toUpperCase() || 'U'}
                    </div>
                    <div className="min-w-0">
                      <p className="font-sans text-sm font-semibold text-on-surface truncate flex items-center gap-1.5">
                        <span>{review.userName}</span>
                        {isOwn && (
                          <span className="font-mono text-[10px] uppercase tracking-wider text-tertiary">
                            · You
                          </span>
                        )}
                      </p>
                      {review.rating > 0 && (
                        <div data-no-swipe="true" className="mt-0.5">
                          <StarRating rating={review.rating} size="sm" />
                        </div>
                      )}
                    </div>
                  </div>

                  <span className="font-mono tabular-nums text-[11px] text-on-surface-variant uppercase tracking-wider shrink-0">
                    {formatReviewTimestamp(review.createdAt)}
                  </span>
                </div>

                {review.text && (
                  <p className="text-on-surface font-sans leading-relaxed text-sm whitespace-pre-wrap pl-12 [text-wrap:pretty]">
                    {review.text}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
