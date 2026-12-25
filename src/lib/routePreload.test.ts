import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest';
import {
  preloadCoreRouteChunks,
  resetPreloadedRoutesForTests,
  shouldSkipBackgroundPreload,
} from './routePreload';

interface MockConnectionInfo {
  saveData?: boolean;
  effectiveType?: string;
}

describe('routePreload bandwidth-aware core preloading', () => {
  const originalOnLineDescriptor = Object.getOwnPropertyDescriptor(
    window.navigator,
    'onLine',
  );
  const originalConnectionDescriptor = Object.getOwnPropertyDescriptor(
    window.navigator,
    'connection',
  );

  function setNavigatorNetworkState(options: {
    onLine: boolean;
    connection?: MockConnectionInfo;
  }): void {
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => options.onLine,
    });
    Object.defineProperty(window.navigator, 'connection', {
      configurable: true,
      get: () => options.connection,
    });
  }

  beforeEach(() => {
    resetPreloadedRoutesForTests();
  });

  afterEach(() => {
    if (originalOnLineDescriptor) {
      Object.defineProperty(
        window.navigator,
        'onLine',
        originalOnLineDescriptor,
      );
    }
    if (originalConnectionDescriptor) {
      Object.defineProperty(
        window.navigator,
        'connection',
        originalConnectionDescriptor,
      );
    } else {
      Reflect.deleteProperty(window.navigator, 'connection');
    }
  });

  it('skips background preload when offline, saveData is enabled, or connection is 2g/slow-2g', () => {
    setNavigatorNetworkState({onLine: false});
    expect(shouldSkipBackgroundPreload()).toBe(true);

    setNavigatorNetworkState({
      onLine: true,
      connection: {saveData: true, effectiveType: '4g'},
    });
    expect(shouldSkipBackgroundPreload()).toBe(true);

    setNavigatorNetworkState({
      onLine: true,
      connection: {saveData: false, effectiveType: '2g'},
    });
    expect(shouldSkipBackgroundPreload()).toBe(true);

    setNavigatorNetworkState({
      onLine: true,
      connection: {saveData: false, effectiveType: 'slow-2g'},
    });
    expect(shouldSkipBackgroundPreload()).toBe(true);

    setNavigatorNetworkState({
      onLine: true,
      connection: {saveData: false, effectiveType: '4g'},
    });
    expect(shouldSkipBackgroundPreload()).toBe(false);
  });

  it('does not invoke idle preloading when saveData is active', () => {
    setNavigatorNetworkState({
      onLine: true,
      connection: {saveData: true},
    });
    const idleSpy = vi.fn();
    const originalDescriptor = Object.getOwnPropertyDescriptor(
      window,
      'requestIdleCallback',
    );
    Object.defineProperty(window, 'requestIdleCallback', {
      configurable: true,
      writable: true,
      value: idleSpy,
    });

    try {
      preloadCoreRouteChunks();
      expect(idleSpy).not.toHaveBeenCalled();
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(
          window,
          'requestIdleCallback',
          originalDescriptor,
        );
      } else {
        Reflect.deleteProperty(window, 'requestIdleCallback');
      }
    }
  });
});
