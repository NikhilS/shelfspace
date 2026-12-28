import type React from 'react';
import {
  useState,
  useEffect,
  useRef,
  useCallback,
  useImperativeHandle,
} from 'react';
import {
  m,
  useMotionValue,
  useTransform,
  animate,
  type MotionValue,
} from 'motion/react';
import {prefersReducedMotion} from '../../lib/motion';
import {cn, triggerHaptics} from '../../lib/utils';

export interface BookSwipeDeckHandle {
  slidePrev: () => void;
  slideNext: () => void;
  slideTo: (index: number, immediate?: boolean) => void;
}

export interface BookSwipeDeckSlotRenderParams {
  bookId: string;
  index: number;
  offset: -1 | 0 | 1;
  isActive: boolean;
}

export interface BookSwipeDeckProps {
  bookIds: string[];
  activeIndex: number;
  onIndexPreview?: (previewIndex: number) => void;
  onIndexCommit: (committedIndex: number) => void;
  onDragStateChange?: (isDragging: boolean) => void;
  renderSlide: (params: BookSwipeDeckSlotRenderParams) => React.ReactNode;
  className?: string;
  autoHeight?: boolean;
  enablePointerDrag?: boolean;
  variant?: 'card' | 'folio';
  ref?: React.Ref<BookSwipeDeckHandle>;
}

interface TouchGestureState {
  startX: number;
  startY: number;
  lastX: number;
  lastTime: number;
  velocityPxPerSec: number;
  axisLock: 'none' | 'horizontal' | 'vertical';
}

const SPRING_CONFIG = {
  type: 'spring' as const,
  stiffness: 390,
  damping: 39,
  mass: 0.84,
};

const SNAP_BACK_SPRING_CONFIG = {
  type: 'spring' as const,
  stiffness: 430,
  damping: 41,
  mass: 0.8,
};

const EDGE_RESISTANCE_FACTOR = 0.26;
const DIRECTION_LOCK_THRESHOLD_PX = 8;
const DIRECTION_LOCK_RATIO = 1.2;
const DISPLACEMENT_COMMIT_RATIO = 0.19;
const VELOCITY_COMMIT_PX_PER_SEC = 380;
const MIN_VELOCITY_TRAVEL_PX = 22;

export const FOLIO_GUTTER_PX = 12;
export const FOLIO_OS_EDGE_GUARD_PX = 20;

function isInteractiveNoSwipeTarget(
  target: EventTarget | null,
  allowCardClickableTargets = false,
): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  const selector = allowCardClickableTargets
    ? '[data-no-swipe="true"], button, a, input, textarea, select, [role="combobox"], [role="slider"], [role="dialog"]'
    : '[data-no-swipe="true"], button, a, input, textarea, select, [role="button"], [role="combobox"], [role="slider"], [role="dialog"]';
  return Boolean(target.closest(selector));
}

interface FolioSlideProps {
  slot: BookSwipeDeckSlotRenderParams;
  dragX: MotionValue<number>;
  getStridePx: () => number;
  children: React.ReactNode;
}

