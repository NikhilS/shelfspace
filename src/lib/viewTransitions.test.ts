import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import type {NavigateFunction} from 'react-router-dom';
import {navigateWithViewTransition} from './viewTransitions';

function setDocumentStartViewTransition(value: unknown): void {
  Object.defineProperty(document, 'startViewTransition', {
    value,
    configurable: true,
    writable: true,
  });
}

describe('navigateWithViewTransition', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    document,
    'startViewTransition',
  );
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '<main id="main-content" tabindex="-1"></main>';
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    if (originalDescriptor) {
      Object.defineProperty(
        document,
        'startViewTransition',
        originalDescriptor,
      );
    } else {
      Reflect.deleteProperty(document, 'startViewTransition');
    }
    window.matchMedia = originalMatchMedia;
    document.body.innerHTML = '';
  });

  it('wraps route navigation in document.startViewTransition when supported and routes abandoned focus to #main-content', async () => {
    const navigate = vi.fn() as unknown as NavigateFunction;
    let resolveFinished!: () => void;
    const finished = new Promise<void>(resolve => {
      resolveFinished = resolve;
    });

    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return {finished};
    });
    setDocumentStartViewTransition(startViewTransition);

    navigateWithViewTransition(navigate, '/library/lib-1');

    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('/library/lib-1', {});

    resolveFinished();
    await finished;
    await Promise.resolve();

    expect(document.activeElement).toBe(
      document.getElementById('main-content'),
    );
  });

  it('skips document.startViewTransition when prefers-reduced-motion: reduce is active', () => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    const navigate = vi.fn() as unknown as NavigateFunction;
    const startViewTransition = vi.fn();
    setDocumentStartViewTransition(startViewTransition);

    navigateWithViewTransition(navigate, '/reading/timeline');

    expect(startViewTransition).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/reading/timeline', {});
  });

  it('falls back cleanly when document.startViewTransition is unavailable', () => {
    setDocumentStartViewTransition(undefined);
    const navigate = vi.fn() as unknown as NavigateFunction;

    navigateWithViewTransition(navigate, '/reading/map', {replace: true});

    expect(navigate).toHaveBeenCalledWith('/reading/map', {replace: true});
  });
});
