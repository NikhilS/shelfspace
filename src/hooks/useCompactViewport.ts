import {useEffect, useState} from 'react';

function readMatchesMaxWidth(maxWidthPx: number): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia(`(max-width: ${maxWidthPx}px)`).matches;
}

/**
 * Subscribes to `(max-width: <maxWidthPx>px)` so heavy desktop matrix tables
 * and mobile stacked card lists mount exclusively for the active viewport size
 * without doubling DOM nodes on mobile devices.
 */
export function useCompactViewport(maxWidthPx = 767): boolean {
  const [isCompact, setIsCompact] = useState<boolean>(() =>
    readMatchesMaxWidth(maxWidthPx),
  );

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return undefined;
    }

    const query = window.matchMedia(`(max-width: ${maxWidthPx}px)`);
    setIsCompact(query.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setIsCompact(event.matches);
    };

    query.addEventListener('change', handleChange);
    return () => {
      query.removeEventListener('change', handleChange);
    };
  }, [maxWidthPx]);

  return isCompact;
}
