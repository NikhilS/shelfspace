import {describe, expect, it, vi} from 'vitest';
import {act, renderHook} from '@testing-library/react';
import {
  ARCHIVAL_COVER_SPRING,
  EDITORIAL_EASE,
  SETTLE_TRANSITION,
  TACTILE_SPRING,
  prefersReducedMotion,
  usePrefersReducedMotion,
} from './motion';

describe('motion grammar and reactive reduced-motion hook', () => {
  it('exports unified spring and easing constants', () => {
    expect(EDITORIAL_EASE).toEqual([0.16, 1, 0.3, 1]);
    expect(TACTILE_SPRING).toEqual({
      type: 'spring',
      stiffness: 500,
      damping: 38,
    });
    expect(ARCHIVAL_COVER_SPRING.type).toBe('spring');
    expect(SETTLE_TRANSITION.ease).toEqual(EDITORIAL_EASE);
  });

  it('reacts to live prefers-reduced-motion MediaQueryList changes', () => {
    let matches = false;
    let changeHandler: ((event: MediaQueryListEvent) => void) | null = null;

    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      get matches() {
        return matches;
      },
      media: query,
      addEventListener: (
        _event: string,
        cb: (event: MediaQueryListEvent) => void,
      ) => {
        changeHandler = cb;
      },
      removeEventListener: vi.fn(),
    }));

    try {
      expect(prefersReducedMotion()).toBe(false);
      const {result} = renderHook(() => usePrefersReducedMotion());
      expect(result.current).toBe(false);

      act(() => {
        matches = true;
        changeHandler?.({matches: true} as MediaQueryListEvent);
      });
      expect(result.current).toBe(true);
      expect(prefersReducedMotion()).toBe(true);
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});
