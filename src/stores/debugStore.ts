import {create} from 'zustand';

const DEBUG_MODE_STORAGE_KEY = 'debugMode';
const RQ_DEVTOOLS_STORAGE_KEY = 'bookish.rqDevtools';

function readStoredBoolean(key: string): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    return window.localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

function writeStoredBoolean(key: string, value: boolean): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export interface DebugState {
  isDebugMode: boolean;
  isDiagnosticsPopoverOpen: boolean;
  isReactQueryDevtoolsEnabled: boolean;
  toggleDebugMode: () => void;
  setDebugMode: (enabled: boolean) => void;
  toggleDiagnosticsPopover: () => void;
  setDiagnosticsPopoverOpen: (open: boolean) => void;
  toggleReactQueryDevtools: () => void;
  setReactQueryDevtoolsEnabled: (enabled: boolean) => void;
}

export const useDebugStore = create<DebugState>(set => ({
  isDebugMode: readStoredBoolean(DEBUG_MODE_STORAGE_KEY),
  isDiagnosticsPopoverOpen: false,
  isReactQueryDevtoolsEnabled: readStoredBoolean(RQ_DEVTOOLS_STORAGE_KEY),

  toggleDebugMode: () =>
    set(state => {
      const next = !state.isDebugMode;
      writeStoredBoolean(DEBUG_MODE_STORAGE_KEY, next);
      return {
        isDebugMode: next,
        isDiagnosticsPopoverOpen: next ? state.isDiagnosticsPopoverOpen : false,
      };
    }),

  setDebugMode: (enabled: boolean) =>
    set(state => {
      writeStoredBoolean(DEBUG_MODE_STORAGE_KEY, enabled);
      return {
        isDebugMode: enabled,
        isDiagnosticsPopoverOpen: enabled
          ? state.isDiagnosticsPopoverOpen
          : false,
      };
    }),

  toggleDiagnosticsPopover: () =>
    set(state => ({
      isDiagnosticsPopoverOpen: !state.isDiagnosticsPopoverOpen,
    })),

  setDiagnosticsPopoverOpen: (open: boolean) =>
    set({isDiagnosticsPopoverOpen: open}),

  toggleReactQueryDevtools: () =>
    set(state => {
      const next = !state.isReactQueryDevtoolsEnabled;
      writeStoredBoolean(RQ_DEVTOOLS_STORAGE_KEY, next);
      return {isReactQueryDevtoolsEnabled: next};
    }),

  setReactQueryDevtoolsEnabled: (enabled: boolean) => {
    writeStoredBoolean(RQ_DEVTOOLS_STORAGE_KEY, enabled);
    set({isReactQueryDevtoolsEnabled: enabled});
  },
}));

export const useDebug = useDebugStore;
