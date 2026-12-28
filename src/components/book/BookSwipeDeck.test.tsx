import {createRef} from 'react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, act} from '@testing-library/react';
import {
  BookSwipeDeck,
  FOLIO_OS_EDGE_GUARD_PX,
  type BookSwipeDeckHandle,
} from './BookSwipeDeck';

describe('BookSwipeDeck (React 19 ref + Folio choreography & OS edge guard)', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  it('supports React 19 ref prop imperative navigation and fires onIndexPreview before commit', () => {
    const deckRef = createRef<BookSwipeDeckHandle>();
    const onPreview = vi.fn();
    const onCommit = vi.fn();

    render(
      <BookSwipeDeck
        ref={deckRef}
        variant="folio"
        bookIds={['b-1', 'b-2', 'b-3']}
        activeIndex={0}
        onIndexPreview={onPreview}
        onIndexCommit={onCommit}
        renderSlide={({bookId}) => <div>{bookId}</div>}
      />,
    );

    expect(screen.getByTestId('book-swipe-deck')).toHaveAttribute(
      'data-variant',
      'folio',
    );

    act(() => {
      deckRef.current?.slideNext();
    });
    expect(onPreview).toHaveBeenCalledWith(1);
    expect(onCommit).toHaveBeenCalledWith(1);
  });

  it('ignores OS edge-back swipe gestures within 20px of viewport edges in folio mode while committing interior swipes', () => {
    const onCommit = vi.fn();
    render(
      <BookSwipeDeck
        variant="folio"
        bookIds={['b-1', 'b-2', 'b-3']}
        activeIndex={1}
        onIndexCommit={onCommit}
        renderSlide={({bookId}) => <div>{bookId}</div>}
      />,
    );

    const deck = screen.getByTestId('book-swipe-deck');

    // 1. Touch starting inside left 20px OS edge zone is ignored
    fireEvent.touchStart(deck, {
      touches: [{clientX: FOLIO_OS_EDGE_GUARD_PX - 5, clientY: 200}],
    });
    fireEvent.touchMove(deck, {
      touches: [{clientX: 250, clientY: 200}],
    });
    fireEvent.touchEnd(deck, {
      changedTouches: [{clientX: 250, clientY: 200}],
    });
    expect(onCommit).not.toHaveBeenCalled();

    // 2. Interior horizontal swipe commits cleanly
    fireEvent.touchStart(deck, {touches: [{clientX: 280, clientY: 200}]});
    fireEvent.touchMove(deck, {touches: [{clientX: 80, clientY: 202}]});
    fireEvent.touchEnd(deck, {changedTouches: [{clientX: 80, clientY: 202}]});
    expect(onCommit).toHaveBeenCalledWith(2);
  });

  it('never hijacks horizontal touch scrolling originating inside a data-horizontal-scroll shelf rail', () => {
    const onCommit = vi.fn();
    render(
      <BookSwipeDeck
        variant="folio"
        bookIds={['b-1', 'b-2', 'b-3']}
        activeIndex={1}
        onIndexCommit={onCommit}
        renderSlide={({bookId}) => (
          <div>
            <span>{bookId}</span>
            <div
              data-testid={`shelf-rail-${bookId}`}
              data-no-swipe="true"
              data-horizontal-scroll="true"
            >
              <a href="#item-1" data-testid={`shelf-item-${bookId}`}>
                Sibling Volume
              </a>
            </div>
          </div>
        )}
      />,
    );

    const railItem = screen.getByTestId('shelf-item-b-2');
    fireEvent.touchStart(railItem, {touches: [{clientX: 280, clientY: 200}]});
    fireEvent.touchMove(railItem, {touches: [{clientX: 60, clientY: 202}]});
    fireEvent.touchEnd(railItem, {
      changedTouches: [{clientX: 60, clientY: 202}],
    });

    expect(onCommit).not.toHaveBeenCalled();
  });
});
