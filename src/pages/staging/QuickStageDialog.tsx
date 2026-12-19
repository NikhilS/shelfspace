import React, {useMemo, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {ArrowRight, Inbox, Loader2, ListPlus, Search} from 'lucide-react';
import {toast} from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {BookSearch} from '../../components/import/BookSearch';
import {normalizeBookDetails, toTitleCase} from '../../lib/utils';
import type {BookDetails, StageBookInputItem} from '../../types';

type QuickStageMode = 'search' | 'bulk';

const ISBN_LINE_REGEX = /^(?:isbn(?:-1[03])?:?\s*)?([0-9Xx -]{10,20})$/i;

export function parseQuickStageLines(rawText: string): StageBookInputItem[] {
  const lines = rawText
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
    .slice(0, 100);

  const parsed: StageBookInputItem[] = [];
  for (const line of lines) {
    const isbnMatch = line.match(ISBN_LINE_REGEX);
    if (isbnMatch) {
      const cleaned = isbnMatch[1].replace(/[^0-9Xx]/g, '').toUpperCase();
      if (cleaned.length === 10 || cleaned.length === 13) {
        parsed.push({isbn: cleaned});
        continue;
      }
    }

    // Check "Title — Author", "Title - Author", or "Title by Author"
    const dashParts = line.split(/\s+(?:—|–|-|\|)\s+/);
    if (dashParts.length >= 2 && dashParts[0].trim()) {
      parsed.push({
        title: dashParts[0].trim(),
        author: dashParts.slice(1).join(' - ').trim(),
      });
      continue;
    }

    const byMatch = line.match(/^(.+?)\s+by\s+(.+)$/i);
    if (byMatch && byMatch[1].trim() && byMatch[2].trim()) {
      parsed.push({
        title: byMatch[1].trim(),
        author: byMatch[2].trim(),
      });
      continue;
    }

    parsed.push({title: line});
  }

  return parsed;
}

export interface QuickStageDialogProps {
  isOpen: boolean;
  onClose: () => void;
  libraryId: string;
  libraryName?: string;
  existingBooks: BookDetails[];
  onStageCandidates: (
    candidates: StageBookInputItem[],
    sourceLabel?: string,
  ) => Promise<void>;
}

export function QuickStageDialog({
  isOpen,
  onClose,
  libraryId,
  libraryName,
  existingBooks,
  onStageCandidates,
}: QuickStageDialogProps) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<QuickStageMode>('search');
  const [sourceLabel, setSourceLabel] = useState('');
  const [bulkLines, setBulkLines] = useState('');
  const [isSubmittingBulk, setIsSubmittingBulk] = useState(false);

  const parsedBulkCandidates = useMemo(
    () => parseQuickStageLines(bulkLines),
    [bulkLines],
  );

  const handleStageFromSearch = async (book: BookDetails) => {
    const normalized = normalizeBookDetails(book);
    await onStageCandidates(
      [
        {
          title: normalized.title,
          author: normalized.author,
          isbn: normalized.isbn || undefined,
          coverUrl: normalized.coverUrl || undefined,
          publishedDate: normalized.publishedDate || undefined,
          pageCount: normalized.pageCount,
          primaryGenre: normalized.primaryGenre || null,
          subgenres: normalized.subgenres,
          series: normalized.series || null,
          synopsis: normalized.synopsis || null,
          authorBio: normalized.authorBio || null,
          format: normalized.format === 'digital' ? 'digital' : 'physical',
        },
      ],
      sourceLabel.trim() || undefined,
    );
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedBulkCandidates.length === 0) {
      toast.error('Enter at least one ISBN or book title.');
      return;
    }
    setIsSubmittingBulk(true);
    try {
      await onStageCandidates(
        parsedBulkCandidates,
        sourceLabel.trim() || undefined,
      );
      setBulkLines('');
      onClose();
    } finally {
      setIsSubmittingBulk(false);
    }
  };

  const handleOpenAdvancedTools = () => {
    onClose();
    const params = new URLSearchParams({destination: 'staging'});
    if (sourceLabel.trim()) {
      params.set('note', sourceLabel.trim());
    }
    void navigate(
      `/library/${encodeURIComponent(libraryId)}/add?${params.toString()}`,
    );
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={open => {
        if (!open && !isSubmittingBulk) {
          onClose();
        }
      }}
    >
      <DialogContent
        className="sm:max-w-2xl max-h-[88vh] flex flex-col overflow-hidden"
        data-testid="quick-stage-dialog"
      >
        <DialogHeader className="space-y-2 pb-3 border-b border-outline-variant/40">
          <div className="flex flex-wrap items-center gap-2.5 pr-8">
            <DialogTitle className="font-serif text-xl sm:text-2xl text-on-surface">
              {libraryName
                ? `Stage Books for ${toTitleCase(libraryName)}`
                : 'Stage Books for Review'}
            </DialogTitle>
          </div>
          <DialogDescription className="font-sans text-xs sm:text-sm text-on-surface-variant">
            Books added here enter your staging queue with automatic cover art,
            catalog details, and duplicate checks so you can review them before
            shelving.
          </DialogDescription>

          <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            {/* Segmented Mode Switcher */}
            <div className="flex items-center gap-1 p-1 bg-surface-container rounded-lg border border-outline-variant/50 self-start">
              <button
                type="button"
                onClick={() => setMode('search')}
                data-testid="quick-stage-mode-search"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-sans font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  mode === 'search'
                    ? 'bg-surface text-primary font-semibold shadow-2xs'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <Search className="w-3.5 h-3.5" />
                <span>Search Catalog</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('bulk')}
                data-testid="quick-stage-mode-bulk"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-sans font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  mode === 'bulk'
                    ? 'bg-surface text-primary font-semibold shadow-2xs'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <ListPlus className="w-3.5 h-3.5" />
                <span>Paste ISBNs or Titles</span>
              </button>
            </div>

            {/* Optional Staging Note */}
            <div className="flex-1 sm:max-w-[260px]">
              <Input
                value={sourceLabel}
                onChange={e => setSourceLabel(e.target.value)}
                placeholder="Optional note (e.g., Bookshop order)"
                aria-label="Staging note"
                data-testid="quick-stage-note-input"
                className="h-8 text-xs"
              />
            </div>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto pt-2 pr-1 custom-scrollbar min-h-[280px]">
          {isOpen && mode === 'search' && (
            <BookSearch
              key={`staging-search-${libraryId}`}
              existingBooks={existingBooks}
              allowDuplicates={true}
              onAdd={handleStageFromSearch}
              mode="library"
              onOpenAdvanced={handleOpenAdvancedTools}
              autoFocus
            />
          )}

          {isOpen && mode === 'bulk' && (
            <form
              onSubmit={e => void handleBulkSubmit(e)}
              className="space-y-3 py-1"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="quick-stage-bulk-textarea"
                  className="block text-xs font-sans font-semibold text-on-surface"
                >
                  One ISBN or Title — Author per line
                </label>
                <textarea
                  id="quick-stage-bulk-textarea"
                  rows={7}
                  value={bulkLines}
                  onChange={e => setBulkLines(e.target.value)}
                  disabled={isSubmittingBulk}
                  data-testid="quick-stage-bulk-textarea"
                  placeholder={
                    '9780140449136\nThe Rings of Saturn — W.G. Sebald\nInvisible Cities by Italo Calvino'
                  }
                  className="w-full rounded-lg border border-outline-variant/50 bg-surface px-3.5 py-2.5 text-sm font-sans text-on-surface placeholder:text-on-surface-variant/55 focus:outline-none focus:ring-2 focus:ring-primary/30 resize-y"
                />
                <p className="text-xs font-sans text-on-surface-variant">
                  We&apos;ll automatically look up cover art, publication
                  details, and check for duplicates on your shelf.
                </p>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs font-mono tabular-nums text-on-surface-variant">
                  {parsedBulkCandidates.length}{' '}
                  {parsedBulkCandidates.length === 1 ? 'book' : 'books'} ready
                  to stage
                </span>
                <Button
                  type="submit"
                  disabled={
                    isSubmittingBulk || parsedBulkCandidates.length === 0
                  }
                  data-testid="quick-stage-bulk-submit"
                  className="rounded-lg text-xs font-sans font-semibold whitespace-nowrap shrink-0"
                >
                  {isSubmittingBulk ? (
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                  ) : (
                    <Inbox className="w-3.5 h-3.5 mr-1.5" />
                  )}
                  <span>
                    Stage{' '}
                    {parsedBulkCandidates.length > 0
                      ? parsedBulkCandidates.length
                      : ''}{' '}
                    {parsedBulkCandidates.length === 1 ? 'Book' : 'Books'}
                  </span>
                </Button>
              </div>
            </form>
          )}
        </div>

        <div className="pt-3 border-t border-outline-variant/40 flex items-center justify-between gap-3 text-xs text-on-surface-variant font-sans">
          <span>
            Want to scan barcodes, capture a shelf photo, or upload a CSV into
            staging?
          </span>
          <button
            type="button"
            onClick={handleOpenAdvancedTools}
            data-testid="quick-stage-open-advanced"
            className="font-semibold text-primary hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Add &amp; Scan Tools</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
