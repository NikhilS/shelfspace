import {describe, it, expect, vi, beforeEach} from 'vitest';
import {
  detectIosDevice,
  detectStandaloneMode,
  getPwaInstallSnapshot,
  initPwaInstallCapture,
  promptPwaInstall,
  requestPersistentClientStorage,
  resetPwaInstallStateForTests,
} from './pwaInstallManager';

describe('pwaInstallManager', () => {
  beforeEach(() => {
    resetPwaInstallStateForTests();
  });

  it('detects standalone display mode and iOS user agents accurately', () => {
    const standaloneWin = {
      matchMedia: vi.fn(() => ({matches: true})),
      navigator: {userAgent: 'Mozilla/5.0 (Linux; Android 15)'},
    } as unknown as Window;
    expect(detectStandaloneMode(standaloneWin)).toBe(true);

    expect(
      detectIosDevice({
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)',
      } as Navigator),
    ).toBe(true);
    expect(
      detectIosDevice({
        userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9)',
      } as Navigator),
    ).toBe(false);
  });

  it('captures beforeinstallprompt, prompts user installation, and requests persistent storage on acceptance', async () => {
    const persistMock = vi.fn().mockResolvedValue(true);
    const persistedMock = vi.fn().mockResolvedValue(false);
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {persist: persistMock, persisted: persistedMock},
    });

    initPwaInstallCapture(window);
    expect(getPwaInstallSnapshot().isInstallable).toBe(false);

    const promptMock = vi.fn().mockResolvedValue(undefined);
    const fakeEvent = new Event('beforeinstallprompt') as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{
        outcome: 'accepted' | 'dismissed';
        platform: string;
      }>;
    };
    fakeEvent.prompt = promptMock;
    fakeEvent.userChoice = Promise.resolve({
      outcome: 'accepted',
      platform: 'web',
    });

    window.dispatchEvent(fakeEvent);
    expect(getPwaInstallSnapshot().isInstallable).toBe(true);

    const accepted = await promptPwaInstall();
    expect(accepted).toBe(true);
    expect(promptMock).toHaveBeenCalledTimes(1);
    expect(getPwaInstallSnapshot().isInstalled).toBe(true);
    expect(getPwaInstallSnapshot().isInstallable).toBe(false);
    expect(persistMock).toHaveBeenCalled();
  });

  it('requests navigator.storage.persist() safely via requestPersistentClientStorage', async () => {
    const nav = {
      storage: {
        persisted: vi.fn().mockResolvedValue(false),
        persist: vi.fn().mockResolvedValue(true),
      },
    } as unknown as Navigator;

    const granted = await requestPersistentClientStorage(nav);
    expect(granted).toBe(true);
  });
});
