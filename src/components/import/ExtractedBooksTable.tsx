import {useMemo, useState} from 'react';
import {BookPlus, Check, Loader2, Pencil, X} from 'lucide-react';
import {
  toTitleCase,
  cn,
  triggerHaptics,
  filterDuplicateBooks,
  isDuplicateBook,
  normalizeBookDetails,
} from '../../lib/utils';
import {toast} from 'sonner';
import {Badge} from '../ui/badge';
import {Checkbox} from '../ui/checkbox';
import {Button} from '../ui/button';
import {Input} from '../ui/input';
import {MonographCoverFallback} from '../book/MonographCoverFallback';
import {type BookDetails} from '../../types';

export interface ExtractedBook {
  rowId?: string;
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
}

interface ExtractedBooksTableProps<T extends ExtractedBook = ExtractedBook> {
  extractedBooks: T[];
  setExtractedBooks: (books: T[] | ((prev: T[]) => T[])) => void;
  selectedExtracted: Set<string>;
  setSelectedExtracted: (
    set: Set<string> | ((prev: Set<string>) => Set<string>),
  ) => void;
  allowDuplicates: boolean;
  existingBooks: BookDetails[];
  csvFormat: 'physical' | 'digital';
  addBooks: (books: BookDetails[]) => Promise<BookDetails[] | void | undefined>;
  mode?: 'library' | 'reading';
  destination?: 'shelf' | 'staging';
}

export function getExtractedRowKey(book: {
  rowId?: string;
  title: string;
  author: string;
}): string {
  return book.rowId || `${book.title}::${book.author}`;
}

