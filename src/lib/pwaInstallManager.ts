export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'; platform: string}>;
}

export interface PwaInstallSnapshot {
  isInstallable: boolean;
  isInstalled: boolean;
  isIos: boolean;
  isStoragePersisted: boolean;
}

type PwaInstallListener = () => void;

let deferredPromptEvent: BeforeInstallPromptEvent | null = null;
let installedFlag = false;
let iosFlag = false;
let storagePersistedFlag = false;
let initialized = false;
let teardownListeners: (() => void) | null = null;
const listeners = new Set<PwaInstallListener>();

function emitChange(): void {
  listeners.forEach(listener => {
    listener();
  });
}

export function detectStandaloneMode(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): boolean {
  if (!win) {
    return false;
  }
  const matchesStandalone =
    typeof win.matchMedia === 'function' &&
    win.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone =
    (win.navigator as Navigator & {standalone?: boolean}).standalone === true;
  return Boolean(matchesStandalone || iosStandalone);
}

export function detectIosDevice(
  nav: Navigator | undefined = typeof navigator !== 'undefined'
    ? navigator
    : undefined,
): boolean {
  if (!nav || typeof nav.userAgent !== 'string') {
    return false;
  }
  const ua = nav.userAgent.toLowerCase();
  return /iphone|ipad|ipod/.test(ua);
}

export async function requestPersistentClientStorage(
  nav: Navigator | undefined = typeof navigator !== 'undefined'
    ? navigator
    : undefined,
): Promise<boolean> {
  if (!nav?.storage) {
    return false;
  }
  try {
    if (typeof nav.storage.persisted === 'function') {
      const alreadyPersisted = await nav.storage.persisted();
      if (alreadyPersisted) {
        if (!storagePersistedFlag) {
          storagePersistedFlag = true;
          emitChange();
        }
        return true;
      }
    }
    if (typeof nav.storage.persist === 'function') {
      const granted = await nav.storage.persist();
      if (granted !== storagePersistedFlag) {
        storagePersistedFlag = granted;
        emitChange();
      }
      return granted;
    }
  } catch {
    // Storage persistence check/request may throw in restricted contexts
  }
  return false;
}

export function initPwaInstallCapture(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): void {
  if (initialized || !win) {
    return;
  }
  initialized = true;
  installedFlag = detectStandaloneMode(win);
  iosFlag = detectIosDevice(win.navigator);

  if (installedFlag) {
    void requestPersistentClientStorage(win.navigator);
  }

  const handleBeforeInstallPrompt = (event: Event) => {
    event.preventDefault();
    deferredPromptEvent = event as BeforeInstallPromptEvent;
    emitChange();
  };

  const handleAppInstalled = () => {
    installedFlag = true;
    deferredPromptEvent = null;
    emitChange();
    void requestPersistentClientStorage(win.navigator);
  };

  win.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  win.addEventListener('appinstalled', handleAppInstalled);

  let mediaCleanup: (() => void) | null = null;
  if (typeof win.matchMedia === 'function') {
    const mql = win.matchMedia('(display-mode: standalone)');
    const handleDisplayChange = (event: MediaQueryListEvent) => {
      if (event.matches && !installedFlag) {
        installedFlag = true;
        deferredPromptEvent = null;
        emitChange();
        void requestPersistentClientStorage(win.navigator);
      }
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleDisplayChange);
      mediaCleanup = () =>
        mql.removeEventListener('change', handleDisplayChange);
    }
  }

  teardownListeners = () => {
    win.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    win.removeEventListener('appinstalled', handleAppInstalled);
    mediaCleanup?.();
  };
}

export function getPwaInstallSnapshot(): PwaInstallSnapshot {
  return {
    isInstallable: deferredPromptEvent !== null && !installedFlag,
    isInstalled: installedFlag,
    isIos: iosFlag,
    isStoragePersisted: storagePersistedFlag,
  };
}

export function subscribePwaInstall(listener: PwaInstallListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function promptPwaInstall(): Promise<boolean> {
  if (!deferredPromptEvent) {
    return false;
  }
  const activePrompt = deferredPromptEvent;
  await activePrompt.prompt();
  const choice = await activePrompt.userChoice;
  if (choice.outcome === 'accepted') {
    installedFlag = true;
    deferredPromptEvent = null;
    emitChange();
    void requestPersistentClientStorage();
    return true;
  }
  return false;
}

export function resetPwaInstallStateForTests(): void {
  teardownListeners?.();
  teardownListeners = null;
  deferredPromptEvent = null;
  installedFlag = false;
  iosFlag = false;
  storagePersistedFlag = false;
  initialized = false;
  listeners.clear();
}
