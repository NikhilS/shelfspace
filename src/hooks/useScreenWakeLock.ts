import {useEffect} from 'react';

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

export function useScreenWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof navigator === 'undefined') {
      return undefined;
    }

    const nav = navigator as unknown as NavigatorWithWakeLock;
    if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') {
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
        const lock = await nav.wakeLock!.request('screen');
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
