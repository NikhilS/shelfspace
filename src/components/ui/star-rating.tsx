import type React from 'react';
import {useState} from 'react';
import {Star, StarHalf} from 'lucide-react';
import {cn} from '../../lib/utils';

export interface StarRatingProps {
  rating: number;
  maxStars?: number;
  interactive?: boolean;
  allowHalf?: boolean;
  disabled?: boolean;
  onRatingChange?: (rating: number) => void;
  size?: 'sm' | 'md' | 'lg';
  label?: string;
  className?: string;
}

export function StarRating({
  rating,
  maxStars = 5,
  interactive = false,
  allowHalf = true,
  disabled = false,
  onRatingChange,
  size = 'sm',
  label = 'Star rating',
  className,
}: StarRatingProps) {
  const [hoverRating, setHoverRating] = useState<number | null>(null);

  const starClasses =
    size === 'lg' ? 'w-7 h-7' : size === 'md' ? 'w-5 h-5' : 'w-4 h-4';

  const displayRating =
    interactive && !disabled && hoverRating !== null ? hoverRating : rating;

  const computeStarValue = (
    target: HTMLElement,
    clientX: number,
    starIndex: number,
  ): number => {
    if (!allowHalf) {
      return starIndex;
    }
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0) {
      return starIndex;
    }
    const clickPos = clientX - rect.left;
    const isHalf = clickPos < rect.width / 2;
    return starIndex - (isHalf ? 0.5 : 0);
  };

  const handleInteractiveClick = (
    e: React.MouseEvent<HTMLButtonElement>,
    starIndex: number,
  ) => {
    if (!interactive || disabled || !onRatingChange) {
      return;
    }
    // Keyboard Enter/Space fires click with detail === 0; commit whole starIndex cleanly
    const nextValue =
      e.detail === 0
        ? starIndex
        : computeStarValue(e.currentTarget, e.clientX, starIndex);
    setHoverRating(null);
    onRatingChange(nextValue);
  };

  const handlePointerMove = (
    e: React.PointerEvent<HTMLButtonElement>,
    starIndex: number,
  ) => {
    if (!interactive || disabled || e.pointerType === 'touch') {
      return;
    }
    setHoverRating(computeStarValue(e.currentTarget, e.clientX, starIndex));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!interactive || disabled || !onRatingChange) {
      return;
    }
    const step = allowHalf ? 0.5 : 1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.min(maxStars, Math.max(1, rating + step));
      onRatingChange(next);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = Math.max(1, (rating > 0 ? rating : 1) - step);
      onRatingChange(next);
    } else if (e.key === 'Home') {
      e.preventDefault();
      onRatingChange(1);
    } else if (e.key === 'End') {
      e.preventDefault();
      onRatingChange(maxStars);
    }
  };

  if (!interactive) {
    return (
      <div
        role="img"
        aria-label={
          rating > 0 ? `${rating} out of ${maxStars} stars` : 'Not rated'
        }
        className={cn('inline-flex items-center gap-1 select-none', className)}
      >
        {Array.from({length: maxStars}).map((_, i) => {
          const starNum = i + 1;
          const isHalf = displayRating > starNum - 1 && displayRating < starNum;
          const isEmpty = displayRating <= starNum - 1;

          return (
            <div key={starNum} className="relative" aria-hidden="true">
              <Star
                className={cn(
                  starClasses,
                  !isEmpty && !isHalf
                    ? 'fill-secondary text-secondary'
                    : 'fill-transparent text-outline/55',
                )}
              />
              {isHalf && (
                <StarHalf
                  className={cn(
                    starClasses,
                    'absolute top-0 left-0 fill-secondary text-secondary',
                  )}
                />
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label={label}
      data-no-swipe="true"
      onPointerLeave={() => setHoverRating(null)}
      className={cn('inline-flex items-center gap-0.5 select-none', className)}
    >
      {Array.from({length: maxStars}).map((_, i) => {
        const starNum = i + 1;
        const isHalf = displayRating > starNum - 1 && displayRating < starNum;
        const isEmpty = displayRating <= starNum - 1;

        return (
          <button
            key={starNum}
            type="button"
            disabled={disabled}
            data-no-swipe="true"
            aria-label={`Rate ${starNum} out of ${maxStars} stars`}
            aria-pressed={Math.ceil(rating) === starNum && rating > 0}
            onClick={e => handleInteractiveClick(e, starNum)}
            onPointerMove={e => handlePointerMove(e, starNum)}
            onKeyDown={handleKeyDown}
            className={cn(
              'relative cursor-pointer p-1.5 -m-0.5 rounded-md transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-45',
              !disabled && 'hover:scale-110 active:scale-95',
            )}
          >
            <Star
              className={cn(
                starClasses,
                !isEmpty && !isHalf
                  ? 'fill-secondary text-secondary'
                  : 'fill-transparent text-outline/60',
                !disabled && 'hover:text-secondary/75',
              )}
            />
            {isHalf && (
              <StarHalf
                className={cn(
                  starClasses,
                  'absolute top-1.5 left-1.5 fill-secondary text-secondary pointer-events-none',
                )}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
