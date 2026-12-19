import {renderHook, act} from '@testing-library/react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {usePwaInstall} from './usePwaInstall';
import {resetPwaInstallStateForTests} from '../lib/pwaInstallManager';

describe('usePwaInstall', () => {
  beforeEach(() => {
    resetPwaInstallStateForTests();
  });

  it('reactively updates isInstallable and triggers prompt on install()', async () => {
    const {result} = renderHook(() => usePwaInstall());
    expect(result.current.isInstallable).toBe(false);

    const promptFn = vi.fn().mockResolvedValue(undefined);
    const installEvent = new Event('beforeinstallprompt') as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{
        outcome: 'accepted' | 'dismissed';
        platform: string;
      }>;
    };
    installEvent.prompt = promptFn;
    installEvent.userChoice = Promise.resolve({
      outcome: 'accepted',
      platform: 'web',
    });

    act(() => {
      window.dispatchEvent(installEvent);
    });
    expect(result.current.isInstallable).toBe(true);

    let accepted = false;
    await act(async () => {
      accepted = await result.current.install();
    });
    expect(accepted).toBe(true);
    expect(result.current.isInstalled).toBe(true);
  });
});
