import {useEffect, useState} from 'react';

/**
 * Editorial deceleration curve used across layout reveals and page settles.
 */
export const EDITORIAL_EASE: [number, number, number, number] = [
  0.16, 1, 0.3, 1,
];

/**
 * Snappy tactile spring for segmented tab pills and compact interactive toggles.
 */
export const TACTILE_SPRING = {
  type: 'spring' as const,
  stiffness: 500,
  damping: 38,
};

/**
 * Shared-element book cover morph spring (shelf <-> book detail spread).
 */
export const ARCHIVAL_COVER_SPRING = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 36,
  mass: 0.85,
};

/**
 * Standard editorial settle transition for headers and workspace panes.
 */
export const SETTLE_TRANSITION = {
  duration: 0.18,
  ease: EDITORIAL_EASE,
};

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * Point-in-time check for OS reduced-motion preference (safe in SSR and jsdom).
 */
export function prefersReducedMotion(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/**
 * Reactive hook tracking `(prefers-reduced-motion: reduce)` across live OS changes.
 */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => prefersReducedMotion());

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return undefined;
    }

    const mediaQuery = window.matchMedia(REDUCED_MOTION_QUERY);
    setReduced(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setReduced(event.matches);
    };

    mediaQuery.addEventListener('change', handleChange);
    return () => {
      mediaQuery.removeEventListener('change', handleChange);
    };
  }, []);

  return reduced;
}
