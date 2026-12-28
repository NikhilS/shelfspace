import {beforeEach, describe, expect, it, vi} from 'vitest';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {CaptureShelfTab} from './CaptureShelfTab';

let capturedOnBooksExtracted:
  | ((books: Array<{title: string; author: string; isbn?: string}>) => void)
  | null = null;

vi.mock('../../components/import/CameraScanner', () => ({
  CameraScanner: ({
    onBooksExtracted,
  }: {
    onBooksExtracted: (
      books: Array<{title: string; author: string; isbn?: string}>,
    ) => void;
  }) => {
    capturedOnBooksExtracted = onBooksExtracted;
    return <div data-testid="mock-camera-scanner" />;
  },
}));

describe('CaptureShelfTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedOnBooksExtracted = null;
  });

  it('shows AI Plan notice when hasAiPlan is false without mounting CameraScanner', () => {
    render(
      <CaptureShelfTab
        addBooks={vi.fn()}
        existingBooks={[]}
        allowDuplicates={false}
        hasAiPlan={false}
      />,
    );

    expect(
      screen.getByTestId('capture-shelf-ai-plan-notice'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('mock-camera-scanner')).not.toBeInTheDocument();
  });

  it('pre-unchecks already-owned books when allowDuplicates is false and commits only new books', async () => {
    const addBooks = vi.fn().mockResolvedValue(undefined);

    render(
      <CaptureShelfTab
        addBooks={addBooks}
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
        hasAiPlan={true}
      />,
    );

    expect(capturedOnBooksExtracted).not.toBeNull();
    act(() => {
      capturedOnBooksExtracted!([
        {title: 'Piranesi', author: 'Susanna Clarke'},
        {title: 'Invisible Cities', author: 'Italo Calvino'},
      ]);
    });

    expect(await screen.findByText('Found 2 Books')).toBeInTheDocument();
    expect(
      screen.getByTestId('extracted-duplicates-summary'),
    ).toHaveTextContent('1 already in library');

    // Only the 1 non-duplicate book is pre-selected
    const addSelectedBtn = screen.getByRole('button', {
      name: /Add Selected \(1\)/i,
    });
    fireEvent.click(addSelectedBtn);

    await waitFor(() => {
      expect(addBooks).toHaveBeenCalledWith([
        expect.objectContaining({
          title: 'Invisible Cities',
          author: 'Italo Calvino',
        }),
      ]);
    });
  });
});
