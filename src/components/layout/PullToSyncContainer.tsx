import type React from 'react';
import {useRef, useState, useCallback} from 'react';
import {RefreshCw} from 'lucide-react';
import {triggerHaptics} from '../../lib/utils';

export interface PullToSyncContainerProps {
  onSync: () => Promise<void>;
  disabled?: boolean;
  labelIdle?: string;
  labelReady?: string;
  labelSyncing?: string;
  children: React.ReactNode;
}

const PULL_ACTIVATE_THRESHOLD_PX = 68;
const MAX_PULL_DISTANCE_PX = 104;
const DAMPING_FACTOR = 0.45;

export function PullToSyncContainer({
  onSync,
  disabled = false,
  labelIdle = 'Pull to sync shelves',
  labelReady = 'Release to sync',
  labelSyncing = 'Syncing shelves…',
  children,
}: PullToSyncContainerProps) {
  const [phase, setPhase] = useState<'idle' | 'pulling' | 'ready' | 'syncing'>(
    'idle',
  );
  const indicatorRef = useRef<HTMLDivElement | null>(null);
  const isSyncingRef = useRef(false);
  const touchStateRef = useRef<{
    tracking: boolean;
    startY: number;
    startX: number;
    pullDistance: number;
    hapticFired: boolean;
    lockedVertical: boolean;
  }>({
    tracking: false,
    startY: 0,
    startX: 0,
    pullDistance: 0,
    hapticFired: false,
    lockedVertical: false,
  });

  const applyIndicatorOffset = useCallback(
    (offsetPx: number, animateTransition: boolean) => {
      const el = indicatorRef.current;
      if (!el) {
        return;
      }
      el.style.transition = animateTransition
        ? 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1), opacity 160ms ease'
        : 'none';
      if (offsetPx <= 0) {
        el.style.transform = 'translate3d(0, -100%, 0)';
        el.style.opacity = '0';
      } else {
        const clamped = Math.min(offsetPx, MAX_PULL_DISTANCE_PX);
        el.style.transform = `translate3d(0, ${Math.round(clamped - 36)}px, 0)`;
        el.style.opacity = String(
          Math.min(1, Math.max(0.15, clamped / PULL_ACTIVATE_THRESHOLD_PX)),
        );
      }
    },
    [],
  );

  const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    if (
      disabled ||
      isSyncingRef.current ||
      event.touches.length !== 1 ||
      typeof window === 'undefined' ||
      window.scrollY > 2
    ) {
      touchStateRef.current.tracking = false;
      return;
    }

    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        '[role="dialog"], input, textarea, select, [data-no-pull-sync="true"]',
      )
    ) {
      touchStateRef.current.tracking = false;
      return;
    }

    const touch = event.touches[0];
    if (!touch) {
      return;
    }

    touchStateRef.current = {
      tracking: true,
      startY: touch.clientY,
      startX: touch.clientX,
      pullDistance: 0,
      hapticFired: false,
      lockedVertical: false,
    };
  };

  const handleTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    const state = touchStateRef.current;
    if (!state.tracking || disabled || isSyncingRef.current) {
      return;
    }
    if (typeof window !== 'undefined' && window.scrollY > 2) {
      state.tracking = false;
      applyIndicatorOffset(0, false);
      if (phase !== 'idle') {
        setPhase('idle');
      }
      return;
    }

    const touch = event.touches[0];
    if (!touch) {
      return;
    }

    const rawDeltaY = touch.clientY - state.startY;
    const rawDeltaX = touch.clientX - state.startX;

    if (!state.lockedVertical) {
      if (
        Math.abs(rawDeltaX) > 10 &&
        Math.abs(rawDeltaX) > Math.abs(rawDeltaY)
      ) {
        state.tracking = false;
        return;
      }
      if (rawDeltaY < -4) {
        state.tracking = false;
        return;
      }
      if (rawDeltaY > 10) {
        state.lockedVertical = true;
      } else {
        return;
      }
    }

    const damped = Math.max(
      0,
      Math.min(MAX_PULL_DISTANCE_PX, (rawDeltaY - 10) * DAMPING_FACTOR),
    );
    state.pullDistance = damped;
    applyIndicatorOffset(damped, false);

    if (damped >= PULL_ACTIVATE_THRESHOLD_PX) {
      if (!state.hapticFired) {
        state.hapticFired = true;
        triggerHaptics(14);
      }
      if (phase !== 'ready') {
        setPhase('ready');
      }
    } else if (damped > 4) {
      state.hapticFired = false;
      if (phase !== 'pulling') {
        setPhase('pulling');
      }
    }
  };

  const finishPull = async () => {
    const state = touchStateRef.current;
    if (!state.tracking) {
      return;
    }
    state.tracking = false;
    const distance = state.pullDistance;
    state.pullDistance = 0;

    if (
      !disabled &&
      !isSyncingRef.current &&
      distance >= PULL_ACTIVATE_THRESHOLD_PX
    ) {
      isSyncingRef.current = true;
      setPhase('syncing');
      applyIndicatorOffset(48, true);
      try {
        await onSync();
      } finally {
        isSyncingRef.current = false;
        applyIndicatorOffset(0, true);
        setPhase('idle');
      }
    } else {
      applyIndicatorOffset(0, true);
      setPhase('idle');
    }
  };

  const handleTouchCancel = () => {
    touchStateRef.current.tracking = false;
    touchStateRef.current.pullDistance = 0;
    if (!isSyncingRef.current) {
      applyIndicatorOffset(0, true);
      setPhase('idle');
    }
  };

  const statusText =
    phase === 'syncing'
      ? labelSyncing
      : phase === 'ready'
        ? labelReady
        : labelIdle;

  return (
    <div
      data-testid="pull-to-sync-container"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={() => {
        void finishPull();
      }}
      onTouchCancel={handleTouchCancel}
      className="relative flex-1 flex flex-col min-w-0 w-full"
    >
      <div
        ref={indicatorRef}
        data-testid="pull-to-sync-indicator"
        aria-live="polite"
        style={{
          transform: 'translate3d(0, -100%, 0)',
          opacity: 0,
        }}
        className="pointer-events-none fixed top-14 left-0 right-0 z-20 flex justify-center px-4"
      >
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-surface border border-outline-variant/70 shadow-elevation-2 text-xs font-sans font-semibold text-on-surface">
          <RefreshCw
            className={`w-3.5 h-3.5 text-primary shrink-0 ${
              phase === 'syncing'
                ? 'animate-spin'
                : phase === 'ready'
                  ? 'rotate-180 transition-transform duration-150'
                  : 'transition-transform duration-150'
            }`}
          />
          <span>{statusText}</span>
        </div>
      </div>
      {children}
    </div>
  );
}
