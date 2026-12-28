import {useState} from 'react';
import {Sparkles} from 'lucide-react';
import {type BookDetails} from '../../types';
import {CameraScanner} from '../../components/import/CameraScanner';
import {ExtractedBooksTable} from '../../components/import/ExtractedBooksTable';
import {ShelfViewfinderIllustration} from '../../components/ui/empty-state-illustrations';
import {createExtractedRowId} from '../../lib/parseBookLines';
import {isDuplicateBook, triggerHaptics} from '../../lib/utils';

interface CaptureShelfTabProps {
  addBooks: (books: BookDetails[]) => Promise<BookDetails[] | void | undefined>;
  existingBooks: BookDetails[];
  allowDuplicates: boolean;
  hasAiPlan?: boolean;
  destination?: 'shelf' | 'staging';
}

export function CaptureShelfTab({
  addBooks,
  existingBooks,
  allowDuplicates,
  hasAiPlan = true,
  destination = 'shelf',
}: CaptureShelfTabProps) {
  const [extractedBooks, setExtractedBooks] = useState<
    Array<{
      rowId: string;
      title: string;
      author: string;
      isbn?: string;
      primaryGenre?: string;
      subgenres?: string[];
      isCustomPrimary?: boolean;
      format?: 'physical' | 'digital';
      coverUrl?: string;
      spineImageUrl?: string;
      publishedDate?: string;
    }>
  >([]);
  const [selectedExtracted, setSelectedExtracted] = useState<Set<string>>(
    new Set(),
  );
  const [isExtracting, setIsExtracting] = useState(false);

  if (!hasAiPlan) {
    return (
      <div
        className="w-full max-w-lg mx-auto py-14 px-6 text-center rounded-xl border border-outline-variant/50 bg-surface-container-low/50 flex flex-col items-center gap-3"
        data-testid="capture-shelf-ai-plan-notice"
      >
        <ShelfViewfinderIllustration className="w-20 h-16 mb-1" />
        <h3 className="font-display text-lg font-semibold text-primary">
          Photo Shelf Scan
        </h3>
        <p className="font-sans text-xs sm:text-sm text-on-surface-variant max-w-md leading-relaxed">
          Shelf photo scanning uses Gemini AI. You can still add books anytime
          by search, ISBN barcode, CSV or pasted list, or manual entry.
        </p>
        <span
          className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-sans font-medium bg-surface-container text-on-surface-variant border border-outline-variant/50"
          title="Requires AI Plan (Admin-enabled)"
        >
          <Sparkles className="w-3.5 h-3.5 text-on-surface-variant/70" />
          Requires AI Plan (Admin-enabled)
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-6 flex flex-col items-center">
      {extractedBooks.length === 0 && (
        <CameraScanner
          onBooksExtracted={books => {
            triggerHaptics([50]);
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
        />
      )}

      {extractedBooks.length > 0 && (
        <ExtractedBooksTable
          extractedBooks={extractedBooks}
          setExtractedBooks={setExtractedBooks}
          selectedExtracted={selectedExtracted}
          setSelectedExtracted={setSelectedExtracted}
          allowDuplicates={allowDuplicates}
          existingBooks={existingBooks}
          csvFormat="physical"
          addBooks={addBooks}
          destination={destination}
        />
      )}
    </div>
  );
}
