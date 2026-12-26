import {renderHook, act} from '@testing-library/react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {
  resetDialogBackStackForTests,
  useDialogBackDismiss,
} from './useDialogBackDismiss';

describe('useDialogBackDismiss', () => {
  beforeEach(() => {
    resetDialogBackStackForTests();
    window.history.replaceState({}, '', '/');
  });

  it('pushes history state when opened and dismisses top dialog on Android Back (popstate)', () => {
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const onDismiss = vi.fn();

    renderHook(() =>
      useDialogBackDismiss(true, onDismiss, {forceEnable: true}),
    );

    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(
      (window.history.state as {__bookishDialogId?: string})?.__bookishDialogId,
    ).toMatch(/^bookish-dialog-/);

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(onDismiss).toHaveBeenCalledTimes(1);
    pushSpy.mockRestore();
  });

  it('dismisses stacked modals in LIFO order on sequential Back gestures', () => {
    const dismissOuter = vi.fn();
    const dismissInner = vi.fn();

    renderHook(() =>
      useDialogBackDismiss(true, dismissOuter, {forceEnable: true}),
    );
    renderHook(() =>
      useDialogBackDismiss(true, dismissInner, {forceEnable: true}),
    );

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(dismissInner).toHaveBeenCalledTimes(1);
    expect(dismissOuter).toHaveBeenCalledTimes(0);

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(dismissOuter).toHaveBeenCalledTimes(1);
  });

  it('cleans up pushed history entry via history.back() when closed programmatically', () => {
    const backSpy = vi.spyOn(window.history, 'back');
    const onDismiss = vi.fn();

    const {rerender} = renderHook(
      ({open}) => useDialogBackDismiss(open, onDismiss, {forceEnable: true}),
      {initialProps: {open: true}},
    );

    rerender({open: false});

    expect(backSpy).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
    backSpy.mockRestore();
  });
});
