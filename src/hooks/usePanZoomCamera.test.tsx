import {describe, it, expect, vi, afterEach} from 'vitest';
import {act, renderHook} from '@testing-library/react';
import {usePanZoomCamera} from './usePanZoomCamera';

describe('usePanZoomCamera', () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('commits zero React renders during active pan/drag frames and commits once on settle', () => {
    let renderCount = 0;
    const {result} = renderHook(() => {
      renderCount += 1;
      return usePanZoomCamera({
        minZoom: 0.5,
        maxZoom: 6,
        clampTarget: (x, y) => ({
          x: Math.max(-100, Math.min(100, x)),
          y: Math.max(-100, Math.min(100, y)),
        }),
      });
    });

    expect(renderCount).toBe(1);

    // Simulate 30 consecutive drag frames at 60fps: React must NOT re-render
    act(() => {
      for (let i = 0; i < 30; i++) {
        result.current.panByWorldDelta(1.5, -0.75, true);
        result.current.stepPhysics(true);
      }
    });

    expect(renderCount).toBe(1);
    expect(result.current.cameraRef.current.x).toBeCloseTo(45, 1);
    expect(result.current.cameraSnapshot.x).toBe(0);

    // Release pointer & step inertia until settled -> commits cleanly once
    act(() => {
      let moving = true;
      let guard = 0;
      while (moving && guard < 200) {
        moving = result.current.stepPhysics(false);
        guard += 1;
      }
    });

    expect(renderCount).toBe(2);
    expect(result.current.cameraSnapshot.x).toBeCloseTo(
      result.current.cameraRef.current.x,
      2,
    );
  });

  it('commits immediately when zoom crosses a discrete tier key boundary', () => {
    let renderCount = 0;
    const {result} = renderHook(() => {
      renderCount += 1;
      return usePanZoomCamera({
        minZoom: 0.5,
        maxZoom: 6,
        getDiscreteKey: zoom => (zoom < 2 ? 'low' : 'high'),
      });
    });

    expect(renderCount).toBe(1);

    act(() => {
      result.current.setTarget(10, 10, 3.0, false);
      // Step until zoom passes 2.0 while still interpolating toward 3.0
      let guard = 0;
      while (result.current.cameraRef.current.zoom < 2.1 && guard < 20) {
        result.current.stepPhysics(false);
        guard += 1;
      }
    });

    // Crossing the 'low' -> 'high' boundary triggers an immediate React commit mid-glide
    expect(renderCount).toBe(2);
    expect(result.current.cameraSnapshot.zoom).toBeGreaterThanOrEqual(2);
  });

  it('snaps immediately without inertial glide when prefers-reduced-motion is active', () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const {result} = renderHook(() =>
      usePanZoomCamera({
        minZoom: 0.5,
        maxZoom: 6,
      }),
    );

    act(() => {
      result.current.setTarget(42, -18, 2.5);
    });

    expect(result.current.cameraRef.current.x).toBe(42);
    expect(result.current.cameraRef.current.y).toBe(-18);
    expect(result.current.cameraRef.current.zoom).toBe(2.5);
    expect(result.current.cameraSnapshot).toEqual({x: 42, y: -18, zoom: 2.5});
  });
});
