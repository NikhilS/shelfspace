import {renderHook, act, waitFor} from '@testing-library/react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {useScreenWakeLock} from './useScreenWakeLock';

describe('useScreenWakeLock', () => {
  beforeEach(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
  });

  it('acquires wake lock while active, releases on unmount, and re-acquires on visibility restore', async () => {
    const releaseMock = vi.fn().mockResolvedValue(undefined);
    let releaseListener: (() => void) | null = null;
    const requestMock = vi.fn().mockImplementation(async () => ({
      released: false,
      release: releaseMock,
      addEventListener: (_type: string, cb: () => void) => {
        releaseListener = cb;
      },
    }));

    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {request: requestMock},
    });

    const {unmount} = renderHook(() => useScreenWakeLock(true));

    await waitFor(() => {
      expect(requestMock).toHaveBeenCalledWith('screen');
    });

    // Simulate OS releasing wake lock when tab hides, then user returning
    act(() => {
      releaseListener?.();
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await waitFor(() => {
      expect(requestMock).toHaveBeenCalledTimes(2);
    });

    unmount();
    expect(releaseMock).toHaveBeenCalled();
  });
});
