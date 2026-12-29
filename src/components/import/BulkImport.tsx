import type React from 'react';
import {useMemo, useRef, useState} from 'react';
import {FileText, ListPlus, Loader2, UploadCloud, WifiOff} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from '../ui/button';
import {Input} from '../ui/input';
import {Textarea} from '../ui/textarea';
import {SegmentedControl} from '../ui/segmented-control';
import {ArchivalLedgerImportIllustration} from '../ui/empty-state-illustrations';
import {trpc, trpcVanilla} from '../../lib/trpc';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {parseBookLines} from '../../lib/parseBookLines';
import {getTabPanelAriaProps} from '../../lib/tablistA11y';
import {cn} from '../../lib/utils';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';

export interface BulkExtractedItem {
  title: string;
  author: string;
  isbn?: string;
  primaryGenre?: string;
  subgenres?: string[];
  genres?: string[];
  format?: 'physical' | 'digital';
  coverUrl?: string;
  publishedDate?: string;
}

interface BulkImportProps {
  onBooksExtracted: (books: BulkExtractedItem[]) => void;
  isExtracting: boolean;
  setIsExtracting: (extracting: boolean) => void;
  csvFormat: 'physical' | 'digital';
  setCsvFormat: (format: 'physical' | 'digital') => void;
  mode?: 'library' | 'reading';
}

type BulkSourceTab = 'csv' | 'paste';

