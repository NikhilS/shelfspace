import React, {useEffect, useState} from 'react';
import {Check, Loader2} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type {
  ReadingStatusValue,
  StagedBookEditableFields,
  StoredStagedBookDoc,
} from '../../types';

export interface EditStagedBookDialogProps {
  item: StoredStagedBookDoc | null;
  isOpen: boolean;
  isSaving: boolean;
  onClose: () => void;
  onSaveDraft: (
    stagedBookId: string,
    updates: StagedBookEditableFields,
  ) => Promise<void>;
  onSaveAndApprove: (
    stagedBookId: string,
    updates: StagedBookEditableFields,
  ) => Promise<void>;
}

export function EditStagedBookDialog({
  item,
  isOpen,
  isSaving,
  onClose,
  onSaveDraft,
  onSaveAndApprove,
}: EditStagedBookDialogProps) {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [isbn, setIsbn] = useState('');
  const [publishedDate, setPublishedDate] = useState('');
  const [pageCount, setPageCount] = useState('');
  const [primaryGenre, setPrimaryGenre] = useState('');
  const [series, setSeries] = useState('');
  const [format, setFormat] = useState<'physical' | 'digital'>('physical');
  const [targetReadingStatus, setTargetReadingStatus] =
    useState<ReadingStatusValue>('unset');
  const [coverUrl, setCoverUrl] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [synopsis, setSynopsis] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (item && isOpen) {
      setTitle(item.title || '');
      setAuthor(item.author || '');
      setIsbn(item.isbn || '');
      setPublishedDate(item.publishedDate || '');
      setPageCount(
        typeof item.pageCount === 'number' ? String(item.pageCount) : '',
      );
      setPrimaryGenre(item.primaryGenre || '');
      setSeries(item.series || '');
      setFormat(item.format === 'digital' ? 'digital' : 'physical');
      setTargetReadingStatus(item.targetReadingStatus || 'unset');
      setCoverUrl(item.coverUrl || '');
      setSourceLabel(item.sourceLabel || '');
      setSynopsis(item.synopsis || '');
      setValidationError(null);
    }
  }, [item, isOpen]);

  const buildUpdates = (): StagedBookEditableFields | null => {
    const cleanTitle = title.trim();
    const cleanAuthor = author.trim();
    if (!cleanTitle) {
      setValidationError('Please enter a book title.');
      return null;
    }
    if (!cleanAuthor) {
      setValidationError('Please enter an author name.');
      return null;
    }

    let parsedPages: number | null = null;
    if (pageCount.trim()) {
      const numeric = Number(pageCount.trim());
      if (!Number.isInteger(numeric) || numeric < 1 || numeric > 50000) {
        setValidationError(
          'Page count must be a whole number between 1 and 50,000.',
        );
        return null;
      }
      parsedPages = numeric;
    }

    const trimmedCover = coverUrl.trim();
    if (
      trimmedCover &&
      !trimmedCover.startsWith('https://') &&
      !trimmedCover.startsWith('http://')
    ) {
      setValidationError('Cover URL must start with https:// or http://.');
      return null;
    }

    setValidationError(null);
    return {
      title: cleanTitle,
      author: cleanAuthor,
      isbn: isbn.trim(),
      publishedDate: publishedDate.trim(),
      pageCount: parsedPages,
      primaryGenre: primaryGenre.trim() || null,
      series: series.trim() || null,
      format,
      targetReadingStatus,
      coverUrl: trimmedCover,
      sourceLabel: sourceLabel.trim() || null,
      synopsis: synopsis.trim() || null,
    };
  };

  const handleSaveOnly = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item) {
      return;
    }
    const updates = buildUpdates();
    if (!updates) {
      return;
    }
    await onSaveDraft(item.id, updates);
  };

  const handleSaveApprove = async () => {
    if (!item) {
      return;
    }
    const updates = buildUpdates();
    if (!updates) {
      return;
    }
    await onSaveAndApprove(item.id, updates);
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={open => {
        if (!open && !isSaving) {
          onClose();
        }
      }}
    >
      <DialogContent
        className="sm:max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
        data-testid="edit-staged-book-dialog"
      >
        <DialogHeader className="pb-2 border-b border-outline-variant/40">
          <DialogTitle className="font-serif text-xl text-on-surface">
            Edit Staged Draft
          </DialogTitle>
          <DialogDescription className="font-sans text-xs sm:text-sm text-on-surface-variant">
            Refine edition details before placing this book onto your live
            library shelf.
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={e => void handleSaveOnly(e)}
          className="flex-1 overflow-y-auto pr-1 py-2 space-y-4 custom-scrollbar"
        >
          {validationError && (
            <div
              role="alert"
              className="rounded-lg border border-error/30 bg-error/10 px-3.5 py-2 text-xs font-sans font-medium text-error"
            >
              {validationError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="staged-edit-title"
                className="block text-xs font-sans font-semibold text-on-surface"
              >
                Title
              </label>
              <Input
                id="staged-edit-title"
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder="Book title"
                disabled={isSaving}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="staged-edit-author"
                className="block text-xs font-sans font-semibold text-on-surface"
              >
                Author
              </label>
              <Input
                id="staged-edit-author"
                value={author}
                onChange={e => setAuthor(e.target.value)}
                placeholder="Author name"
                disabled={isSaving}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="staged-edit-isbn"
                className="block text-xs font-sans font-semibold text-on-surface"
              >
                ISBN
              </label>
              <Input
                id="staged-edit-isbn"
                value={isbn}
                onChange={e => setIsbn(e.target.value)}
                placeholder="978..."
                className="font-mono tabular-nums"
                disabled={isSaving}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="staged-edit-published"
                className="block text-xs font-sans font-semibold text-on-surface"
              >
                Published
              </label>
              <Input
                id="staged-edit-published"
                value={publishedDate}
                onChange={e => setPublishedDate(e.target.value)}
                placeholder="2024"
                className="font-mono tabular-nums"
                disabled={isSaving}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="staged-edit-pages"
                className="block text-xs font-sans font-semibold text-on-surface"
              >
                Pages
              </label>
              <Input
                id="staged-edit-pages"
                type="number"
                min={1}
                max={50000}
                value={pageCount}
                onChange={e => setPageCount(e.target.value)}
                placeholder="320"
                className="font-mono tabular-nums"
                disabled={isSaving}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="staged-edit-genre"
                className="block text-xs font-sans font-semibold text-on-surface"
              >
                Primary Genre
              </label>
              <Input
                id="staged-edit-genre"
                value={primaryGenre}
                onChange={e => setPrimaryGenre(e.target.value)}
                placeholder="Literary Fiction, History..."
                disabled={isSaving}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="staged-edit-series"
                className="block text-xs font-sans font-semibold text-on-surface"
              >
                Series
              </label>
              <Input
                id="staged-edit-series"
                value={series}
                onChange={e => setSeries(e.target.value)}
                placeholder="Optional series name"
                disabled={isSaving}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label className="block text-xs font-sans font-semibold text-on-surface">
                Edition Format
              </label>
              <Select
                value={format}
                onValueChange={(val: 'physical' | 'digital') => setFormat(val)}
                disabled={isSaving}
              >
                <SelectTrigger className="w-full bg-surface border-outline-variant/50">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="physical">Physical Edition</SelectItem>
                  <SelectItem value="digital">Digital Edition</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-sans font-semibold text-on-surface">
                Initial Reading Status
              </label>
              <Select
                value={targetReadingStatus}
                onValueChange={(val: ReadingStatusValue) =>
                  setTargetReadingStatus(val)
                }
                disabled={isSaving}
              >
                <SelectTrigger className="w-full bg-surface border-outline-variant/50">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unset">Shelf Only</SelectItem>
                  <SelectItem value="want_to_read">Want to Read</SelectItem>
                  <SelectItem value="reading">Currently Reading</SelectItem>
                  <SelectItem value="finished">Read</SelectItem>
                  <SelectItem value="abandoned">Abandoned</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="staged-edit-cover"
                className="block text-xs font-sans font-semibold text-on-surface"
              >
                Cover Image URL
              </label>
              <Input
                id="staged-edit-cover"
                value={coverUrl}
                onChange={e => setCoverUrl(e.target.value)}
                placeholder="https://..."
                disabled={isSaving}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="staged-edit-note"
                className="block text-xs font-sans font-semibold text-on-surface"
              >
                Staging Note
              </label>
              <Input
                id="staged-edit-note"
                value={sourceLabel}
                onChange={e => setSourceLabel(e.target.value)}
                placeholder="e.g., Bookshop order, Gift idea"
                disabled={isSaving}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="staged-edit-synopsis"
              className="block text-xs font-sans font-semibold text-on-surface"
            >
              Synopsis
            </label>
            <textarea
              id="staged-edit-synopsis"
              rows={3}
              value={synopsis}
              onChange={e => setSynopsis(e.target.value)}
              placeholder="Optional book description..."
              disabled={isSaving}
              className="w-full rounded-lg border border-outline-variant/50 bg-surface px-3 py-2 text-sm font-sans text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:ring-2 focus:ring-primary/30 resize-y"
            />
          </div>

          <DialogFooter className="pt-3 border-t border-outline-variant/40 flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={isSaving}
              className="rounded-lg text-xs font-sans font-semibold whitespace-nowrap shrink-0"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="outline"
              disabled={isSaving}
              data-testid="save-staged-draft-btn"
              className="rounded-lg text-xs font-sans font-semibold whitespace-nowrap shrink-0"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
              ) : null}
              <span>Save Draft</span>
            </Button>
            <Button
              type="button"
              variant="default"
              disabled={isSaving}
              onClick={() => void handleSaveApprove()}
              data-testid="save-and-approve-staged-btn"
              className="rounded-lg text-xs font-sans font-semibold whitespace-nowrap shrink-0"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5 mr-1.5" />
              )}
              <span>Save &amp; Approve</span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
