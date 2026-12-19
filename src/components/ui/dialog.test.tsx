import React, {useState} from 'react';
import {render, screen, fireEvent} from '@testing-library/react';
import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './dialog';
import {resetModalBackStackForTests} from '../../hooks/useModalBackDismiss';

function TestBottomSheetHarness({onClosed}: {onClosed?: () => void}) {
  const [open, setOpen] = useState(true);
  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        setOpen(next);
        if (!next) {
          onClosed?.();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Archival Sheet</DialogTitle>
          <DialogDescription>Swipe down to close</DialogDescription>
        </DialogHeader>
        <div>Sheet body content</div>
      </DialogContent>
    </Dialog>
  );
}

describe('Dialog mobile bottom sheet touch physics & Back dismissal', () => {
  const originalInnerWidth = window.innerWidth;
  const originalMaxTouchPoints = navigator.maxTouchPoints;

  beforeEach(() => {
    resetModalBackStackForTests();
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 390,
    });
    Object.defineProperty(navigator, 'maxTouchPoints', {
      configurable: true,
      value: 5,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
    Object.defineProperty(navigator, 'maxTouchPoints', {
      configurable: true,
      value: originalMaxTouchPoints,
    });
  });

  it('dismisses mobile bottom sheet when dragged downward past the threshold', () => {
    const onClosed = vi.fn();
    render(<TestBottomSheetHarness onClosed={onClosed} />);

    const handle = screen.getByTestId('dialog-sheet-drag-handle');
    expect(screen.getByText('Archival Sheet')).toBeInTheDocument();

    fireEvent.touchStart(handle, {
      touches: [{clientX: 180, clientY: 120}],
      changedTouches: [{clientX: 180, clientY: 120}],
    });
    fireEvent.touchMove(handle, {
      touches: [{clientX: 182, clientY: 240}],
      changedTouches: [{clientX: 182, clientY: 240}],
    });
    fireEvent.touchEnd(handle, {
      touches: [],
      changedTouches: [{clientX: 182, clientY: 240}],
    });

    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Archival Sheet')).not.toBeInTheDocument();
  });

  it('snaps back open when downward drag is shorter than the dismiss threshold', () => {
    const onClosed = vi.fn();
    render(<TestBottomSheetHarness onClosed={onClosed} />);

    const handle = screen.getByTestId('dialog-sheet-drag-handle');
    fireEvent.touchStart(handle, {
      touches: [{clientX: 180, clientY: 120}],
      changedTouches: [{clientX: 180, clientY: 120}],
    });
    fireEvent.touchMove(handle, {
      touches: [{clientX: 180, clientY: 145}],
      changedTouches: [{clientX: 180, clientY: 145}],
    });
    fireEvent.touchEnd(handle, {
      touches: [],
      changedTouches: [{clientX: 180, clientY: 145}],
    });

    expect(onClosed).not.toHaveBeenCalled();
    expect(screen.getByText('Archival Sheet')).toBeInTheDocument();
  });

  it('dismisses open Dialog when Android Back (popstate) fires on touch devices', () => {
    const onClosed = vi.fn();
    render(<TestBottomSheetHarness onClosed={onClosed} />);

    expect(screen.getByText('Archival Sheet')).toBeInTheDocument();
    fireEvent(window, new PopStateEvent('popstate'));

    expect(onClosed).toHaveBeenCalledTimes(1);
  });
});
