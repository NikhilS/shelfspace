import React from 'react';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {EnrichmentNotifyButton} from './EnrichmentNotifyButton';
import {resetEnrichmentNotificationsForTests} from '../../lib/enrichmentNotifications';

describe('EnrichmentNotifyButton', () => {
  beforeEach(() => {
    resetEnrichmentNotificationsForTests();
    window.localStorage.clear();
  });

  it('toggles opt-in alert state when Notification API grants permission', async () => {
    const FakeNotification = Object.assign(vi.fn(), {
      permission: 'granted',
      requestPermission: vi.fn().mockResolvedValue('granted'),
    });
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: FakeNotification,
    });

    render(<EnrichmentNotifyButton />);

    const btn = screen.getByTestId('enrichment-notify-toggle-btn');
    expect(btn).toHaveTextContent('Notify When Done');

    fireEvent.click(btn);

    await waitFor(() => {
      expect(btn).toHaveTextContent('Alert On');
      expect(btn).toHaveAttribute('aria-pressed', 'true');
    });
  });
});
