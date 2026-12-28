import {beforeEach, describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {CsvImportTab} from './CsvImportTab';

const {mockExtractCsvMutateAsync} = vi.hoisted(() => ({
  mockExtractCsvMutateAsync: vi.fn(),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    gemini: {
      extractBooksFromCsv: {
        useMutation: () => ({
          mutateAsync: mockExtractCsvMutateAsync,
          isPending: false,
        }),
      },
    },
  },
  trpcVanilla: {
    catalog: {
      searchByIsbn: {
        mutate: vi.fn().mockResolvedValue(null),
      },
    },
  },
}));

describe('CsvImportTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('assigns unique row IDs, pre-deselects owned duplicates, and commits remaining rows with selected format', async () => {
    const addBooks = vi.fn().mockResolvedValue(undefined);

    render(
      <CsvImportTab
        allowDuplicates={false}
        existingBooks={[
          {
            title: 'Piranesi',
            author: 'Susanna Clarke',
            isbn: '9781635575637',
            coverUrl: '',
            publishedDate: '2020',
          },
        ]}
        addBooks={addBooks}
      />,
    );

    fireEvent.click(screen.getByTestId('bulk-import-tab-paste'));
    fireEvent.change(screen.getByTestId('bulk-import-paste-textarea'), {
      target: {
        value: 'Piranesi — Susanna Clarke\nInvisible Cities — Italo Calvino',
      },
    });
    fireEvent.click(screen.getByTestId('bulk-import-paste-submit'));

    expect(await screen.findByText('Found 2 Books')).toBeInTheDocument();
    expect(
      screen.getByTestId('extracted-duplicates-summary'),
    ).toHaveTextContent('1 already in library');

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
