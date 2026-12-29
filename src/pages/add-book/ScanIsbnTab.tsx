import type React from 'react';
import {useState, useRef, useMemo} from 'react';
import {type BookDetails} from '../../types';
import {trpcVanilla} from '../../lib/trpc';
import {BarcodeScanner} from '../../components/import/BarcodeScanner';
import {Loader2, X, BookPlus, Search} from 'lucide-react';
import {toast} from 'sonner';
import {
  isDuplicateBook,
  normalizeBookDetails,
  normalizeIsbn,
  triggerHaptics,
} from '../../lib/utils';
import {Badge} from '../../components/ui/badge';
import {Button} from '../../components/ui/button';
import {Input} from '../../components/ui/input';
import {
  DataTable,
  type DataTableColumn,
  DataTableCheckboxHeader,
  DataTableCheckboxCell,
  BookTitleCell,
  BookAuthorCell,
} from '../../components/ui/data-table';

interface ScanIsbnTabProps {
  addBooks: (books: BookDetails[]) => Promise<BookDetails[] | void | undefined>;
  isAddingAll: boolean;
  existingBooks?: BookDetails[];
  allowDuplicates?: boolean;
  mode?: 'library' | 'reading';
  destination?: 'shelf' | 'staging';
}

interface ScannedBookEntry {
  scanKey: string;
  scannedIsbn: string;
  book: BookDetails;
  isDuplicate: boolean;
}

function buildCanonicalScanKey(book: BookDetails, scannedIsbn: string): string {
  const canonicalIsbn = normalizeIsbn(book.isbn || scannedIsbn);
  if (canonicalIsbn) {
    return canonicalIsbn;
  }
  return `${book.title.trim().toLowerCase()}::${(book.author || '').trim().toLowerCase()}`;
}

