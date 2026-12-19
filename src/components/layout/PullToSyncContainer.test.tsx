import React from 'react';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {PullToSyncContainer} from './PullToSyncContainer';

describe('PullToSyncContainer', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      writable: true,
      value: 0,
    });
  });

  it('triggers onSync when pulled past threshold from scroll top', async () => {
    const onSync = vi.fn().mockResolvedValue(undefined);
    render(
      <PullToSyncContainer onSync={onSync}>
        <div>Library Shelf Content</div>
      </PullToSyncContainer>,
    );

    const container = screen.getByTestId('pull-to-sync-container');
    fireEvent.touchStart(container, {
      touches: [{clientX: 150, clientY: 40}],
    });
    fireEvent.touchMove(container, {
      touches: [{clientX: 150, clientY: 230}],
    });
    expect(screen.getByTestId('pull-to-sync-indicator')).toHaveTextContent(
      'Release to sync',
    );

    fireEvent.touchEnd(container);

    await waitFor(() => {
      expect(onSync).toHaveBeenCalledTimes(1);
    });
  });

  it('does not trigger onSync when page is already scrolled down or disabled', () => {
    const onSync = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      writable: true,
      value: 120,
    });

    render(
      <PullToSyncContainer onSync={onSync}>
        <div>Scrolled Shelf</div>
      </PullToSyncContainer>,
    );

    const container = screen.getByTestId('pull-to-sync-container');
    fireEvent.touchStart(container, {
      touches: [{clientX: 150, clientY: 40}],
    });
    fireEvent.touchMove(container, {
      touches: [{clientX: 150, clientY: 250}],
    });
    fireEvent.touchEnd(container);

    expect(onSync).not.toHaveBeenCalled();
  });
});
