import {beforeEach, describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {toast} from 'sonner';
import {ManualEntryTab} from './ManualEntryTab';

vi.mock('sonner', () => ({
  toast: {
    info: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock('../../components/import/CoverCamera', () => ({
  CoverCamera: ({
    onCapture,
  }: {
    onCapture: (img: string) => void;
    onCancel: () => void;
  }) => (
    <button
      type="button"
      data-testid="mock-cover-capture"
      onClick={() => onCapture('data:image/jpeg;base64,CAPTURED')}
    >
      Simulate Capture
    </button>
  ),
}));

vi.mock('../../components/book/CoverGalleryPicker', () => ({
  CoverGalleryPicker: () => <div data-testid="mock-cover-gallery-picker" />,
}));

describe('ManualEntryTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('prefills title or ISBN from initialQuery, supports touch-visible cover removal, and resets on save', async () => {
    const addBooks = vi.fn().mockResolvedValue(undefined);

    render(
      <ManualEntryTab
        existingBooks={[]}
        allowDuplicates={false}
        addBooks={addBooks}
        initialQuery="The Rings of Saturn"
      />,
    );

    const titleInput = screen.getByLabelText<HTMLInputElement>(/Title/i);
    expect(titleInput.value).toBe('The Rings of Saturn');

    // Capture a cover photo and verify touch-visible remove button works
    fireEvent.click(screen.getByTestId('manual-open-cover-camera-btn'));
    fireEvent.click(screen.getByTestId('mock-cover-capture'));

    const removeCoverBtn = await screen.findByTestId('manual-remove-cover-btn');
    expect(removeCoverBtn).toBeInTheDocument();
    fireEvent.click(removeCoverBtn);
    expect(
      screen.queryByTestId('manual-remove-cover-btn'),
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Author/i), {
      target: {value: 'W.G. Sebald'},
    });
    fireEvent.click(screen.getByRole('button', {name: /Add Book to Library/i}));

    await waitFor(() => {
      expect(addBooks).toHaveBeenCalledWith([
        expect.objectContaining({
          title: 'The Rings of Saturn',
          author: 'W.G. Sebald',
        }),
      ]);
      expect(titleInput.value).toBe('');
    });
  });

  it('prefills ISBN when initialQuery is a 13-digit ISBN and blocks duplicates when allowDuplicates is false', async () => {
    const addBooks = vi.fn().mockResolvedValue(undefined);

    render(
      <ManualEntryTab
        existingBooks={[
          {
            title: 'Piranesi',
            author: 'Susanna Clarke',
            isbn: '9781635575637',
            coverUrl: '',
            publishedDate: '2020',
          },
        ]}
        allowDuplicates={false}
        addBooks={addBooks}
        initialQuery="978-1-63557-563-7"
      />,
    );

    const isbnInput = screen.getByLabelText<HTMLInputElement>(/ISBN/i);
    expect(isbnInput.value).toBe('9781635575637');

    fireEvent.change(screen.getByLabelText(/Title/i), {
      target: {value: 'Piranesi'},
    });
    fireEvent.change(screen.getByLabelText(/Author/i), {
      target: {value: 'Susanna Clarke'},
    });
    fireEvent.click(screen.getByRole('button', {name: /Add Book to Library/i}));

    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith(
        expect.stringContaining('already in this library'),
      );
    });
    expect(addBooks).not.toHaveBeenCalled();
  });
});
