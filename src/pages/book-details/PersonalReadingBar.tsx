import {useEffect, useRef, useState} from 'react';
import {Bookmark, BookOpen, CheckCircle2, XCircle, PenLine} from 'lucide-react';
import {toast} from 'sonner';
import {StarRating} from '../../components/ui/star-rating';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {formatShortDate} from '../../lib/date';
import {cn} from '../../lib/utils';
import {useAuth} from '../../stores/authStore';
import type {Book, ReadingStatusValue} from '../../types';

export interface PersonalReadingBarProps {
  book: Book;
  ownReviewRating?: number;
  hasOwnReview?: boolean;
  updateReadingStatus: (
    status: ReadingStatusValue,
    options?: {rating?: number},
  ) => Promise<void>;
  onJumpToReview?: () => void;
}

interface StatusOptionConfig {
  value: Exclude<ReadingStatusValue, 'unset'>;
  label: string;
  shortLabel: string;
  icon: typeof Bookmark;
  activeClassName: string;
}

const STATUS_OPTIONS: readonly StatusOptionConfig[] = [
  {
    value: 'want_to_read',
    label: 'Want to Read',
    shortLabel: 'Want to Read',
    icon: Bookmark,
    activeClassName:
      'bg-surface-container-highest text-on-surface border-outline/60 shadow-2xs',
  },
  {
    value: 'reading',
    label: 'Reading',
    shortLabel: 'Reading',
    icon: BookOpen,
    activeClassName: 'bg-warning/14 text-warning border-warning/40 shadow-2xs',
  },
  {
    value: 'finished',
    label: 'Finished',
    shortLabel: 'Finished',
    icon: CheckCircle2,
    activeClassName: 'bg-success/14 text-success border-success/40 shadow-2xs',
  },
  {
    value: 'abandoned',
    label: 'Abandoned',
    shortLabel: 'Paused',
    icon: XCircle,
    activeClassName: 'bg-error/12 text-error border-error/35 shadow-2xs',
  },
];

function formatReadingTimestamp(
  isoString: string | null | undefined,
): string | null {
  if (!isoString || typeof isoString !== 'string') {
    return null;
  }
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return formatShortDate(parsed);
}

/**
 * Unified Tier-2 Personal Reading Log Bar:
 * Combines 1-tap reading status pills (tapping the active pill resets to `unset`),
 * inline 5-star quick rating (auto-promoting `unset` books to `finished`),
 * personal reading dates (`startedAt` / `finishedAt`), and a direct note jump.
 */
