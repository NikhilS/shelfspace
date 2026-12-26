import {useEffect, useRef} from 'react';

interface ModalStackEntry {
  id: string;
  onDismiss: () => void;
}

const activeModalStack: ModalStackEntry[] = [];
const suppressedModalPopIds = new Set<string>();
let modalCounter = 0;
let popstateListenerAttached = false;

export interface UseModalBackDismissOptions {
  forceEnable?: boolean;
}

export function isTouchCapableEnvironment(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) {
    return true;
  }
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(pointer: coarse)').matches;
  }
  return false;
}

function extractHistoryModalId(state: unknown): string | null {
  if (
    state &&
    typeof state === 'object' &&
    '__bookishModalId' in state &&
    typeof (state as {__bookishModalId?: unknown}).__bookishModalId === 'string'
  ) {
    return (state as {__bookishModalId: string}).__bookishModalId;
  }
  return null;
}

function handleGlobalPopState(): void {
  if (activeModalStack.length === 0) {
    suppressedModalPopIds.clear();
    return;
  }

  const currentTop = activeModalStack[activeModalStack.length - 1];
  if (!currentTop) {
    return;
  }

  if (suppressedModalPopIds.has(currentTop.id)) {
    suppressedModalPopIds.delete(currentTop.id);
    return;
  }

  const poppedEntry = activeModalStack.pop();
  if (poppedEntry) {
    poppedEntry.onDismiss();
  }
}

function ensurePopstateListener(): void {
  if (popstateListenerAttached || typeof window === 'undefined') {
    return;
  }
  window.addEventListener('popstate', handleGlobalPopState);
  popstateListenerAttached = true;
}

export function resetModalBackStackForTests(): void {
  activeModalStack.length = 0;
  suppressedModalPopIds.clear();
}

/**
 * Intercepts Android's system Back gesture (`popstate`) while a modal or
 * bottom sheet is open so swiping Back dismisses the top overlay instead of
 * navigating away from the current screen.
 */
export function useDialogBackDismiss(
  isOpen: boolean,
  onDismiss: () => void,
  options?: UseModalBackDismissOptions,
): void {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const forceEnable = options?.forceEnable ?? false;

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') {
      return undefined;
    }

    const shouldArm = forceEnable || isTouchCapableEnvironment();
    if (!shouldArm) {
      return undefined;
    }

    ensurePopstateListener();

    modalCounter += 1;
    const modalId = `bookish-modal-${modalCounter}`;
    let closedViaPopState = false;

    const entry: ModalStackEntry = {
      id: modalId,
      onDismiss: () => {
        closedViaPopState = true;
        onDismissRef.current();
      },
    };
    activeModalStack.push(entry);

    const baseState =
      window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as Record<string, unknown>)
        : {};

    try {
      window.history.pushState(
        {...baseState, __bookishModalId: modalId},
        '',
        window.location.href,
      );
    } catch {
      // Ignore history push restrictions in sandboxed environments
    }

    return () => {
      const idx = activeModalStack.findIndex(item => item.id === modalId);
      if (idx !== -1) {
        activeModalStack.splice(idx, 1);
      }

      if (closedViaPopState) {
        return;
      }

      const activeHistoryModalId = extractHistoryModalId(window.history.state);
      if (activeHistoryModalId === modalId) {
        suppressedModalPopIds.add(modalId);
        try {
          window.history.back();
        } catch {
          suppressedModalPopIds.delete(modalId);
        }
      }
    };
  }, [isOpen, forceEnable]);
}