function FolioSlide({slot, dragX, getStridePx, children}: FolioSlideProps) {
  const slideX = useTransform(dragX, currentDragX => {
    const stride = getStridePx();
    return slot.offset * stride + currentDragX;
  });

  const slideScale = useTransform(dragX, currentDragX => {
    if (prefersReducedMotion()) {
      return 1;
    }
    const stride = Math.max(1, getStridePx());
    const dist = Math.min(1, Math.abs(slot.offset + currentDragX / stride));
    return 1 - dist * 0.028;
  });

  const slideOpacity = useTransform(dragX, currentDragX => {
    if (prefersReducedMotion()) {
      return 1;
    }
    const stride = Math.max(1, getStridePx());
    const dist = Math.min(1, Math.abs(slot.offset + currentDragX / stride));
    return 1 - dist * 0.16;
  });

  const spineShadowOpacity = useTransform(dragX, currentDragX => {
    const stride = Math.max(1, getStridePx());
    const t = Math.min(1, Math.max(0, Math.abs(currentDragX) / stride));
    return 4 * t * (1 - t) * 0.85;
  });

  return (
    <m.div
      data-testid={`book-swipe-slot-${slot.offset}`}
      data-book-id={slot.bookId}
      aria-hidden={!slot.isActive}
      inert={!slot.isActive || undefined}
      style={{
        x: slideX,
        scale: slideScale,
        opacity: slideOpacity,
      }}
      className="absolute inset-0 h-full w-full overflow-hidden bg-background rounded-[inherit] will-change-transform origin-center shadow-sm"
    >
      {children}
      <m.div
        aria-hidden="true"
        style={{opacity: spineShadowOpacity}}
        className="pointer-events-none absolute inset-y-0 left-0 w-4 bg-gradient-to-r from-black/14 to-transparent z-30"
      />
      <m.div
        aria-hidden="true"
        style={{opacity: spineShadowOpacity}}
        className="pointer-events-none absolute inset-y-0 right-0 w-4 bg-gradient-to-l from-black/14 to-transparent z-30"
      />
    </m.div>
  );
}

