import {useEffect, useRef} from 'react';

interface DialogStackEntry {
  id: string;
  onDismiss: () => void;
}

const activeDialogStack: DialogStackEntry[] = [];
const pendingBackDecayTimers: Array<ReturnType<typeof setTimeout>> = [];
let dialogCounter = 0;
let popstateListenerAttached = false;
let pendingCleanupDialogId: string | null = null;
let pendingCleanupScheduled = false;
let pendingProgrammaticBackCount = 0;

const PROGRAMMATIC_BACK_DECAY_MS = 500;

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

function consumeProgrammaticBack(): boolean {
  if (pendingProgrammaticBackCount <= 0) {
    return false;
  }
  pendingProgrammaticBackCount -= 1;
  const timer = pendingBackDecayTimers.shift();
  if (timer !== undefined) {
    clearTimeout(timer);
  }
  return true;
}

function flushPendingHistoryBack(): void {
  pendingCleanupScheduled = false;
  const dialogId = pendingCleanupDialogId;
  pendingCleanupDialogId = null;

  if (!dialogId || typeof window === 'undefined') {
    return;
  }

  const activeHistoryDialogId = extractHistoryDialogId(window.history.state);
  if (activeHistoryDialogId !== dialogId) {
    return;
  }

  pendingProgrammaticBackCount += 1;
  const timer = setTimeout(() => {
    const idx = pendingBackDecayTimers.indexOf(timer);
    if (idx !== -1) {
      pendingBackDecayTimers.splice(idx, 1);
    }
    if (pendingProgrammaticBackCount > 0) {
      pendingProgrammaticBackCount -= 1;
    }
  }, PROGRAMMATIC_BACK_DECAY_MS);
  pendingBackDecayTimers.push(timer);

  try {
    window.history.back();
  } catch {
    const idx = pendingBackDecayTimers.indexOf(timer);
    if (idx !== -1) {
      pendingBackDecayTimers.splice(idx, 1);
    }
    clearTimeout(timer);
    if (pendingProgrammaticBackCount > 0) {
      pendingProgrammaticBackCount -= 1;
    }
  }
}

function schedulePendingHistoryBack(dialogId: string): void {
  pendingCleanupDialogId = dialogId;
  if (pendingCleanupScheduled) {
    return;
  }
  pendingCleanupScheduled = true;
  queueMicrotask(flushPendingHistoryBack);
}

function handleGlobalPopState(event: PopStateEvent): void {
  if (consumeProgrammaticBack()) {
    return;
  }

  if (activeDialogStack.length === 0) {
    return;
  }

  const currentTop = activeDialogStack[activeDialogStack.length - 1];
  if (!currentTop) {
    return;
  }

  // Defense-in-depth: if popstate explicitly landed back on the top dialog's
  // own history entry (e.g. after a nested child dialog closed), keep it open.
  if (extractHistoryDialogId(event.state) === currentTop.id) {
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
  pendingCleanupDialogId = null;
  pendingCleanupScheduled = false;
  pendingProgrammaticBackCount = 0;
  while (pendingBackDecayTimers.length > 0) {
    const timer = pendingBackDecayTimers.pop();
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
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

    const activeHistoryDialogId = extractHistoryDialogId(window.history.state);
    const shouldReusePendingEntry =
      pendingCleanupDialogId !== null &&
      activeHistoryDialogId === pendingCleanupDialogId;

    if (shouldReusePendingEntry) {
      pendingCleanupDialogId = null;
      try {
        window.history.replaceState(
          {...baseState, __bookishDialogId: dialogId},
          '',
          window.location.href,
        );
      } catch {
        // Ignore history replace restrictions in sandboxed environments
      }
    } else {
      try {
        window.history.pushState(
          {...baseState, __bookishDialogId: dialogId},
          '',
          window.location.href,
        );
      } catch {
        // Ignore history push restrictions in sandboxed environments
      }
    }

    return () => {
      const idx = activeDialogStack.findIndex(item => item.id === dialogId);
      if (idx !== -1) {
        activeDialogStack.splice(idx, 1);
      }

      if (closedViaPopState) {
        return;
      }

      const currentHistoryDialogId = extractHistoryDialogId(
        window.history.state,
      );
      if (currentHistoryDialogId === dialogId) {
        schedulePendingHistoryBack(dialogId);
      }
    };
  }, [isOpen, forceEnable]);
}
