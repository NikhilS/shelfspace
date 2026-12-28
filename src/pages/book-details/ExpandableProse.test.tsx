import {describe, it, expect, beforeEach, afterEach} from 'vitest';
import {render, screen, fireEvent, act} from '@testing-library/react';
import {ExpandableProse} from './ExpandableProse';

const OriginalResizeObserver = globalThis.ResizeObserver;
let resizeCallbacks: Array<() => void> = [];

describe('ExpandableProse', () => {
  beforeEach(() => {
    resizeCallbacks = [];
    class MockResizeObserver {
      constructor(cb: () => void) {
        resizeCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver =
      MockResizeObserver as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    globalThis.ResizeObserver = OriginalResizeObserver;
  });

  it('hides teaser mask and toggle button when content fits inside container regardless of character count', () => {
    const longButFittingText = 'A'.repeat(550);
    render(
      <ExpandableProse
        resetKey="book-1"
        testId="synopsis-prose"
        expandLabel="Read full synopsis"
      >
        <p>{longButFittingText}</p>
      </ExpandableProse>,
    );

    const content = screen.getByTestId('synopsis-prose-content');
    Object.defineProperty(content, 'clientHeight', {
      configurable: true,
      value: 200,
    });
    Object.defineProperty(content, 'scrollHeight', {
      configurable: true,
      value: 190,
    });
    act(() => {
      resizeCallbacks.forEach(cb => cb());
    });

    expect(screen.queryByTestId('synopsis-prose-toggle')).toBeNull();
    expect(content.className).not.toContain('mask-image');
  });

  it('applies CSS mask-image strictly to the prose container (never covering the toggle pill) and toggles aria-expanded', () => {
    const {rerender} = render(
      <ExpandableProse
        resetKey="book-1"
        testId="synopsis-prose"
        expandLabel="Read full synopsis"
        collapseLabel="Show less"
      >
        <p>Long overflowing literary synopsis.</p>
      </ExpandableProse>,
    );

    const content = screen.getByTestId('synopsis-prose-content');
    Object.defineProperty(content, 'clientHeight', {
      configurable: true,
      value: 180,
    });
    Object.defineProperty(content, 'scrollHeight', {
      configurable: true,
      value: 420,
    });
    act(() => {
      resizeCallbacks.forEach(cb => cb());
    });

    const toggle = screen.getByTestId('synopsis-prose-toggle');
    expect(toggle).toHaveTextContent('Read full synopsis');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(content.contains(toggle)).toBe(false);
    expect(content.className).toContain('mask-image');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveTextContent('Show less');
    expect(content.className).not.toContain('mask-image');

    // Resetting resetKey with shorter content collapses and hides toggle cleanly
    Object.defineProperty(content, 'scrollHeight', {
      configurable: true,
      value: 120,
    });
    rerender(
      <ExpandableProse
        resetKey="book-2"
        testId="synopsis-prose"
        expandLabel="Read full synopsis"
      >
        <p>Short second book synopsis.</p>
      </ExpandableProse>,
    );
    expect(screen.queryByTestId('synopsis-prose-toggle')).toBeNull();
  });
});
