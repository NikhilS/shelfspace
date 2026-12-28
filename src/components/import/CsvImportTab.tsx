import {useState} from 'react';
import {type BookDetails} from '../../types';
import {createExtractedRowId} from '../../lib/parseBookLines';
import {isDuplicateBook} from '../../lib/utils';
import {BulkImport, type BulkExtractedItem} from './BulkImport';
import {ExtractedBooksTable} from './ExtractedBooksTable';

interface CsvImportTabProps {
  allowDuplicates: boolean;
  existingBooks: BookDetails[];
  addBooks: (books: BookDetails[]) => Promise<BookDetails[] | void | undefined>;
  mode?: 'library' | 'reading';
  destination?: 'shelf' | 'staging';
}

export function CsvImportTab({
  allowDuplicates,
  existingBooks,
  addBooks,
  mode = 'library',
  destination = 'shelf',
}: CsvImportTabProps) {
  const [extractedBooks, setExtractedBooks] = useState<
    Array<BulkExtractedItem & {rowId: string}>
  >([]);
  const [selectedExtracted, setSelectedExtracted] = useState<Set<string>>(
    new Set(),
  );
  const [csvFormat, setCsvFormat] = useState<'physical' | 'digital'>(
    'physical',
  );
  const [isExtracting, setIsExtracting] = useState(false);

  return (
    <div className="space-y-6 flex flex-col items-center w-full">
      {extractedBooks.length === 0 ? (
        <BulkImport
          onBooksExtracted={books => {
            const withIds = books.map((book, idx) => ({
              ...book,
              rowId: createExtractedRowId(idx),
            }));
            setExtractedBooks(withIds);
            const preselected = withIds
              .filter(
                book =>
                  allowDuplicates ||
                  destination === 'staging' ||
                  !isDuplicateBook(book, existingBooks),
              )
              .map(book => book.rowId);
            setSelectedExtracted(new Set(preselected));
          }}
          isExtracting={isExtracting}
          setIsExtracting={setIsExtracting}
          csvFormat={csvFormat}
          setCsvFormat={setCsvFormat}
          mode={mode}
        />
      ) : (
        <ExtractedBooksTable
          extractedBooks={extractedBooks}
          setExtractedBooks={setExtractedBooks}
          selectedExtracted={selectedExtracted}
          setSelectedExtracted={setSelectedExtracted}
          allowDuplicates={allowDuplicates}
          existingBooks={existingBooks}
          csvFormat={csvFormat}
          addBooks={addBooks}
          mode={mode}
          destination={destination}
        />
      )}
    </div>
  );
}
