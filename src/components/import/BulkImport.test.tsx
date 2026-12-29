import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {BulkImport} from './BulkImport';

const {mockExtractCsvMutateAsync, mockSearchByIsbnMutate} = vi.hoisted(() => ({
  mockExtractCsvMutateAsync: vi.fn(),
  mockSearchByIsbnMutate: vi.fn(),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    catalog: {
      parseCsv: {
        useMutation: () => ({
          mutateAsync: mockExtractCsvMutateAsync,
          isPending: false,
        }),
      },
    },
  },
  trpcVanilla: {
    catalog: {
      search: {
        query: mockSearchByIsbnMutate,
      },
    },
  },
}));

describe('BulkImport', () => {
  const mockOnBooksExtracted = vi.fn();
  const mockSetIsExtracting = vi.fn();
  const mockSetCsvFormat = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockExtractCsvMutateAsync.mockResolvedValue([]);
  });

  it('renders BulkImport component with CSV dropzone and Paste Book List tabs', () => {
    render(
      <BulkImport
        onBooksExtracted={mockOnBooksExtracted}
        isExtracting={false}
        setIsExtracting={mockSetIsExtracting}
        csvFormat="physical"
        setCsvFormat={mockSetCsvFormat}
      />,
    );

    expect(screen.getByText('Upload Library CSV')).toBeInTheDocument();
    expect(screen.getByText('Default Format')).toBeInTheDocument();
    expect(screen.getByTestId('bulk-import-tab-paste')).toBeInTheDocument();
  });

  it('handles format change and drag-and-drop CSV extraction', async () => {
    mockExtractCsvMutateAsync.mockResolvedValueOnce([
      {title: 'Dune', author: 'Frank Herbert'},
    ]);

    render(
      <BulkImport
        onBooksExtracted={mockOnBooksExtracted}
        isExtracting={false}
        setIsExtracting={mockSetIsExtracting}
        csvFormat="physical"
        setCsvFormat={mockSetCsvFormat}
      />,
    );

    const select = screen.getByRole('combobox');
    fireEvent.click(select);
    fireEvent.click(screen.getByText('Digital / E-Books'));
    expect(mockSetCsvFormat).toHaveBeenCalledWith('digital');

    const csvFile = new File(
      ['Title,Author\nDune,Frank Herbert'],
      'books.csv',
      {
        type: 'text/csv',
      },
    );
    Object.defineProperty(csvFile, 'text', {
      value: () => Promise.resolve('Title,Author\nDune,Frank Herbert'),
    });

    const dropzone = screen.getByTestId('bulk-import-dropzone');
    fireEvent.drop(dropzone, {dataTransfer: {files: [csvFile]}});

    await waitFor(() => {
      expect(mockExtractCsvMutateAsync).toHaveBeenCalledWith({
        csvText: 'Title,Author\nDune,Frank Herbert',
      });
      expect(mockOnBooksExtracted).toHaveBeenCalledWith([
        {title: 'Dune', author: 'Frank Herbert'},
      ]);
    });
  });

  it('parses pasted book lists and hydrates bare ISBN lines from catalog', async () => {
    mockSearchByIsbnMutate.mockResolvedValueOnce({
      books: [
        {
          title: 'The Odyssey',
          author: 'Homer',
          isbn: '9780140449136',
        },
      ],
    });

    render(
      <BulkImport
        onBooksExtracted={mockOnBooksExtracted}
        isExtracting={false}
        setIsExtracting={mockSetIsExtracting}
        csvFormat="digital"
        setCsvFormat={mockSetCsvFormat}
      />,
    );

    fireEvent.click(screen.getByTestId('bulk-import-tab-paste'));
    const textarea = screen.getByTestId('bulk-import-paste-textarea');
    fireEvent.change(textarea, {
      target: {
        value: '9780140449136\nInvisible Cities — Italo Calvino',
      },
    });

    fireEvent.click(screen.getByTestId('bulk-import-paste-submit'));

    await waitFor(() => {
      expect(mockSearchByIsbnMutate).toHaveBeenCalledWith({
        isbn: '9780140449136',
        priority: 'INTERACTIVE',
      });
      expect(mockOnBooksExtracted).toHaveBeenCalledWith([
        expect.objectContaining({
          title: 'The Odyssey',
          author: 'Homer',
          isbn: '9780140449136',
          format: 'digital',
        }),
        expect.objectContaining({
          title: 'Invisible Cities',
          author: 'Italo Calvino',
          format: 'digital',
        }),
      ]);
    });
  });

  it('displays extracting state', () => {
    render(
      <BulkImport
        onBooksExtracted={mockOnBooksExtracted}
        isExtracting={true}
        setIsExtracting={mockSetIsExtracting}
        csvFormat="physical"
        setCsvFormat={mockSetCsvFormat}
      />,
    );

    expect(screen.getByText(/Processing CSV.../i)).toBeInTheDocument();
  });
});