export function PersonalReadingBar({
  book,
  ownReviewRating,
  hasOwnReview = false,
  updateReadingStatus,
  onJumpToReview,
}: PersonalReadingBarProps) {
  const {user} = useAuth();
  const isOnline = useOnlineStatus();
  const [isCommittingPulse, setIsCommittingPulse] = useState(false);
  const pulseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
    };
  }, []);

  const triggerInkPulse = () => {
    setIsCommittingPulse(true);
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
    }
    pulseTimerRef.current = window.setTimeout(() => {
      setIsCommittingPulse(false);
    }, 200);
  };

  const currentStatus: ReadingStatusValue = book.readingStatus || 'unset';
  const effectiveRating =
    typeof book.userRating === 'number' && book.userRating > 0
      ? book.userRating
      : typeof ownReviewRating === 'number' && ownReviewRating > 0
        ? ownReviewRating
        : 0;

  const isDisabled = !user;

  const handleStatusPillClick = async (
    clickedStatus: Exclude<ReadingStatusValue, 'unset'>,
  ) => {
    if (isDisabled) {
      return;
    }
    const nextStatus: ReadingStatusValue =
      currentStatus === clickedStatus ? 'unset' : clickedStatus;
    triggerInkPulse();

    try {
      await updateReadingStatus(
        nextStatus,
        effectiveRating > 0 && nextStatus !== 'unset'
          ? {rating: effectiveRating}
          : undefined,
      );
      toast.success(
        !isOnline
          ? nextStatus === 'unset'
            ? 'Cleared locally · will sync online'
            : 'Saved offline · will sync when online'
          : nextStatus === 'unset'
            ? 'Cleared reading status'
            : 'Reading status updated',
      );
    } catch {
      toast.error('Failed to update status');
    }
  };

  const handleQuickRate = async (newRating: number) => {
    if (isDisabled) {
      return;
    }
    const autoPromoted = currentStatus === 'unset';
    const targetStatus: ReadingStatusValue = autoPromoted
      ? 'finished'
      : currentStatus;
    triggerInkPulse();

    try {
      await updateReadingStatus(targetStatus, {rating: newRating});
      toast.success(
        !isOnline
          ? autoPromoted
            ? 'Marked Finished & rated offline · will sync online'
            : 'Rating saved offline · will sync online'
          : autoPromoted
            ? 'Marked as Finished & rated'
            : 'Rating saved',
      );
    } catch {
      toast.error('Failed to save rating');
    }
  };

  const isBulkRead = book.readMarker === 'bulk';
  const finishedDateLabel = isBulkRead
    ? null
    : formatReadingTimestamp(book.finishedAt);
  const startedDateLabel = formatReadingTimestamp(book.startedAt);
  const dateContextLabel =
    currentStatus === 'finished'
      ? finishedDateLabel
        ? `Finished ${finishedDateLabel}`
        : null
      : startedDateLabel
        ? `Started ${startedDateLabel}`
        : null;

  return (
    <section
      data-testid="personal-reading-bar"
      data-no-swipe="true"
      aria-label="Your reading status and rating"
      className={cn(
        'rounded-2xl border border-outline-variant/70 bg-surface p-3 sm:px-4 sm:py-3 shadow-2xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 transition-transform',
        isCommittingPulse && 'animate-archival-ink-press',
      )}
    >
      {/* Status Pill Group */}
      <div
        role="group"
        aria-label="Reading status"
        data-no-swipe="true"
        className="flex flex-wrap items-center gap-1.5"
      >
        {STATUS_OPTIONS.map(option => {
          const Icon = option.icon;
          const isSelected = currentStatus === option.value;
          return (
            <button
              key={option.value}
              type="button"
              disabled={isDisabled}
              data-no-swipe="true"
              data-testid={`reading-status-pill-${option.value}`}
              aria-pressed={isSelected}
              title={
                isSelected
                  ? !isOnline
                    ? `${option.label} (click to clear · saves offline)`
                    : `${option.label} (click to clear)`
                  : !isOnline
                    ? `Mark as ${option.label} (saves offline)`
                    : `Mark as ${option.label}`
              }
              onClick={() => void handleStatusPillClick(option.value)}
              className={cn(
                'inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 min-h-[38px] font-sans text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-45 disabled:cursor-not-allowed',
                isSelected
                  ? option.activeClassName
                  : 'border-outline-variant/55 bg-surface-container-low/70 text-on-surface-variant hover:bg-surface-container hover:text-on-surface',
              )}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{option.label}</span>
              <span className="sm:hidden">{option.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {/* Inline Quick Star Rating + Reading Date + Note Shortcut */}
      <div
        data-no-swipe="true"
        className="flex flex-wrap items-center justify-between lg:justify-end gap-3 pt-2.5 lg:pt-0 border-t lg:border-t-0 border-outline-variant/45"
      >
        <div className="flex items-center gap-2">
          <span className="metadata-eyebrow text-[10px]">
            {effectiveRating > 0 ? 'Rated' : 'Rate'}
          </span>
          <StarRating
            interactive
            allowHalf={false}
            disabled={isDisabled}
            rating={effectiveRating}
            onRatingChange={r => void handleQuickRate(r)}
            size="md"
            label="Your star rating"
          />
        </div>

        {(dateContextLabel || (user && onJumpToReview)) && (
          <div className="flex items-center gap-2.5">
            {dateContextLabel && (
              <span
                data-testid="personal-reading-date"
                className="font-mono tabular-nums text-[11px] text-on-surface-variant"
              >
                {dateContextLabel}
              </span>
            )}
            {user && onJumpToReview && (
              <button
                type="button"
                data-no-swipe="true"
                data-testid="personal-note-jump-btn"
                onClick={onJumpToReview}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 min-h-[34px] font-sans text-xs font-semibold text-tertiary hover:bg-tertiary/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <PenLine className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{hasOwnReview ? 'Edit note' : 'Add note'}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
