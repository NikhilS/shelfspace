import {describe, it, expect, beforeEach, afterEach} from 'vitest';
import {render, screen, act, fireEvent, cleanup} from '@testing-library/react';
import {coalesceOutboxEntry} from '../../lib/offline-outbox';
import {useOfflineOutboxStore} from '../../stores/offlineOutboxStore';
import {ConnectivityBanner} from './ConnectivityBanner';

describe('ConnectivityBanner', () => {
  const originalOnLine = navigator.onLine;

  beforeEach(() => {
    useOfflineOutboxStore.getState().reset();
    Object.defineProperty(navigator, 'onLine', {
      value: true,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    cleanup();
    useOfflineOutboxStore.getState().reset();
    Object.defineProperty(navigator, 'onLine', {
      value: originalOnLine,
      configurable: true,
      writable: true,
    });
  });

  it('does not display banner when online and synced', () => {
    render(<ConnectivityBanner />);
    expect(screen.queryByTestId('connectivity-banner')).not.toBeInTheDocument();
  });

  it('displays inline Offline indicator with red dot when offline event occurs', () => {
    render(<ConnectivityBanner />);

    act(() => {
      window.dispatchEvent(new Event('offline'));
    });

    const banner = screen.getByTestId('connectivity-banner');
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveAttribute('role', 'status');
    expect(screen.getByText('Offline')).toBeInTheDocument();
    expect(banner.querySelector('.bg-error')).toBeInTheDocument();
  });

  it('displays Offline · N queued when entries are pending and opens dialog on click', async () => {
    const entry = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-1',
        status: 'finished',
        bookTitle: 'Piranesi',
      },
      mutationId: 'mut-q1',
    });
    useOfflineOutboxStore.getState().setSnapshot('u1', [entry]);

    render(<ConnectivityBanner />);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });

    const trigger = screen.getByTestId('connectivity-banner');
    expect(trigger).toHaveTextContent(/Offline/i);
    expect(trigger).toHaveTextContent(/1 queued/i);

    fireEvent.click(trigger);
    expect(
      await screen.findByTestId('offline-sync-dialog'),
    ).toBeInTheDocument();
    expect(screen.getByText('Piranesi')).toBeInTheDocument();
  });

  it('surfaces review conflict drafts with Copy Draft and Keep My Offline Version actions', async () => {
    useOfflineOutboxStore.getState().addReviewConflict({
      id: 'conflict-1',
      uid: 'u1',
      libraryId: 'lib-1',
      bookId: 'book-1',
      bookTitle: 'Piranesi',
      draftRating: 5,
      draftText: 'My carefully written offline thoughts.',
      userName: 'Ada',
      reason: 'superseded_by_newer_review',
      detectedAt: '2026-05-01T10:00:00.000Z',
    });

    render(<ConnectivityBanner />);

    const trigger = screen.getByTestId('connectivity-banner');
    expect(trigger).toHaveTextContent(/Sync needs attention/i);

    fireEvent.click(trigger);
    expect(
      await screen.findByTestId('review-conflicts-section'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('My carefully written offline thoughts.'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('copy-draft-btn-book-1')).toBeInTheDocument();
    expect(
      screen.getByTestId('overwrite-draft-btn-book-1'),
    ).toBeInTheDocument();
  });
});