export function BookSwipeDeck({
  bookIds,
  activeIndex,
  onIndexPreview,
  onIndexCommit,
  onDragStateChange,
  renderSlide,
  className = '',
  autoHeight = false,
  enablePointerDrag = false,
  variant = 'card',
  ref,
}: BookSwipeDeckProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragX = useMotionValue(0);
  const isFolio = variant === 'folio';

  const [deckIndex, setDeckIndex] = useState(() =>
    Math.max(0, Math.min(bookIds.length - 1, activeIndex)),
  );
  const deckIndexRef = useRef(deckIndex);
  deckIndexRef.current = deckIndex;

  const pendingTargetIndexRef = useRef<number | null>(null);
  const activeAnimationRef = useRef<ReturnType<typeof animate> | null>(null);
  const gestureRef = useRef<TouchGestureState | null>(null);
  const mouseGestureRef = useRef<TouchGestureState | null>(null);
  const suppressNextClickRef = useRef(false);
  const isDraggingRef = useRef(false);
  const onDragStateChangeRef = useRef(onDragStateChange);
  onDragStateChangeRef.current = onDragStateChange;

  const notifyDragState = useCallback((nextDragging: boolean) => {
    if (isDraggingRef.current === nextDragging) {
      return;
    }
    isDraggingRef.current = nextDragging;
    onDragStateChangeRef.current?.(nextDragging);
  }, []);

  const stopActiveAnimation = useCallback(() => {
    if (activeAnimationRef.current) {
      activeAnimationRef.current.stop();
      activeAnimationRef.current = null;
    }
  }, []);

  const commitIndexAtomically = useCallback(
    (nextIndex: number) => {
      stopActiveAnimation();
      pendingTargetIndexRef.current = null;
      dragX.jump(0);
      deckIndexRef.current = nextIndex;
      setDeckIndex(nextIndex);
      notifyDragState(false);
      onIndexPreview?.(nextIndex);
      onIndexCommit(nextIndex);
    },
    [
      dragX,
      notifyDragState,
      onIndexCommit,
      onIndexPreview,
      stopActiveAnimation,
    ],
  );

  // Sync deckIndex when activeIndex changes externally (e.g. browser history or URL change)
  useEffect(() => {
    const clamped = Math.max(0, Math.min(bookIds.length - 1, activeIndex));
    if (
      clamped !== deckIndexRef.current &&
      pendingTargetIndexRef.current !== clamped
    ) {
      stopActiveAnimation();
      pendingTargetIndexRef.current = null;
      dragX.jump(0);
      deckIndexRef.current = clamped;
      setDeckIndex(clamped);
      notifyDragState(false);
    }
  }, [
    activeIndex,
    bookIds.length,
    dragX,
    notifyDragState,
    stopActiveAnimation,
  ]);

  useEffect(() => {
    return () => {
      stopActiveAnimation();
      notifyDragState(false);
    };
  }, [notifyDragState, stopActiveAnimation]);

  const getViewportWidth = useCallback((): number => {
    const width = containerRef.current?.clientWidth;
    if (width && width > 0) {
      return width;
    }
    return typeof window !== 'undefined' && window.innerWidth > 0
      ? window.innerWidth
      : 375;
  }, []);

  const getStridePx = useCallback((): number => {
    const width = getViewportWidth();
    return isFolio ? width + FOLIO_GUTTER_PX : width;
  }, [getViewportWidth, isFolio]);

  const animateStepBy = useCallback(
    (delta: -1 | 1, releaseVelocityPxPerSec = 0) => {
      // Finalize any in-flight transition immediately so rapid flicks/keys never drop
      if (pendingTargetIndexRef.current !== null) {
        commitIndexAtomically(pendingTargetIndexRef.current);
      }

      const currentIdx = deckIndexRef.current;
      const targetIdx = currentIdx + delta;
      if (targetIdx < 0 || targetIdx >= bookIds.length) {
        stopActiveAnimation();
        activeAnimationRef.current = animate(dragX, 0, {
          ...SNAP_BACK_SPRING_CONFIG,
          velocity: releaseVelocityPxPerSec,
          onComplete: () => {
            activeAnimationRef.current = null;
            notifyDragState(false);
          },
        });
        return;
      }

      pendingTargetIndexRef.current = targetIdx;
      triggerHaptics(12);
      onIndexPreview?.(targetIdx);

      if (prefersReducedMotion()) {
        commitIndexAtomically(targetIdx);
        return;
      }

      notifyDragState(true);
      const stride = getStridePx();
      const targetX = delta === 1 ? -stride : stride;

      stopActiveAnimation();
      activeAnimationRef.current = animate(dragX, targetX, {
        ...SPRING_CONFIG,
        velocity: releaseVelocityPxPerSec,
        onComplete: () => {
          activeAnimationRef.current = null;
          if (pendingTargetIndexRef.current === targetIdx) {
            commitIndexAtomically(targetIdx);
          } else {
            notifyDragState(false);
          }
        },
      });
    },
    [
      bookIds.length,
      commitIndexAtomically,
      dragX,
      getStridePx,
      notifyDragState,
      onIndexPreview,
      stopActiveAnimation,
    ],
  );

  const slidePrev = useCallback(() => {
    animateStepBy(-1, 0);
  }, [animateStepBy]);

  const slideNext = useCallback(() => {
    animateStepBy(1, 0);
  }, [animateStepBy]);

  const slideTo = useCallback(
    (targetIndex: number, immediate = false) => {
      const clamped = Math.max(0, Math.min(bookIds.length - 1, targetIndex));
      if (
        clamped === deckIndexRef.current &&
        pendingTargetIndexRef.current === null
      ) {
        return;
      }
      const diff = clamped - deckIndexRef.current;
      if (immediate || Math.abs(diff) > 1 || prefersReducedMotion()) {
        commitIndexAtomically(clamped);
        return;
      }
      animateStepBy(diff > 0 ? 1 : -1, 0);
    },
    [animateStepBy, bookIds.length, commitIndexAtomically],
  );

  useImperativeHandle(
    ref,
    () => ({
      slidePrev,
      slideNext,
      slideTo,
    }),
    [slidePrev, slideNext, slideTo],
  );

  const beginGestureAt = (
    clientX: number,
    clientY: number,
  ): TouchGestureState => {
    if (pendingTargetIndexRef.current !== null) {
      commitIndexAtomically(pendingTargetIndexRef.current);
    } else {
      stopActiveAnimation();
    }

    return {
      startX: clientX,
      startY: clientY,
      lastX: clientX,
      lastTime: performance.now(),
      velocityPxPerSec: 0,
      axisLock: 'none',
    };
  };

  const updateGestureAt = (
    gesture: TouchGestureState,
    clientX: number,
    clientY: number,
  ) => {
    const dx = clientX - gesture.startX;
    const dy = clientY - gesture.startY;

    if (gesture.axisLock === 'none') {
      if (
        Math.abs(dx) < DIRECTION_LOCK_THRESHOLD_PX &&
        Math.abs(dy) < DIRECTION_LOCK_THRESHOLD_PX
      ) {
        return;
      }
      if (Math.abs(dx) > Math.abs(dy) * DIRECTION_LOCK_RATIO) {
        gesture.axisLock = 'horizontal';
        notifyDragState(true);
      } else {
        gesture.axisLock = 'vertical';
        return;
      }
    }

    if (gesture.axisLock === 'vertical') {
      return;
    }

    const now = performance.now();
    const dt = now - gesture.lastTime;
    if (dt > 0) {
      const instantVx = ((clientX - gesture.lastX) / dt) * 1000;
      gesture.velocityPxPerSec =
        gesture.velocityPxPerSec * 0.35 + instantVx * 0.65;
      gesture.lastX = clientX;
      gesture.lastTime = now;
    }

    const currentIdx = deckIndexRef.current;
    const isAtStartEdge = currentIdx <= 0 && dx > 0;
    const isAtEndEdge = currentIdx >= bookIds.length - 1 && dx < 0;

    const effectiveDx =
      isAtStartEdge || isAtEndEdge ? dx * EDGE_RESISTANCE_FACTOR : dx;

    dragX.set(effectiveDx);
  };

  const settleGesture = (gesture: TouchGestureState, finalClientX?: number) => {
    if (gesture.axisLock !== 'horizontal') {
      return;
    }

    const dx =
      finalClientX !== undefined ? finalClientX - gesture.startX : dragX.get();
    const vx = gesture.velocityPxPerSec;
    const width = getViewportWidth();
    const currentIdx = deckIndexRef.current;

    const shouldAdvanceNext =
      currentIdx < bookIds.length - 1 &&
      (dx < -width * DISPLACEMENT_COMMIT_RATIO ||
        (dx < -MIN_VELOCITY_TRAVEL_PX && vx < -VELOCITY_COMMIT_PX_PER_SEC));

    const shouldAdvancePrev =
      currentIdx > 0 &&
      (dx > width * DISPLACEMENT_COMMIT_RATIO ||
        (dx > MIN_VELOCITY_TRAVEL_PX && vx > VELOCITY_COMMIT_PX_PER_SEC));

    if (shouldAdvanceNext) {
      animateStepBy(1, vx);
    } else if (shouldAdvancePrev) {
      animateStepBy(-1, vx);
    } else {
      stopActiveAnimation();
      activeAnimationRef.current = animate(dragX, 0, {
        ...SNAP_BACK_SPRING_CONFIG,
        velocity: vx,
        onComplete: () => {
          activeAnimationRef.current = null;
          notifyDragState(false);
        },
      });
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1 || bookIds.length <= 1) {
      gestureRef.current = null;
      return;
    }

    const touch = e.touches[0];
    if (isFolio) {
      const width = getViewportWidth();
      if (
        touch.clientX < FOLIO_OS_EDGE_GUARD_PX ||
        touch.clientX > width - FOLIO_OS_EDGE_GUARD_PX
      ) {
        gestureRef.current = null;
        return;
      }
    }

    if (isInteractiveNoSwipeTarget(e.target, enablePointerDrag)) {
      gestureRef.current = null;
      return;
    }

    gestureRef.current = beginGestureAt(touch.clientX, touch.clientY);
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || e.touches.length !== 1) {
      return;
    }

    const touch = e.touches[0];
    updateGestureAt(gesture, touch.clientX, touch.clientY);
  };

  const finishTouchGesture = (e: React.TouchEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    gestureRef.current = null;

    if (!gesture) {
      return;
    }

    const changedTouch = e.changedTouches[0];
    settleGesture(gesture, changedTouch?.clientX);
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!enablePointerDrag || e.button !== 0 || bookIds.length <= 1) {
      mouseGestureRef.current = null;
      return;
    }

    if (isInteractiveNoSwipeTarget(e.target, true)) {
      mouseGestureRef.current = null;
      return;
    }

    suppressNextClickRef.current = false;
    mouseGestureRef.current = beginGestureAt(e.clientX, e.clientY);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const gesture = mouseGestureRef.current;
    if (!enablePointerDrag || !gesture) {
      return;
    }

    updateGestureAt(gesture, e.clientX, e.clientY);
    if (gesture.axisLock === 'horizontal') {
      suppressNextClickRef.current = true;
    }
  };

  const finishMouseGesture = (e: React.MouseEvent<HTMLDivElement>) => {
    const gesture = mouseGestureRef.current;
    mouseGestureRef.current = null;

    if (!enablePointerDrag || !gesture) {
      return;
    }

    settleGesture(gesture, e.clientX);
  };

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      e.stopPropagation();
      e.preventDefault();
    }
  };

  // Constant O(1) 3-slot window: [prev, active, next]
  const slots: BookSwipeDeckSlotRenderParams[] = [];
  if (deckIndex > 0 && bookIds[deckIndex - 1]) {
    slots.push({
      bookId: bookIds[deckIndex - 1],
      index: deckIndex - 1,
      offset: -1,
      isActive: false,
    });
  }
  if (bookIds[deckIndex]) {
    slots.push({
      bookId: bookIds[deckIndex],
      index: deckIndex,
      offset: 0,
      isActive: true,
    });
  }
  if (deckIndex < bookIds.length - 1 && bookIds[deckIndex + 1]) {
    slots.push({
      bookId: bookIds[deckIndex + 1],
      index: deckIndex + 1,
      offset: 1,
      isActive: false,
    });
  }

  return (
    <div
      ref={containerRef}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={finishTouchGesture}
      onTouchCancel={finishTouchGesture}
      onMouseDown={enablePointerDrag ? handleMouseDown : undefined}
      onMouseMove={enablePointerDrag ? handleMouseMove : undefined}
      onMouseUp={enablePointerDrag ? finishMouseGesture : undefined}
      onMouseLeave={enablePointerDrag ? finishMouseGesture : undefined}
      onClickCapture={enablePointerDrag ? handleClickCapture : undefined}
      onDragStart={enablePointerDrag ? e => e.preventDefault() : undefined}
      data-testid="book-swipe-deck"
      data-variant={variant}
      className={cn(
        'relative w-full overflow-hidden touch-pan-y select-text',
        !autoHeight && 'h-full',
        isFolio && 'bg-surface-container-high/75',
        enablePointerDrag &&
          bookIds.length > 1 &&
          'cursor-grab active:cursor-grabbing',
        className,
      )}
    >
      {isFolio ? (
        <div className="relative h-full w-full">
          {slots.map(slot => (
            <FolioSlide
              key={slot.bookId}
              slot={slot}
              dragX={dragX}
              getStridePx={getStridePx}
            >
              {renderSlide(slot)}
            </FolioSlide>
          ))}
        </div>
      ) : (
        <m.div
          style={{x: dragX}}
          className={cn(
            'relative w-full will-change-transform',
            !autoHeight && 'h-full',
          )}
        >
          {slots.map(slot => {
            const slotPositionClass =
              autoHeight && slot.offset === 0
                ? 'relative w-full overflow-hidden'
                : 'absolute inset-0 h-full w-full overflow-hidden';
            return (
              <div
                key={slot.bookId}
                data-testid={`book-swipe-slot-${slot.offset}`}
                data-book-id={slot.bookId}
                aria-hidden={!slot.isActive}
                inert={!slot.isActive || undefined}
                style={{
                  transform: `translate3d(${slot.offset * 100}%, 0, 0)`,
                }}
                className={slotPositionClass}
              >
                {renderSlide(slot)}
              </div>
            );
          })}
        </m.div>
      )}
    </div>
  );
}
