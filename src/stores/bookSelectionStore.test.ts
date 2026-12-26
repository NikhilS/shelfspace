import {describe, it, expect, beforeEach} from 'vitest';
import {useBookSelectionStore} from './bookSelectionStore';

describe('useBookSelectionStore Zustand store unit suite', () => {
  beforeEach(() => {
    useBookSelectionStore.getState().clearSelection();
  });

  it('toggles individual book selection, bulk toggles all books, and clears selection', () => {
    expect(useBookSelectionStore.getState().selectedBookIds.size).toBe(0);

    useBookSelectionStore.getState().toggleBookSelection('b1');
    expect(useBookSelectionStore.getState().selectedBookIds.has('b1')).toBe(
      true,
    );

    useBookSelectionStore.getState().toggleBookSelection('b1');
    expect(useBookSelectionStore.getState().selectedBookIds.has('b1')).toBe(
      false,
    );

    // Toggle all selects all when not all are currently selected
    useBookSelectionStore.getState().toggleAllBooks(['b1', 'b2', 'b3']);
    expect(
      Array.from(useBookSelectionStore.getState().selectedBookIds),
    ).toEqual(['b1', 'b2', 'b3']);

    // Calling toggleAllBooks again when all are selected deselects them
    useBookSelectionStore.getState().toggleAllBooks(['b1', 'b2', 'b3']);
    expect(useBookSelectionStore.getState().selectedBookIds.size).toBe(0);

    useBookSelectionStore.getState().toggleBookSelection('b9');
    useBookSelectionStore.getState().clearSelection();
    expect(useBookSelectionStore.getState().selectedBookIds.size).toBe(0);
  });
});
