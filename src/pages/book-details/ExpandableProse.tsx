import type React from 'react';
import {useCallback, useEffect, useId, useRef, useState} from 'react';
import {ChevronDown} from 'lucide-react';
import {cn} from '../../lib/utils';

export interface ExpandableProseProps {
  resetKey: string;
  collapsedClassName?: string;
  proseClassName?: string;
  expandLabel: string;
  collapseLabel?: string;
  testId?: string;
  children: React.ReactNode;
}

const OVERFLOW_TOLERANCE_PX = 6;

/**
 * Accessible prose disclosure component using `ResizeObserver` to detect real
 * visual overflow and CSS `mask-image` (`linear-gradient(to top, transparent, black 3lh)`)
 * directly on the clamped container so background colors never clash and the
 * high-contrast toggle pill below is never covered by a surface overlay.
 */
export function ExpandableProse({
  resetKey,
  collapsedClassName = 'max-h-48',
  proseClassName,
  expandLabel,
  collapseLabel = 'Show less',
  testId,
  children,
}: ExpandableProseProps) {
  const contentId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);

  const measureOverflow = useCallback(() => {
    const el = containerRef.current;
    if (!el) {
      return;
    }
    if (isExpanded) {
      return;
    }
    const hasHiddenOverflow =
      el.scrollHeight > el.clientHeight + OVERFLOW_TOLERANCE_PX;
    setIsOverflowing(hasHiddenOverflow);
  }, [isExpanded]);

  useEffect(() => {
    setIsExpanded(false);
    setIsOverflowing(false);
  }, [resetKey]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) {
      return undefined;
    }
    measureOverflow();

    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      measureOverflow();
    });
    observer.observe(el);
    if (el.firstElementChild) {
      observer.observe(el.firstElementChild);
    }
    return () => {
      observer.disconnect();
    };
  }, [measureOverflow, resetKey, children]);

  const shouldClamp = !isExpanded;
  const showTeaserMask = shouldClamp && isOverflowing;

  return (
    <div data-testid={testId}>
      <div
        id={contentId}
        ref={containerRef}
        data-testid={testId ? `${testId}-content` : undefined}
        className={cn(
          proseClassName,
          shouldClamp && collapsedClassName,
          shouldClamp && 'overflow-clip',
          showTeaserMask &&
            '[mask-image:linear-gradient(to_top,transparent,black_3lh)]',
        )}
      >
        {children}
      </div>

      {(isOverflowing || isExpanded) && (
        <button
          type="button"
          data-no-swipe="true"
          data-testid={testId ? `${testId}-toggle` : undefined}
          aria-expanded={isExpanded}
          aria-controls={contentId}
          onClick={() => setIsExpanded(prev => !prev)}
          className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-outline-variant/80 bg-surface px-3.5 py-1.5 min-h-[36px] font-sans text-xs font-semibold text-on-surface shadow-2xs hover:bg-surface-container-low hover:border-outline/60 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors cursor-pointer"
        >
          <span>{isExpanded ? collapseLabel : expandLabel}</span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'w-3.5 h-3.5 text-tertiary transition-transform duration-200',
              isExpanded && 'rotate-180',
            )}
          />
        </button>
      )}
    </div>
  );
}
