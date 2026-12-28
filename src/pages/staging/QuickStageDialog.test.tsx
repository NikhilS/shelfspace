import {beforeEach, describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {QuickStageDialog} from './QuickStageDialog';

const {mockNavigate, mockSearchByTitleMutate} = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockSearchByTitleMutate: vi.fn().mockResolvedValue([
    {
      title: 'Invisible Cities',
      author: 'Italo Calvino',
      isbn: '9780156453806',
    },
  ]),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...(actual as Record<string, unknown>),
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../../lib/trpc', () => ({
  trpcVanilla: {
    catalog: {
      searchByIsbn: {mutate: vi.fn().mockResolvedValue(null)},
      searchByTitle: {mutate: mockSearchByTitleMutate},
    },
  },
}));

describe('QuickStageDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('stages books from search while staying open, stages pasted lists, and deep-links top mode chips', async () => {
    const onClose = vi.fn();
    const onStageCandidates = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <QuickStageDialog
          isOpen={true}
          onClose={onClose}
          libraryId="lib-1"
          libraryName="Sterling Place"
          existingBooks={[]}
          onStageCandidates={onStageCandidates}
        />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByTestId('quick-stage-note-input'), {
      target: {value: 'Spring order'},
    });

    const searchInput = screen.getByPlaceholderText(
      /Search by title, author, or ISBN/i,
    );
    fireEvent.change(searchInput, {target: {value: 'Invisible Cities'}});
    fireEvent.submit(searchInput.closest('form')!);

    expect(await screen.findByText('Invisible Cities')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', {name: /^Stage/i})[0]);

    await waitFor(() => {
      expect(onStageCandidates).toHaveBeenCalledWith(
        [expect.objectContaining({title: 'Invisible Cities'})],
        'Spring order',
      );
    });
    expect(screen.getByTestId('quick-stage-session-done')).toHaveTextContent(
      '1',
    );

    // Switch to Paste List tab and submit bulk lines
    fireEvent.click(screen.getByTestId('quick-stage-mode-bulk'));
    fireEvent.change(screen.getByTestId('quick-stage-bulk-textarea'), {
      target: {value: '9780140449136\nPiranesi — Susanna Clarke'},
    });
    fireEvent.click(screen.getByTestId('quick-stage-bulk-submit'));

    await waitFor(() => {
      expect(onStageCandidates).toHaveBeenCalledWith(
        [
          {isbn: '9780140449136'},
          {title: 'Piranesi', author: 'Susanna Clarke'},
        ],
        'Spring order',
      );
    });

    // Tapping Barcode in the top mode strip deep-links directly to ?destination=staging&tab=scan&note=Spring+order
    fireEvent.click(screen.getByTestId('quick-stage-mode-scan'));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/library/lib-1/add?destination=staging&tab=scan&note=Spring+order',
    );
  });
});