export function ExtractedBooksTable<T extends ExtractedBook>({
  extractedBooks,
  setExtractedBooks,
  selectedExtracted,
  setSelectedExtracted,
  allowDuplicates,
  existingBooks,
  csvFormat,
  addBooks,
  mode = 'library',
  destination = 'shelf',
}: ExtractedBooksTableProps<T>) {
  const [isAddingAll, setIsAddingAll] = useState(false);
  const [editingRowKey, setEditingRowKey] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAuthor, setEditAuthor] = useState('');

  const duplicateKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const book of extractedBooks) {
      if (isDuplicateBook(book, existingBooks)) {
        keys.add(getExtractedRowKey(book));
      }
    }
    return keys;
  }, [existingBooks, extractedBooks]);

  const allSelected =
    extractedBooks.length > 0 &&
    extractedBooks.every(b => selectedExtracted.has(getExtractedRowKey(b)));
  const someSelected =
    extractedBooks.length > 0 &&
    extractedBooks.some(b => selectedExtracted.has(getExtractedRowKey(b))) &&
    !allSelected;

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedExtracted(new Set());
    } else {
      setSelectedExtracted(
        new Set(extractedBooks.map(b => getExtractedRowKey(b))),
      );
    }
  };

  const handleSelectUniqueOnly = () => {
    setSelectedExtracted(
      new Set(
        extractedBooks
          .map(b => getExtractedRowKey(b))
          .filter(key => !duplicateKeys.has(key)),
      ),
    );
  };

  const toggleSelect = (book: ExtractedBook) => {
    const id = getExtractedRowKey(book);
    setSelectedExtracted(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const startEditingRow = (book: ExtractedBook) => {
    setEditingRowKey(getExtractedRowKey(book));
    setEditTitle(book.title);
    setEditAuthor(book.author);
  };

  const saveEditedRow = (originalBook: T) => {
    const trimmedTitle = editTitle.trim();
    const trimmedAuthor = editAuthor.trim() || 'Unknown Author';
    if (!trimmedTitle) {
      toast.error('Title cannot be empty.');
      return;
    }
    const oldKey = getExtractedRowKey(originalBook);
    const updatedBook: T = {
      ...originalBook,
      title: trimmedTitle,
      author: trimmedAuthor,
    };
    const newKey = getExtractedRowKey(updatedBook);

    setExtractedBooks(prev =>
      prev.map(item =>
        getExtractedRowKey(item) === oldKey ? updatedBook : item,
      ),
    );
    if (oldKey !== newKey) {
      setSelectedExtracted(prev => {
        const next = new Set(prev);
        if (next.has(oldKey)) {
          next.delete(oldKey);
          next.add(newKey);
        }
        return next;
      });
    }
    setEditingRowKey(null);
  };

  const handleAddSelectedExtracted = async () => {
    const selectedBooks = extractedBooks.filter(book =>
      selectedExtracted.has(getExtractedRowKey(book)),
    );

    if (selectedBooks.length === 0) {
      return;
    }

    setIsAddingAll(true);
    try {
      const mappedBooksInput = selectedBooks.map(book => ({
        ...book,
        format: book.format || csvFormat,
      }));

      let booksToSave: BookDetails[];

      if (!allowDuplicates && destination !== 'staging') {
        const {unique, duplicatesFromInput} = filterDuplicateBooks(
          mappedBooksInput,
          existingBooks,
        );
        booksToSave = unique;

        const duplicateCount = duplicatesFromInput.length;
        if (duplicateCount > 0) {
          triggerHaptics([50, 100, 50]);
          toast.info(
            `Skipped ${duplicateCount} duplicate ${duplicateCount === 1 ? 'book' : 'books'}.`,
          );
        }
      } else {
        booksToSave = mappedBooksInput.map(book => normalizeBookDetails(book));
      }

      if (booksToSave.length === 0) {
        triggerHaptics([50, 100, 50]);
        toast.info(
          mode === 'reading'
            ? 'All selected books are already on your reading list.'
            : 'All selected books are already in this library.',
        );
        return;
      }

      await addBooks(booksToSave);
      triggerHaptics([30, 50, 30]);

      const committedKeys = new Set(
        selectedBooks.map(b => getExtractedRowKey(b)),
      );
      setExtractedBooks(prev =>
        prev.filter(b => !committedKeys.has(getExtractedRowKey(b))),
      );
      setSelectedExtracted(prev => {
        const next = new Set(prev);
        committedKeys.forEach(k => next.delete(k));
        return next;
      });
    } catch (e: unknown) {
      console.error('Error adding extracted books:', e);
      triggerHaptics([50, 100, 50]);
    } finally {
      setIsAddingAll(false);
    }
  };

  const selectedCount = extractedBooks.reduce(
    (acc, book) =>
      acc + (selectedExtracted.has(getExtractedRowKey(book)) ? 1 : 0),
    0,
  );

  const actionVerb =
    destination === 'staging' ? 'Stage Selected' : 'Add Selected';

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-col gap-2 sticky top-[52px] sm:top-16 bg-surface/95 backdrop-blur-md py-3 px-3.5 z-10 border border-outline-variant/50 rounded-xl shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-base sm:text-xl font-semibold text-on-surface tracking-tight">
              Found {extractedBooks.length}{' '}
              {extractedBooks.length === 1 ? 'Book' : 'Books'}
            </h3>
            {duplicateKeys.size > 0 && (
              <Badge
                variant="outline"
                size="sm"
                data-testid="extracted-duplicates-summary"
                className="font-sans text-xs"
              >
                {duplicateKeys.size} already{' '}
                {mode === 'reading' ? 'tracked' : 'in library'}
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 text-xs sm:text-sm font-sans font-semibold text-on-surface cursor-pointer hover:bg-surface-container-low px-2.5 py-1.5 rounded-lg transition-colors select-none">
              <Checkbox
                checked={
                  allSelected ? true : someSelected ? 'indeterminate' : false
                }
                onCheckedChange={toggleSelectAll}
                aria-label="Select all"
              />
              <span>Select All</span>
            </label>

            {duplicateKeys.size > 0 &&
              duplicateKeys.size < extractedBooks.length && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleSelectUniqueOnly}
                  data-testid="extracted-select-new-only"
                  className="rounded-lg text-xs h-8 px-2.5"
                >
                  New Only ({extractedBooks.length - duplicateKeys.size})
                </Button>
              )}

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setExtractedBooks([]);
                setSelectedExtracted(new Set());
              }}
              className="rounded-lg text-on-surface-variant h-8 px-2.5"
              title="Clear and start over"
            >
              <X className="w-4 h-4 sm:mr-1" />
              <span className="hidden sm:inline">Clear</span>
            </Button>

            <Button
              type="button"
              onClick={() => void handleAddSelectedExtracted()}
              disabled={isAddingAll || selectedCount === 0}
              className="rounded-lg font-sans font-semibold gap-1.5 h-9 px-3.5"
            >
              {isAddingAll ? (
                <Loader2 className="animate-spin" size={15} />
              ) : (
                <BookPlus size={15} strokeWidth={2.25} />
              )}
              <span>
                {actionVerb}{' '}
                <span className="font-mono tabular-nums">
                  ({selectedCount})
                </span>
              </span>
            </Button>
          </div>
        </div>

        {isAddingAll && (
          <p
            role="status"
            className="text-xs text-on-surface-variant font-sans font-medium pt-1 border-t border-outline-variant/30"
          >
            {destination === 'staging'
              ? `Staging ${selectedCount} ${selectedCount === 1 ? 'book' : 'books'} for review…`
              : `Saving ${selectedCount} ${selectedCount === 1 ? 'book' : 'books'} to your ${mode === 'reading' ? 'reading list' : 'library'}…`}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {extractedBooks.map((book, idx) => {
          const rowKey = getExtractedRowKey(book);
          const isSelected = selectedExtracted.has(rowKey);
          const isDuplicate = duplicateKeys.has(rowKey);
          const isEditing = editingRowKey === rowKey;

          return (
            <div
              key={rowKey}
              className={cn(
                'p-3.5 rounded-xl border transition-colors flex gap-3 items-start',
                isSelected
                  ? 'border-primary bg-surface ring-1 ring-primary/20 shadow-2xs'
                  : 'border-outline-variant/45 bg-surface-container-low/55 hover:border-outline-variant/80',
              )}
            >
              <div className="pt-0.5">
                <Checkbox
                  checked={isSelected}
                  onCheckedChange={() => toggleSelect(book)}
                  aria-label={`Select ${book.title}`}
                  className="mt-0.5"
                />
              </div>

              {book.spineImageUrl ? (
                <img
                  src={book.spineImageUrl}
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                  className="w-4 h-14 rounded-xs object-cover border border-outline-variant/60 shadow-2xs shrink-0 self-center"
                />
              ) : (
                <MonographCoverFallback
                  title={book.title}
                  author={book.author}
                  publishedYear={book.publishedDate}
                  variant="compact"
                  className="w-10 h-14 rounded-xs shrink-0"
                />
              )}

              <div className="flex-1 min-w-0">
                {isEditing ? (
                  <div className="space-y-2">
                    <Input
                      value={editTitle}
                      onChange={e => setEditTitle(e.target.value)}
                      aria-label="Edit book title"
                      placeholder="Book title"
                      data-testid={`extracted-edit-title-${idx}`}
                      className="h-8 text-xs rounded-md bg-surface"
                    />
                    <Input
                      value={editAuthor}
                      onChange={e => setEditAuthor(e.target.value)}
                      aria-label="Edit book author"
                      placeholder="Author"
                      data-testid={`extracted-edit-author-${idx}`}
                      className="h-8 text-xs rounded-md bg-surface"
                    />
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => saveEditedRow(book)}
                        data-testid={`extracted-save-edit-${idx}`}
                        className="rounded-md h-7 px-2.5 text-xs gap-1"
                      >
                        <Check className="w-3 h-3" />
                        <span>Save</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditingRowKey(null)}
                        className="rounded-md h-7 px-2 text-xs"
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div
                    onClick={() => toggleSelect(book)}
                    className="cursor-pointer select-none"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h4
                        className="font-display font-semibold text-sm sm:text-base text-on-surface line-clamp-2 leading-snug tracking-tight"
                        title={book.title}
                      >
                        {toTitleCase(book.title)}
                      </h4>
                      {isDuplicate && (
                        <Badge
                          variant="outline"
                          size="sm"
                          data-testid="extracted-duplicate-badge"
                          className="text-[11px] font-sans"
                        >
                          {mode === 'reading'
                            ? 'On Reading List'
                            : 'Already in Library'}
                        </Badge>
                      )}
                    </div>
                    <p
                      className="text-on-surface-variant text-xs sm:text-sm truncate mt-0.5 font-medium"
                      title={book.author}
                    >
                      {toTitleCase(book.author)}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      {book.isbn && book.isbn !== 'null' && (
                        <span className="text-outline text-xs font-mono tabular-nums font-medium">
                          ISBN {book.isbn}
                        </span>
                      )}
                      {book.primaryGenre && (
                        <Badge
                          variant="secondary"
                          size="sm"
                          className="text-[11px] font-sans"
                        >
                          {book.primaryGenre}
                        </Badge>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {!isEditing && (
                <button
                  type="button"
                  onClick={() => startEditingRow(book)}
                  aria-label={`Edit ${book.title}`}
                  data-testid={`edit-extracted-row-${idx}`}
                  className="p-1.5 rounded-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors shrink-0 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
