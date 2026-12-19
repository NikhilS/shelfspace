import {describe, it, expect, vi, beforeEach} from 'vitest';
import {
  enableEnrichmentNotifications,
  isEnrichmentNotificationEnabled,
  notifyEnrichmentJobCompleted,
  resetEnrichmentNotificationsForTests,
} from './enrichmentNotifications';

describe('enrichmentNotifications', () => {
  beforeEach(() => {
    resetEnrichmentNotificationsForTests();
    window.localStorage.clear();
  });

  it('requests permission on opt-in and fires ServiceWorker notification only when tab is hidden', async () => {
    const showNotificationMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        ready: Promise.resolve({
          showNotification: showNotificationMock,
        }),
      },
    });

    const FakeNotification = Object.assign(vi.fn(), {
      permission: 'default',
      requestPermission: vi.fn().mockImplementation(async () => {
        FakeNotification.permission = 'granted';
        return 'granted';
      }),
    });
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: FakeNotification,
    });

    const optIn = await enableEnrichmentNotifications();
    expect(optIn.granted).toBe(true);
    expect(isEnrichmentNotificationEnabled()).toBe(true);

    // Should NOT fire while tab is visible
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    const visibleSent = await notifyEnrichmentJobCompleted({
      jobId: 'job-visible',
      libraryId: 'lib-1',
      enrichmentLabel: 'Map Locations',
      completedCount: 12,
      totalCount: 12,
    });
    expect(visibleSent).toBe(false);
    expect(showNotificationMock).not.toHaveBeenCalled();

    // Should fire once when tab is hidden, and deduplicate repeat jobId
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    const hiddenSent = await notifyEnrichmentJobCompleted({
      jobId: 'job-hidden-1',
      libraryId: 'lib-1',
      enrichmentLabel: 'Map Locations',
      completedCount: 18,
      totalCount: 20,
    });
    expect(hiddenSent).toBe(true);
    expect(showNotificationMock).toHaveBeenCalledWith(
      'Map Locations ready',
      expect.objectContaining({
        body: 'Updated 18 books on your shelf.',
        data: {url: '/library/lib-1'},
      }),
    );

    const duplicateSent = await notifyEnrichmentJobCompleted({
      jobId: 'job-hidden-1',
      libraryId: 'lib-1',
      enrichmentLabel: 'Map Locations',
      completedCount: 18,
      totalCount: 20,
    });
    expect(duplicateSent).toBe(false);
  });
});
