import {describe, it, expect, beforeEach} from 'vitest';
import {useDebugStore} from './debugStore';

describe('useDebugStore Zustand store unit suite', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useDebugStore.setState({
      isDebugMode: false,
      isDiagnosticsPopoverOpen: false,
      isReactQueryDevtoolsEnabled: false,
    });
  });

  it('toggles debug mode, manages popover visibility, and persists React Query DevTools preference', () => {
    expect(useDebugStore.getState().isDebugMode).toBe(false);

    useDebugStore.getState().toggleDebugMode();
    expect(useDebugStore.getState().isDebugMode).toBe(true);
    expect(window.localStorage.getItem('debugMode')).toBe('true');

    useDebugStore.getState().setDiagnosticsPopoverOpen(true);
    expect(useDebugStore.getState().isDiagnosticsPopoverOpen).toBe(true);

    useDebugStore.getState().toggleReactQueryDevtools();
    expect(useDebugStore.getState().isReactQueryDevtoolsEnabled).toBe(true);
    expect(window.localStorage.getItem('bookish.rqDevtools')).toBe('true');

    // Disabling debug mode closes any open diagnostics popover automatically
    useDebugStore.getState().toggleDebugMode();
    expect(useDebugStore.getState().isDebugMode).toBe(false);
    expect(useDebugStore.getState().isDiagnosticsPopoverOpen).toBe(false);
  });
});
