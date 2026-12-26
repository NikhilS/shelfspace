import React, {useRef, useState} from 'react';
import {Loader2, FileText, WifiOff} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {ArchivalLedgerImportIllustration} from '@/components/ui/empty-state-illustrations';
import {trpc} from '../../lib/trpc';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';

interface BulkImportProps {
  onBooksExtracted: (
    books: Array<{
      title: string;
      author: string;
      isbn?: string;
      primaryGenre?: string;
      subgenres?: string[];
      genres?: string[];
      format?: 'physical' | 'digital';
    }>,
  ) => void;
  isExtracting: boolean;
  setIsExtracting: (extracting: boolean) => void;
  csvFormat: 'physical' | 'digital';
  setCsvFormat: (format: 'physical' | 'digital') => void;
  mode?: 'library' | 'reading';
}

export function BulkImport({
  onBooksExtracted,
  isExtracting,
  setIsExtracting,
  csvFormat,
  setCsvFormat,
  mode = 'library',
}: BulkImportProps) {
  const isOnline = useOnlineStatus();
  const [extractionStatus, setExtractionStatus] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const extractBooksFromCsvMutation =
    trpc.gemini.extractBooksFromCsv.useMutation();

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      return;
    }

    if (!isOnline) {
      toast.error(
        'Network required: Connect to the internet to analyze and import CSV files.',
      );
      return;
    }

    if (file.type !== 'text/csv' && !file.name.endsWith('.csv')) {
      toast.error('Please upload a valid CSV file.');
      return;
    }
    setIsExtracting(true);
    setExtractionStatus('Reading CSV file...');
    try {
      const text = await file.text();
      setExtractionStatus('Analyzing and extracting books from CSV...');

      const books = await extractBooksFromCsvMutation.mutateAsync({
        csvText: text,
      });
      onBooksExtracted(books);

      if (books.length === 0) {
        toast.error('No books could be extracted from this file.');
      } else {
        toast.success(`Found ${books.length} books in CSV.`);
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

  return (
    <div className="bento-card rounded-2xl p-6 sm:p-10 border-dashed border-outline-variant/75 flex flex-col items-center justify-center text-center">
      <ArchivalLedgerImportIllustration className="w-24 h-20 mb-4" />
      <span className="metadata-eyebrow mb-1.5">Spreadsheet Import</span>
      <h3 className="font-serif text-xl sm:text-2xl font-semibold text-on-surface mb-2 tracking-tight [text-wrap:balance]">
        {mode === 'reading' ? 'Upload Reading List CSV' : 'Upload Library CSV'}
      </h3>
      <p className="text-on-surface-variant font-sans text-xs sm:text-sm mb-6 max-w-md leading-relaxed">
        Upload a CSV export from Goodreads, StoryGraph, Calibre, Amazon, or your
        own spreadsheet. Standard exports are mapped automatically, with AI
        column mapping available for custom layouts.
      </p>

      <div className="mb-6 w-full max-w-xs text-left space-y-1.5">
        <label
          htmlFor="bulk-import-format"
          className="block font-sans text-xs font-medium text-on-surface-variant text-center"
        >
          Default Format
        </label>
        <Select
          value={csvFormat}
          onValueChange={(val: 'physical' | 'digital') => setCsvFormat(val)}
        >
          <SelectTrigger
            id="bulk-import-format"
            className="w-full h-10 bg-surface-container-low border border-outline-variant/70 rounded-lg px-3.5 focus:outline-none focus:ring-2 focus:ring-primary/25 focus:border-primary/60 transition-colors text-sm text-on-surface font-medium"
          >
            <SelectValue placeholder="Select format" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="physical">Physical Books</SelectItem>
            <SelectItem value="digital">Digital / E-Books</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Input
        type="file"
        accept=".csv"
        className="hidden"
        ref={fileInputRef}
        onChange={handleFileUpload}
      />

      <Button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        disabled={isExtracting || !isOnline}
        title={!isOnline ? 'Cannot import CSV while offline' : undefined}
        className="rounded-lg h-11 px-6 shadow-elevation-1 font-sans font-semibold flex items-center justify-center gap-2.5 disabled:opacity-50"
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
            <span>Offline (Import Disabled)</span>
          </>
        ) : (
          <>
            <FileText className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            <span>Select CSV File</span>
          </>
        )}
      </Button>
    </div>
  );
}
