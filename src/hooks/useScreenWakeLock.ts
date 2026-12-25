import {useEffect} from 'react';

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

interface WakeLockApiLike {
  request: (type: 'screen') => Promise<WakeLockSentinelLike>;
}

function getScreenWakeLockApi(): WakeLockApiLike | undefined {
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
    return undefined;
  }
  const candidate = navigator.wakeLock;
  if (candidate && typeof candidate.request === 'function') {
    return candidate;
  }
  return undefined;
}

export function useScreenWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active) {
      return undefined;
    }

    const wakeLock = getScreenWakeLockApi();
    if (!wakeLock) {
      return undefined;
    }

    let disposed = false;
    let sentinel: WakeLockSentinelLike | null = null;

    const acquire = async () => {
      if (
        disposed ||
        sentinel !== null ||
        (typeof document !== 'undefined' &&
          document.visibilityState === 'hidden')
      ) {
        return;
      }
      try {
        const lock = await wakeLock.request('screen');
        if (disposed) {
          await lock.release().catch(() => undefined);
          return;
        }
        sentinel = lock;
        lock.addEventListener?.('release', () => {
          if (sentinel === lock) {
            sentinel = null;
          }
        });
      } catch {
        // Wake lock may be denied on low battery or background tabs
      }
    };

    const handleVisibilityChange = () => {
      if (
        !disposed &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible'
      ) {
        void acquire();
      }
    };

    void acquire();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      disposed = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener(
          'visibilitychange',
          handleVisibilityChange,
        );
      }
      const activeSentinel = sentinel;
      sentinel = null;
      if (activeSentinel && !activeSentinel.released) {
        void activeSentinel.release().catch(() => undefined);
      }
    };
  }, [active]);
}
