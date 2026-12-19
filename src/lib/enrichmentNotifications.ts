export interface CompletedEnrichmentNotificationInput {
  jobId: string;
  libraryId?: string;
  enrichmentLabel?: string;
  completedCount: number;
  totalCount: number;
}

export const ENRICHMENT_NOTIFICATIONS_STORAGE_KEY =
  'bookish-enrichment-notifications';

const notifiedJobIds = new Set<string>();
const prefListeners = new Set<() => void>();

function notifyPrefListeners(): void {
  prefListeners.forEach(listener => {
    listener();
  });
}

export function subscribeEnrichmentNotificationPref(
  listener: () => void,
): () => void {
  prefListeners.add(listener);
  return () => {
    prefListeners.delete(listener);
  };
}

export function isEnrichmentNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getEnrichmentNotificationPermission():
  NotificationPermission | 'unsupported' {
  if (!isEnrichmentNotificationSupported()) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function isEnrichmentNotificationEnabled(): boolean {
  if (!isEnrichmentNotificationSupported()) {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }
  try {
    return (
      window.localStorage.getItem(ENRICHMENT_NOTIFICATIONS_STORAGE_KEY) ===
      'true'
    );
  } catch {
    return false;
  }
}

export function setEnrichmentNotificationEnabled(enabled: boolean): void {
  try {
    if (enabled) {
      window.localStorage.setItem(ENRICHMENT_NOTIFICATIONS_STORAGE_KEY, 'true');
    } else {
      window.localStorage.removeItem(ENRICHMENT_NOTIFICATIONS_STORAGE_KEY);
    }
  } catch {
    // Ignore storage write errors in private contexts
  }
  notifyPrefListeners();
}

export async function enableEnrichmentNotifications(): Promise<{
  granted: boolean;
  permission: NotificationPermission | 'unsupported';
}> {
  if (!isEnrichmentNotificationSupported()) {
    return {granted: false, permission: 'unsupported'};
  }

  let currentPermission = Notification.permission;
  if (currentPermission === 'default') {
    try {
      currentPermission = await Notification.requestPermission();
    } catch {
      currentPermission = Notification.permission;
    }
  }

  if (currentPermission === 'granted') {
    setEnrichmentNotificationEnabled(true);
    return {granted: true, permission: 'granted'};
  }

  setEnrichmentNotificationEnabled(false);
  return {granted: false, permission: currentPermission};
}

export async function notifyEnrichmentJobCompleted(
  input: CompletedEnrichmentNotificationInput,
): Promise<boolean> {
  if (
    !input.jobId ||
    notifiedJobIds.has(input.jobId) ||
    !isEnrichmentNotificationEnabled()
  ) {
    return false;
  }

  if (
    typeof document !== 'undefined' &&
    document.visibilityState !== 'hidden'
  ) {
    return false;
  }

  notifiedJobIds.add(input.jobId);

  const label = input.enrichmentLabel?.trim() || 'Book details';
  const count =
    input.completedCount > 0 ? input.completedCount : input.totalCount;
  const noun = count === 1 ? 'book' : 'books';
  const title = `${label} ready`;
  const body =
    count > 0
      ? `Updated ${count} ${noun} on your shelf.`
      : 'Your background shelf update finished.';
  const targetUrl = input.libraryId
    ? `/library/${encodeURIComponent(input.libraryId)}`
    : '/';

  try {
    if (
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      navigator.serviceWorker
    ) {
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>(resolve => {
          setTimeout(() => resolve(null), 1200);
        }),
      ]);
      if (registration && typeof registration.showNotification === 'function') {
        await registration.showNotification(title, {
          body,
          icon: '/icon-192.png',
          badge: '/icon-192.png',
          tag: `bookish-enrichment-${input.jobId}`,
          data: {url: targetUrl},
        });
        return true;
      }
    }
  } catch {
    // Fall back to standard window Notification constructor
  }

  try {
    const notification = new Notification(title, {
      body,
      icon: '/icon-192.png',
      tag: `bookish-enrichment-${input.jobId}`,
    });
    notification.onclick = () => {
      notification.close();
      window.focus();
    };
    return true;
  } catch {
    return false;
  }
}

export function resetEnrichmentNotificationsForTests(): void {
  notifiedJobIds.clear();
  prefListeners.clear();
}