export function ScanIsbnTab({
  addBooks,
  isAddingAll,
  existingBooks = [],
  allowDuplicates = false,
  mode = 'library',
  destination = 'shelf',
}: ScanIsbnTabProps) {
  const [processingIsbns, setProcessingIsbns] = useState<Set<string>>(
    new Set(),
  );
  const [manualIsbnInput, setManualIsbnInput] = useState('');
  const processingRefs = useRef<Set<string>>(new Set());
  const scannedKeysRef = useRef<Set<string>>(new Set());

  const [scannedEntries, setScannedEntries] = useState<ScannedBookEntry[]>([]);
  const [selectedScanned, setSelectedScanned] = useState<Set<string>>(
    new Set(),
  );

  const handleScanIsbn = async (rawIsbn: string) => {
    const cleanInputIsbn = normalizeIsbn(rawIsbn);
    if (!cleanInputIsbn) {
      return;
    }
    if (
      processingRefs.current.has(cleanInputIsbn) ||
      scannedKeysRef.current.has(cleanInputIsbn)
    ) {
      return;
    }

    processingRefs.current.add(cleanInputIsbn);
    setProcessingIsbns(prev => new Set(prev).add(cleanInputIsbn));

    try {
      const searchRes = await trpcVanilla.catalog.search.query({
        isbn: cleanInputIsbn,
        priority: 'INTERACTIVE',
      });
      const book = searchRes?.books?.[0];

      if (book && book.title) {
        const scanKey = buildCanonicalScanKey(book, cleanInputIsbn);
        if (scannedKeysRef.current.has(scanKey)) {
          return;
        }

        const isDup = isDuplicateBook(book, existingBooks);
        if (!allowDuplicates && destination !== 'staging' && isDup) {
          triggerHaptics([50, 100, 50]);
          toast.warning(
            `"${book.title}" is already ${mode === 'reading' ? 'on your reading list' : 'in this library'} (enable "Allow duplicate copies" to add again).`,
          );
          return;
        }

        triggerHaptics(50);
        scannedKeysRef.current.add(cleanInputIsbn);
        scannedKeysRef.current.add(scanKey);

        const nextEntry: ScannedBookEntry = {
          scanKey,
          scannedIsbn: cleanInputIsbn,
          book: {
            ...book,
            isbn: book.isbn || cleanInputIsbn,
          },
          isDuplicate: isDup,
        };

        setScannedEntries(prev => {
          if (prev.some(item => item.scanKey === scanKey)) {
            return prev;
          }
          return [nextEntry, ...prev];
        });
        setSelectedScanned(prev => new Set(prev).add(scanKey));
      } else {
        triggerHaptics([50, 100, 50]);
        toast.error(`Could not find a book matching ISBN ${cleanInputIsbn}.`);
      }
    } catch {
      triggerHaptics([50, 100, 50]);
      toast.error(`Failed to look up ISBN ${cleanInputIsbn}.`);
    } finally {
      processingRefs.current.delete(cleanInputIsbn);
      setProcessingIsbns(prev => {
        const next = new Set(prev);
        next.delete(cleanInputIsbn);
        return next;
      });
    }
  };

  const handleManualIsbnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeIsbn(manualIsbnInput);
    if (cleaned.length !== 10 && cleaned.length !== 13) {
      toast.error('Enter a valid 10- or 13-digit ISBN.');
      return;
    }
    setManualIsbnInput('');
    await handleScanIsbn(cleaned);
  };

  const toggleSelectScanned = (entry: ScannedBookEntry) => {
    setSelectedScanned(prev => {
      const next = new Set(prev);
      if (next.has(entry.scanKey)) {
        next.delete(entry.scanKey);
      } else {
        next.add(entry.scanKey);
      }
      return next;
    });
  };

  const allScannedSelected =
    scannedEntries.length > 0 &&
    scannedEntries.every(item => selectedScanned.has(item.scanKey));
  const someScannedSelected =
    scannedEntries.length > 0 &&
    scannedEntries.some(item => selectedScanned.has(item.scanKey)) &&
    !allScannedSelected;
  const scannedSelectAllState = allScannedSelected
    ? true
    : someScannedSelected
      ? 'indeterminate'
      : false;

  const toggleSelectAllScanned = () => {
    if (allScannedSelected) {
      setSelectedScanned(new Set());
    } else {
      setSelectedScanned(new Set(scannedEntries.map(item => item.scanKey)));
    }
  };

  const columns: Array<DataTableColumn<ScannedBookEntry>> = useMemo(
    () => [
      {
        id: 'select',
        width: 48,
        headerClassName: 'px-4 py-3 w-12 text-center',
        cellClassName: 'px-4 py-3 text-center',
        align: 'center',
        header: () => (
          <DataTableCheckboxHeader
            checked={scannedSelectAllState}
            onCheckedChange={toggleSelectAllScanned}
            ariaLabel="Select all scanned books"
          />
        ),
        cell: entry => (
          <DataTableCheckboxCell
            checked={selectedScanned.has(entry.scanKey)}
            onCheckedChange={() => toggleSelectScanned(entry)}
            ariaLabel={`Select ${entry.book.title}`}
          />
        ),
      },
      {
        id: 'title',
        header: 'Title',
        headerClassName:
          'px-4 py-3 font-semibold text-xs uppercase text-on-surface-variant w-[240px] sm:w-[280px]',
        cellClassName: 'px-4 py-3 font-medium text-on-surface',
        wrap: true,
        maxWidth: 320,
        cell: entry => (
          <div className="flex flex-wrap items-center gap-2">
            <BookTitleCell
              title={entry.book.title}
              coverUrl={entry.book.coverUrl}
              size="sm"
              maxWidth={250}
            />
            {entry.isDuplicate && (
              <Badge variant="outline" size="sm" className="text-[11px]">
                In Library
              </Badge>
            )}
          </div>
        ),
      },
      {
        id: 'author',
        header: 'Author',
        headerClassName:
          'px-4 py-3 font-semibold text-xs uppercase text-on-surface-variant',
        cellClassName: 'px-4 py-3 text-on-surface-variant',
        truncate: true,
        maxWidth: 180,
        cell: entry => <BookAuthorCell author={entry.book.author} />,
      },
      {
        id: 'isbn',
        header: 'ISBN',
        headerClassName:
          'px-4 py-3 font-semibold text-xs uppercase text-on-surface-variant',
        cellClassName: 'px-4 py-3 font-mono tabular-nums text-xs text-outline',
        cell: entry => entry.book.isbn || entry.scannedIsbn || '—',
      },
    ],
    [scannedSelectAllState, selectedScanned, scannedEntries],
  );

  const handleAddSelectedScanned = async () => {
    const entriesToAdd = scannedEntries.filter(item =>
      selectedScanned.has(item.scanKey),
    );

    if (entriesToAdd.length === 0) {
      return;
    }

    const originalEntries = [...scannedEntries];
    const originalSelected = new Set(selectedScanned);

    const committedKeys = new Set(entriesToAdd.map(item => item.scanKey));
    entriesToAdd.forEach(item => {
      scannedKeysRef.current.delete(item.scanKey);
      scannedKeysRef.current.delete(item.scannedIsbn);
    });
    setScannedEntries(prev =>
      prev.filter(item => !committedKeys.has(item.scanKey)),
    );
    setSelectedScanned(prev => {
      const next = new Set(prev);
      committedKeys.forEach(k => next.delete(k));
      return next;
    });

    try {
      const formattedBooks = entriesToAdd.map(item =>
        normalizeBookDetails({...item.book, format: 'physical'}),
      );
      await addBooks(formattedBooks);
      triggerHaptics([30, 50, 30]);
    } catch {
      entriesToAdd.forEach(item => {
        scannedKeysRef.current.add(item.scanKey);
        scannedKeysRef.current.add(item.scannedIsbn);
      });
      setScannedEntries(originalEntries);
      setSelectedScanned(originalSelected);
      triggerHaptics([50, 100, 50]);
    }
  };

  const selectedCount = scannedEntries.reduce(
    (acc, item) => acc + (selectedScanned.has(item.scanKey) ? 1 : 0),
    0,
  );

  return (
    <div className="space-y-5 flex flex-col items-center">
      <div className="w-full max-w-md space-y-3">
        <BarcodeScanner onScan={handleScanIsbn} paused={isAddingAll} />

        <form
          onSubmit={e => void handleManualIsbnSubmit(e)}
          className="flex items-center gap-2"
        >
          <Input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            value={manualIsbnInput}
            onChange={e => setManualIsbnInput(e.target.value)}
            placeholder="Or enter ISBN manually (e.g., 9780140449136)…"
            aria-label="Enter ISBN manually"
            data-testid="scan-manual-isbn-input"
            className="flex-1 h-10 rounded-lg bg-surface-container-low border-outline-variant/70 font-mono text-xs sm:text-sm"
          />
          <Button
            type="submit"
            variant="outline"
            disabled={!manualIsbnInput.trim() || isAddingAll}
            data-testid="scan-manual-isbn-submit"
            className="rounded-lg h-10 px-3.5 font-sans font-semibold text-xs sm:text-sm shrink-0 gap-1.5"
          >
            <Search className="w-3.5 h-3.5" />
            <span>Look Up</span>
          </Button>
        </form>
      </div>

      {processingIsbns.size > 0 && (
        <div
          role="status"
          className="flex items-center gap-2 text-primary bg-primary/10 border border-primary/25 px-3.5 py-2 rounded-lg"
        >
          <Loader2 className="animate-spin" size={15} />
          <span className="font-sans font-medium text-xs sm:text-sm">
            Looking up {processingIsbns.size} ISBN
            {processingIsbns.size > 1 ? 's' : ''}…
          </span>
        </div>
      )}

      {scannedEntries.length > 0 && (
        <div className="w-full space-y-3">
          <div className="flex items-center justify-between gap-2 sticky top-[52px] sm:top-16 bg-surface/95 backdrop-blur-md py-2.5 px-3.5 z-10 border border-outline-variant/50 rounded-xl shadow-2xs">
            <h3 className="font-display text-base sm:text-xl font-semibold text-on-surface tracking-tight">
              Scanned {scannedEntries.length}{' '}
              {scannedEntries.length === 1 ? 'Book' : 'Books'}
            </h3>
            <div className="flex gap-2 items-center">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  scannedKeysRef.current.clear();
                  setScannedEntries([]);
                  setSelectedScanned(new Set());
                }}
                className="rounded-lg text-on-surface-variant h-8 px-2.5"
                title="Clear scanned list"
              >
                <X className="w-4 h-4 sm:mr-1" />
                <span className="hidden sm:inline">Clear</span>
              </Button>
              <Button
                type="button"
                onClick={() => void handleAddSelectedScanned()}
                disabled={isAddingAll || selectedCount === 0}
                className="rounded-lg font-sans font-semibold gap-1.5 h-9 px-3.5"
              >
                {isAddingAll ? (
                  <Loader2 className="animate-spin" size={15} />
                ) : (
                  <BookPlus size={15} strokeWidth={2.25} />
                )}
                <span>
                  {destination === 'staging'
                    ? 'Stage Selected'
                    : 'Add Selected'}{' '}
                  <span className="font-mono tabular-nums">
                    ({selectedCount})
                  </span>
                </span>
              </Button>
            </div>
          </div>

          <div className="w-full rounded-xl border border-outline-variant/50 bg-surface shadow-2xs overflow-hidden">
            <DataTable<ScannedBookEntry>
              data={scannedEntries}
              columns={columns}
              keyExtractor={entry => entry.scanKey}
              onRowClick={entry => toggleSelectScanned(entry)}
              rowClassName={entry =>
                `hover:bg-primary/5 transition-colors cursor-pointer ${
                  selectedScanned.has(entry.scanKey) ? 'bg-primary/5' : ''
                }`
              }
              emptyPlaceholder="No scanned books in queue."
            />
          </div>
        </div>
      )}
    </div>
  );
}
