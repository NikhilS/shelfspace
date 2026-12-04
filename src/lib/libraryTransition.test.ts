import {describe, it, expect, vi, beforeEach} from 'vitest';
import {
  navigateWithLibraryTransition,
  prepareReturnFromLibraryTransition,
} from './libraryTransition';
import {useCoverTransitionStore} from '../stores/coverTransitionStore';

vi.mock('./routePreload', () => ({
  preloadRouteChunk: vi.fn(),
}));

describe('libraryTransition', () => {
  beforeEach(() => {
    useCoverTransitionStore.getState().resetCoverTransitions();
    Object.defineProperty(window, 'scrollY', {
      value: 720,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  it('arms library banner transition, records Reading Room scrollY, and navigates to /library/:id', () => {
    const mockNavigate = vi.fn();

    navigateWithLibraryTransition({
      navigate: mockNavigate,
      libraryId: 'lib-home-1',
      fromRouteKey: '/',
    });

    const state = useCoverTransitionStore.getState();
    expect(state.activeLibraryTransition?.libraryId).toBe('lib-home-1');
    expect(state.activeLibraryTransition?.originRouteKey).toBe('/');
    expect(state.activeLibraryTransition?.phase).toBe('to-library');
    expect(state.peekRouteScrollOffset('/')).toBe(720);

    expect(mockNavigate).toHaveBeenCalledWith('/library/lib-home-1', {
      state: {from: '/'},
    });

    prepareReturnFromLibraryTransition();
    expect(state.activeLibraryTransition).not.toBeNull();
    expect(
      useCoverTransitionStore.getState().activeLibraryTransition?.phase,
    ).toBe('to-home');
  });

  it('skips FLIP layoutId arming while preserving Reading Room scroll offset under prefers-reduced-motion', () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    const mockNavigate = vi.fn();
    navigateWithLibraryTransition({
      navigate: mockNavigate,
      libraryId: 'lib-home-2',
      fromRouteKey: '/',
    });

    const state = useCoverTransitionStore.getState();
    expect(state.activeLibraryTransition).toBeNull();
    expect(state.peekRouteScrollOffset('/')).toBe(720);
    expect(mockNavigate).toHaveBeenCalledWith('/library/lib-home-2', {
      state: {from: '/'},
    });
  });
});
