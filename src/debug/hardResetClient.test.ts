import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const mockResetClientQueryCaches = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('../lib/queryClient', () => ({
  resetClientQueryCaches: (...args: unknown[]) =>
    mockResetClientQueryCaches(...args),
}));

import {purgeServiceWorkerAndRebuildCaches} from './hardResetClient';

describe('purgeServiceWorkerAndRebuildCaches', () => {
  const originalServiceWorker = Object.getOwnPropertyDescriptor(
    navigator,
    'serviceWorker',
  );
  const originalCaches = Object.getOwnPropertyDescriptor(window, 'caches');

  beforeEach(() => {
    vi.clearAllMocks();
    mockResetClientQueryCaches.mockResolvedValue(undefined);
  });

  afterEach(() => {
    if (originalServiceWorker) {
      Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
    } else {
      Reflect.deleteProperty(navigator, 'serviceWorker');
    }
    if (originalCaches) {
      Object.defineProperty(window, 'caches', originalCaches);
    } else {
      Reflect.deleteProperty(window, 'caches');
    }
  });

  it('clears client query caches, unregisters service workers, and deletes only bookish-* CacheStorage buckets', async () => {
    const unregister1 = vi.fn().mockResolvedValue(true);
    const unregister2 = vi.fn().mockResolvedValue(false);
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistrations: vi
          .fn()
          .mockResolvedValue([
            {unregister: unregister1},
            {unregister: unregister2},
          ]),
      },
    });

    const deleteCache = vi.fn().mockResolvedValue(true);
    Object.defineProperty(window, 'caches', {
      configurable: true,
      value: {
        keys: vi
          .fn()
          .mockResolvedValue([
            'bookish-shell-v1',
            'bookish-covers-v2',
            'unrelated-third-party-cache',
          ]),
        delete: deleteCache,
      },
    });

    const result = await purgeServiceWorkerAndRebuildCaches({reload: false});

    expect(mockResetClientQueryCaches).toHaveBeenCalledTimes(1);
    expect(unregister1).toHaveBeenCalledTimes(1);
    expect(unregister2).toHaveBeenCalledTimes(1);
    expect(deleteCache).toHaveBeenCalledTimes(2);
    expect(deleteCache).toHaveBeenCalledWith('bookish-shell-v1');
    expect(deleteCache).toHaveBeenCalledWith('bookish-covers-v2');
    expect(deleteCache).not.toHaveBeenCalledWith('unrelated-third-party-cache');
    expect(result).toEqual({
      unregisteredSwCount: 1,
      deletedCacheCount: 2,
    });
  });

  it('handles serviceWorker and CacheStorage errors gracefully without throwing', async () => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistrations: vi.fn().mockRejectedValue(new Error('SW restricted')),
      },
    });
    Object.defineProperty(window, 'caches', {
      configurable: true,
      value: {
        keys: vi.fn().mockRejectedValue(new Error('CacheStorage blocked')),
        delete: vi.fn(),
      },
    });

    const result = await purgeServiceWorkerAndRebuildCaches({reload: false});
    expect(result).toEqual({
      unregisteredSwCount: 0,
      deletedCacheCount: 0,
    });
  });
});
