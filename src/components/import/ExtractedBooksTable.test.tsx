import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {useState} from 'react';
import {ExtractedBooksTable, type ExtractedBook} from './ExtractedBooksTable';

function StatefulHarness({
  initialBooks,
  existingBooks = [],
  allowDuplicates = false,
  onAdd,
}: {
  initialBooks: ExtractedBook[];
  existingBooks?: Array<{
    title: string;
    author: string;
    isbn: string;
    coverUrl: string;
    publishedDate: string;
  }>;
  allowDuplicates?: boolean;
  onAdd: (books: unknown[]) => Promise<void>;
}) {
  const [books, setBooks] = useState<ExtractedBook[]>(initialBooks);
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(initialBooks.map(b => b.rowId || `${b.title}::${b.author}`)),
  );
  return (
    <ExtractedBooksTable
      extractedBooks={books}
      setExtractedBooks={setBooks}
      selectedExtracted={selected}
      setSelectedExtracted={setSelected}
      allowDuplicates={allowDuplicates}
      existingBooks={existingBooks}
      addBooks={onAdd}
      csvFormat="physical"
    />
  );
}

describe('ExtractedBooksTable', () => {
  const mockBooks = [
    {rowId: 'r-1', title: 'Book 1', author: 'Author 1', isbn: '111'},
    {rowId: 'r-2', title: 'Book 2', author: 'Author 2', isbn: '222'},
  ];

  const mockSetExtractedBooks = vi.fn();
  const mockSetSelectedExtracted = vi.fn();
  const mockOnAdd = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders table with books and mobile-visible Select All', () => {
    render(
      <ExtractedBooksTable
        extractedBooks={mockBooks}
        setExtractedBooks={mockSetExtractedBooks}
        selectedExtracted={new Set(['r-1'])}
        setSelectedExtracted={mockSetSelectedExtracted}
        allowDuplicates={true}
        existingBooks={[]}
        addBooks={mockOnAdd}
        csvFormat="physical"
      />,
    );

    expect(screen.getByText('Book 1')).toBeInTheDocument();
    expect(screen.getByText('Author 1')).toBeInTheDocument();
    expect(screen.getByText('Book 2')).toBeInTheDocument();
    expect(screen.getByText('Author 2')).toBeInTheDocument();

    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]);
    expect(mockSetSelectedExtracted).toHaveBeenCalled();
  });

  it('isolates colliding title+author rows via rowId and supports inline OCR title/author editing', async () => {
    const onAdd = vi.fn().mockResolvedValue(undefined);

    render(
      <StatefulHarness
        initialBooks={[
          {rowId: 'row-a', title: 'Dune', author: 'Frank Herbert', isbn: '111'},
          {rowId: 'row-b', title: 'Dune', author: 'Frank Herbert', isbn: '222'},
        ]}
        allowDuplicates={true}
        onAdd={onAdd}
      />,
    );

    // Edit row 0 title inline before committing
    fireEvent.click(screen.getByTestId('edit-extracted-row-0'));
    fireEvent.change(screen.getByTestId('extracted-edit-title-0'), {
      target: {value: 'Dune Messiah'},
    });
    fireEvent.click(screen.getByTestId('extracted-save-edit-0'));

    expect(screen.getByText('Dune Messiah')).toBeInTheDocument();

    // Uncheck second row ("Dune") so only "Dune Messiah" is committed
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[2]);

    fireEvent.click(screen.getByRole('button', {name: /Add Selected \(1\)/i}));

    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledWith([
        expect.objectContaining({
          title: 'Dune Messiah',
          isbn: '111',
        }),
      ]);
    });

    // Second colliding row remains intact in table
    expect(screen.getByText('Found 1 Book')).toBeInTheDocument();
    expect(screen.getByText('ISBN 222')).toBeInTheDocument();
  });
});
