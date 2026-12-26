import {useEffect, useRef} from 'react';

interface DialogStackEntry {
  id: string;
  onDismiss: () => void;
}

const activeDialogStack: DialogStackEntry[] = [];
const suppressedDialogPopIds = new Set<string>();
let dialogCounter = 0;
let popstateListenerAttached = false;

export interface UseDialogBackDismissOptions {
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

function extractHistoryDialogId(state: unknown): string | null {
  if (
    state &&
    typeof state === 'object' &&
    '__bookishDialogId' in state &&
    typeof (state as {__bookishDialogId?: unknown}).__bookishDialogId ===
      'string'
  ) {
    return (state as {__bookishDialogId: string}).__bookishDialogId;
  }
  return null;
}

function handleGlobalPopState(): void {
  if (activeDialogStack.length === 0) {
    suppressedDialogPopIds.clear();
    return;
  }

  const currentTop = activeDialogStack[activeDialogStack.length - 1];
  if (!currentTop) {
    return;
  }

  if (suppressedDialogPopIds.has(currentTop.id)) {
    suppressedDialogPopIds.delete(currentTop.id);
    return;
  }

  const poppedEntry = activeDialogStack.pop();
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

export function resetDialogBackStackForTests(): void {
  activeDialogStack.length = 0;
  suppressedDialogPopIds.clear();
}

/**
 * Intercepts Android's system Back gesture (`popstate`) while a dialog or
 * bottom sheet is open so swiping Back dismisses the top overlay instead of
 * navigating away from the current screen.
 */
export function useDialogBackDismiss(
  isOpen: boolean,
  onDismiss: () => void,
  options?: UseDialogBackDismissOptions,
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

    dialogCounter += 1;
    const dialogId = `bookish-dialog-${dialogCounter}`;
    let closedViaPopState = false;

    const entry: DialogStackEntry = {
      id: dialogId,
      onDismiss: () => {
        closedViaPopState = true;
        onDismissRef.current();
      },
    };
    activeDialogStack.push(entry);

    const baseState =
      window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as Record<string, unknown>)
        : {};

    try {
      window.history.pushState(
        {...baseState, __bookishDialogId: dialogId},
        '',
        window.location.href,
      );
    } catch {
      // Ignore history push restrictions in sandboxed environments
    }

    return () => {
      const idx = activeDialogStack.findIndex(item => item.id === dialogId);
      if (idx !== -1) {
        activeDialogStack.splice(idx, 1);
      }

      if (closedViaPopState) {
        return;
      }

      const activeHistoryDialogId = extractHistoryDialogId(
        window.history.state,
      );
      if (activeHistoryDialogId === dialogId) {
        suppressedDialogPopIds.add(dialogId);
        try {
          window.history.back();
        } catch {
          suppressedDialogPopIds.delete(dialogId);
        }
      }
    };
  }, [isOpen, forceEnable]);
}