export function BulkImport({
  onBooksExtracted,
  isExtracting,
  setIsExtracting,
  csvFormat,
  setCsvFormat,
  mode = 'library',
}: BulkImportProps) {
  const isOnline = useOnlineStatus();
  const [sourceTab, setSourceTab] = useState<BulkSourceTab>('csv');
  const [extractionStatus, setExtractionStatus] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const parseCsvMutation = trpc.catalog.parseCsv.useMutation();

  const parsedLines = useMemo(() => parseBookLines(pasteText), [pasteText]);

  const processCsvFile = async (file: File) => {
    if (!isOnline) {
      toast.error(
        "You're offline. Reconnect to the internet to analyze and import CSV files.",
      );
      return;
    }

    if (file.type !== 'text/csv' && !file.name.toLowerCase().endsWith('.csv')) {
      toast.error('Please upload a valid .csv file.');
      return;
    }

    setIsExtracting(true);
    setExtractionStatus('Reading CSV file…');
    try {
      const text = await file.text();
      setExtractionStatus('Extracting books from CSV…');

      const rawResult = await parseCsvMutation.mutateAsync({
        csvText: text,
      });
      const books = Array.isArray(rawResult)
        ? rawResult
        : Array.isArray(rawResult?.books)
          ? rawResult.books
          : [];
      onBooksExtracted(books);

      if (books.length === 0) {
        toast.error('No books could be extracted from this file.');
      } else {
        toast.success(
          `Found ${books.length} ${books.length === 1 ? 'book' : 'books'} in CSV.`,
        );
      }
    } catch (error) {
      if (error instanceof Error) {
        toast.error(error.message);
      } else {
        toast.error('Failed to process CSV file.');
      }
    } finally {
      setIsExtracting(false);
      setExtractionStatus(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      return;
    }
    await processCsvFile(file);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) {
      return;
    }
    await processCsvFile(file);
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedLines.length === 0) {
      toast.error('Paste at least one ISBN or book title.');
      return;
    }
    if (!isOnline) {
      toast.error(
        "You're offline. Reconnect to the internet to look up and import books.",
      );
      return;
    }

    setIsExtracting(true);
    setExtractionStatus('Preparing book list…');
    try {
      const resolved: BulkExtractedItem[] = [];
      for (const item of parsedLines) {
        if (!item.title && item.isbn) {
          let catalogHit: {
            title?: string;
            author?: string;
            isbn?: string;
            coverUrl?: string;
            publishedDate?: string;
            primaryGenre?: string;
            subgenres?: string[];
          } | null = null;
          try {
            const searchRes = await trpcVanilla.catalog?.search?.query?.({
              isbn: item.isbn,
              priority: 'INTERACTIVE',
            });
            catalogHit = searchRes?.books?.[0] ?? null;
          } catch {
            catalogHit = null;
          }
          if (catalogHit && catalogHit.title) {
            resolved.push({
              title: catalogHit.title,
              author: catalogHit.author || 'Unknown Author',
              isbn: catalogHit.isbn || item.isbn,
              coverUrl: catalogHit.coverUrl,
              publishedDate: catalogHit.publishedDate,
              primaryGenre: catalogHit.primaryGenre,
              subgenres: catalogHit.subgenres,
              format: csvFormat,
            });
          } else {
            resolved.push({
              title: `ISBN ${item.isbn}`,
              author: 'Unknown Author',
              isbn: item.isbn,
              format: csvFormat,
            });
          }
        } else if (item.title) {
          resolved.push({
            title: item.title,
            author: item.author || 'Unknown Author',
            ...(item.isbn ? {isbn: item.isbn} : {}),
            format: csvFormat,
          });
        }
      }

      onBooksExtracted(resolved);
      if (resolved.length > 0) {
        setPasteText('');
        toast.success(
          `Prepared ${resolved.length} ${resolved.length === 1 ? 'book' : 'books'} for review.`,
        );
      }
    } finally {
      setIsExtracting(false);
      setExtractionStatus(null);
    }
  };

  return (
    <div className="w-full max-w-2xl mx-auto space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SegmentedControl<BulkSourceTab>
          ariaLabel="Bulk import input method"
          tabPrefix="bulk-import-source"
          layoutId="bulk-import-source-pill"
          size="sm"
          value={sourceTab}
          onChange={setSourceTab}
          options={[
            {
              value: 'csv',
              label: 'Upload CSV File',
              icon: <FileText className="w-3.5 h-3.5" />,
              testId: 'bulk-import-tab-csv',
            },
            {
              value: 'paste',
              label: 'Paste Book List',
              icon: <ListPlus className="w-3.5 h-3.5" />,
              testId: 'bulk-import-tab-paste',
            },
          ]}
        />

        <div className="flex items-center gap-2">
          <label
            htmlFor="bulk-import-format"
            className="font-sans text-xs font-medium text-on-surface-variant whitespace-nowrap"
          >
            Default Format
          </label>
          <Select
            value={csvFormat}
            onValueChange={(val: 'physical' | 'digital') => setCsvFormat(val)}
          >
            <SelectTrigger
              id="bulk-import-format"
              className="w-40 h-9 bg-surface-container-low border border-outline-variant/70 rounded-lg px-3 text-xs sm:text-sm text-on-surface font-medium"
            >
              <SelectValue placeholder="Select format" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="physical">Physical Books</SelectItem>
              <SelectItem value="digital">Digital / E-Books</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div {...getTabPanelAriaProps('bulk-import-source', sourceTab)}>
        {sourceTab === 'csv' ? (
          <div
            data-testid="bulk-import-dropzone"
            onDragOver={e => {
              e.preventDefault();
              if (!isDraggingOver) {
                setIsDraggingOver(true);
              }
            }}
            onDragLeave={() => setIsDraggingOver(false)}
            onDrop={e => void handleDrop(e)}
            className={cn(
              'rounded-xl p-6 sm:p-10 border-2 border-dashed flex flex-col items-center justify-center text-center transition-colors bg-surface-container-low/40',
              isDraggingOver
                ? 'border-primary bg-primary/5'
                : 'border-outline-variant/70',
            )}
          >
            <ArchivalLedgerImportIllustration className="w-24 h-20 mb-3" />
            <span className="metadata-eyebrow mb-1">Spreadsheet Import</span>
            <h3 className="font-display text-xl sm:text-2xl font-semibold text-on-surface mb-2 tracking-tight [text-wrap:balance]">
              {mode === 'reading'
                ? 'Upload Reading List CSV'
                : 'Upload Library CSV'}
            </h3>
            <p className="text-on-surface-variant font-sans text-xs sm:text-sm mb-6 max-w-md leading-relaxed">
              Drag and drop or select a CSV export from Goodreads, StoryGraph,
              Calibre, Amazon, or your own spreadsheet. Standard columns map
              automatically, with AI mapping for custom layouts.
            </p>

            <Input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              ref={fileInputRef}
              data-testid="bulk-import-file-input"
              onChange={e => void handleFileUpload(e)}
            />

            <Button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isExtracting || !isOnline}
              title={!isOnline ? 'Cannot import CSV while offline' : undefined}
              className="rounded-lg h-11 px-6 shadow-elevation-1 font-sans font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isExtracting ? (
                <>
                  <Loader2
                    className="animate-spin w-4 h-4 shrink-0"
                    strokeWidth={1.75}
                  />
                  <span>{extractionStatus || 'Processing CSV...'}</span>
                </>
              ) : !isOnline ? (
                <>
                  <WifiOff className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                  <span>Offline (Reconnect to Import)</span>
                </>
              ) : isDraggingOver ? (
                <>
                  <UploadCloud
                    className="w-4 h-4 shrink-0"
                    strokeWidth={1.75}
                  />
                  <span>Drop CSV File Here</span>
                </>
              ) : (
                <>
                  <FileText className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                  <span>Select CSV File</span>
                </>
              )}
            </Button>
          </div>
        ) : (
          <form
            onSubmit={e => void handlePasteSubmit(e)}
            className="rounded-xl p-5 sm:p-6 border border-outline-variant/60 bg-surface-container-low/40 space-y-3.5"
          >
            <div className="space-y-1">
              <label
                htmlFor="bulk-import-paste-textarea"
                className="block font-display text-base font-semibold text-on-surface"
              >
                Paste ISBNs or Titles
              </label>
              <p className="font-sans text-xs text-on-surface-variant">
                Enter one book per line: ISBN-10/13,{' '}
                <span className="font-mono">Title — Author</span>,{' '}
                <span className="font-mono">Title by Author</span>, or
                tab-separated spreadsheet rows.
              </p>
            </div>

            <Textarea
              id="bulk-import-paste-textarea"
              rows={7}
              value={pasteText}
              onChange={e => setPasteText(e.target.value)}
              disabled={isExtracting}
              data-testid="bulk-import-paste-textarea"
              placeholder={
                '9780140449136\nThe Rings of Saturn — W.G. Sebald\nInvisible Cities by Italo Calvino'
              }
              className="rounded-lg border-outline-variant/60 bg-surface px-3.5 py-2.5 text-sm font-sans resize-y"
            />

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-xs font-mono tabular-nums text-on-surface-variant">
                {parsedLines.length}{' '}
                {parsedLines.length === 1 ? 'book' : 'books'} detected
              </span>
              <Button
                type="submit"
                disabled={isExtracting || !isOnline || parsedLines.length === 0}
                data-testid="bulk-import-paste-submit"
                className="rounded-lg h-10 px-4 font-sans font-semibold flex items-center gap-2"
              >
                {isExtracting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{extractionStatus || 'Preparing…'}</span>
                  </>
                ) : (
                  <>
                    <ListPlus className="w-4 h-4" />
                    <span>Review Books</span>
                  </>
                )}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
