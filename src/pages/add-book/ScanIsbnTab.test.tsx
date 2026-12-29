import {beforeEach, describe, expect, it, vi} from 'vitest';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {ScanIsbnTab} from './ScanIsbnTab';
import {trpcVanilla} from '../../lib/trpc';

let capturedOnScan: ((isbn: string) => Promise<void> | void) | null = null;

vi.mock('../../components/import/BarcodeScanner', () => ({
  BarcodeScanner: ({onScan}: {onScan: (isbn: string) => void}) => {
    capturedOnScan = onScan;
    return <div data-testid="mock-barcode-scanner" />;
  },
}));

vi.mock('../../lib/trpc', () => ({
  trpcVanilla: {
    catalog: {
      search: {
        query: vi.fn(),
      },
    },
  },
}));

describe('ScanIsbnTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedOnScan = null;
  });

  it('keeps scanned row selected and commits cleanly even when catalog returns ISBN-10 for a scanned EAN-13', async () => {
    vi.mocked(trpcVanilla.catalog.search.query).mockResolvedValueOnce({
      books: [
        {
          title: 'The Odyssey',
          author: 'Homer',
          isbn: '0140449132',
          coverUrl: '',
          publishedDate: '1996',
        },
      ],
    });

    const addBooks = vi.fn().mockResolvedValue(undefined);

    render(
      <ScanIsbnTab
        addBooks={addBooks}
        isAddingAll={false}
        existingBooks={[]}
        allowDuplicates={false}
      />,
    );

    expect(capturedOnScan).not.toBeNull();
    await act(async () => {
      await capturedOnScan!('9780140449136');
    });

    expect(await screen.findByText('Scanned 1 Book')).toBeInTheDocument();
    const addSelectedBtn = screen.getByRole('button', {
      name: /Add Selected \(1\)/i,
    });
    expect(addSelectedBtn).not.toBeDisabled();

    fireEvent.click(addSelectedBtn);

    await waitFor(() => {
      expect(addBooks).toHaveBeenCalledWith([
        expect.objectContaining({
          title: 'The Odyssey',
          author: 'Homer',
          isbn: '0140449132',
          format: 'physical',
        }),
      ]);
    });
  });

  it('supports manual ISBN fallback input and blocks true duplicates without falsely blocking shared generic titles', async () => {
    vi.mocked(trpcVanilla.catalog.search.query)
      .mockResolvedValueOnce({
        books: [
          {
            title: 'Piranesi',
            author: 'Susanna Clarke',
            isbn: '9781635575637',
            coverUrl: '',
            publishedDate: '2020',
          },
        ],
      })
      .mockResolvedValueOnce({
        books: [
          {
            title: 'Selected Poems',
            author: 'W.H. Auden',
            isbn: '9780679724773',
            coverUrl: '',
            publishedDate: '1991',
          },
        ],
      });

    const addBooks = vi.fn().mockResolvedValue(undefined);

    render(
      <ScanIsbnTab
        addBooks={addBooks}
        isAddingAll={false}
        existingBooks={[
          {
            title: 'Piranesi',
            author: 'Susanna Clarke',
            isbn: '9781635575637',
            coverUrl: '',
            publishedDate: '2020',
          },
          {
            title: 'Selected Poems',
            author: 'Emily Dickinson',
            isbn: '',
            coverUrl: '',
            publishedDate: '1960',
          },
        ]}
        allowDuplicates={false}
      />,
    );

    const manualInput = screen.getByTestId('scan-manual-isbn-input');
    fireEvent.change(manualInput, {target: {value: '9781635575637'}});
    fireEvent.submit(manualInput.closest('form')!);

    await waitFor(() => {
      expect(trpcVanilla.catalog.search.query).toHaveBeenCalledTimes(1);
    });
    // Duplicate Piranesi was skipped
    expect(screen.queryByText('Scanned 1 Book')).not.toBeInTheDocument();

    // Scanning "Selected Poems" by W.H. Auden succeeds even though Emily Dickinson's "Selected Poems" is on shelf
    fireEvent.change(manualInput, {target: {value: '978-0-679-72477-3'}});
    fireEvent.submit(manualInput.closest('form')!);

    expect(await screen.findByText('Scanned 1 Book')).toBeInTheDocument();
    expect(screen.getByText('Selected Poems')).toBeInTheDocument();
  });

  it('restores scanned rows if addBooks throws', async () => {
    vi.mocked(trpcVanilla.catalog.search.query).mockResolvedValueOnce({
      books: [
        {
          title: 'Dune',
          author: 'Frank Herbert',
          isbn: '9780441172719',
          coverUrl: '',
          publishedDate: '1965',
        },
      ],
    });

    const addBooks = vi.fn().mockRejectedValueOnce(new Error('Save failed'));

    render(
      <ScanIsbnTab
        addBooks={addBooks}
        isAddingAll={false}
        existingBooks={[]}
        allowDuplicates={false}
      />,
    );

    await act(async () => {
      await capturedOnScan!('9780441172719');
    });
    expect(await screen.findByText('Scanned 1 Book')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: /Add Selected \(1\)/i}));

    await waitFor(() => {
      expect(addBooks).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Scanned 1 Book')).toBeInTheDocument();
    });
  });
});
