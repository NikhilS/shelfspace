import {flushSync} from 'react-dom';
import type {NavigateFunction, NavigateOptions, To} from 'react-router-dom';
import {prefersReducedMotion} from './motion';

interface ViewTransitionLike {
  finished: Promise<void>;
}

type DocumentWithViewTransition = Document & {
  startViewTransition?: (
    updateCallback: () => void | Promise<void>,
  ) => ViewTransitionLike;
};

export interface ViewTransitionNavigateOptions extends NavigateOptions {
  /**
   * When true (default), shifts programmatic focus to `#main-content` after the
   * transition settles if focus was abandoned on `document.body`.
   */
  routeFocusToMain?: boolean;
}

function focusMainLandmarkIfAbandoned(): void {
  if (typeof document === 'undefined') {
    return;
  }
  const active = document.activeElement;
  const isAbandoned =
    !active ||
    active === document.body ||
    active === document.documentElement ||
    !document.contains(active);
  if (!isAbandoned) {
    return;
  }
  const main = document.getElementById('main-content');
  if (main && typeof main.focus === 'function') {
    main.focus({preventScroll: true});
  }
}

/**
 * Progressive enhancement wrapper around `document.startViewTransition()` for hub
 * route crossfades. Automatically falls back to instant React Router navigation
 * when unsupported or when the user prefers reduced motion, and preserves keyboard
 * focus routing per WCAG guidance.
 */
export function navigateWithViewTransition(
  navigate: NavigateFunction,
  to: To,
  options?: ViewTransitionNavigateOptions,
): void {
  const {routeFocusToMain = true, ...routerOptions} = options ?? {};
  const doc =
    typeof document !== 'undefined'
      ? (document as DocumentWithViewTransition)
      : undefined;

  if (
    !doc ||
    typeof doc.startViewTransition !== 'function' ||
    prefersReducedMotion()
  ) {
    void navigate(to, routerOptions);
    if (routeFocusToMain) {
      queueMicrotask(focusMainLandmarkIfAbandoned);
    }
    return;
  }

  try {
    const transition = doc.startViewTransition(() => {
      flushSync(() => {
        void navigate(to, routerOptions);
      });
    });
    if (routeFocusToMain) {
      void Promise.resolve(transition.finished).finally(() => {
        focusMainLandmarkIfAbandoned();
      });
    }
  } catch {
    void navigate(to, routerOptions);
    if (routeFocusToMain) {
      queueMicrotask(focusMainLandmarkIfAbandoned);
    }
  }
}
