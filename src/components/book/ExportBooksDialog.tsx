import {useEffect, useMemo, useState} from 'react';
import {
  AlertCircle,
  BookOpen,
  Download,
  FileJson,
  FileSpreadsheet,
  Library as LibraryIcon,
  Loader2,
} from 'lucide-react';
import {toast} from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import {Button} from '../ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {useLibraryData} from '../../hooks/useLibraryData';
import {useLibraries} from '../../pages/reading-room/useLibraries';
import {useReadingShelf} from '../../pages/reading-room/useReadingShelf';
import {useAuth} from '../../stores/authStore';
import {useAppStore} from '../../stores/appStore';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import {trpcVanilla} from '../../lib/trpc';
import {toTitleCase} from '../../lib/utils';
import {
  buildBooksCsv,
  buildBooksJson,
  buildExportFilename,
  countMatchedExportReviews,
  getCsvColumnHeaders,
  triggerSafeFileDownload,
  type ExportFormat,
  type ExportScope,
  type ReadingRoomExportSlice,
} from '../../lib/bookExport';
import type {Book, ExportReviewEntry, Library} from '../../types';

export interface ExportTargetOption {
  value: string;
  label: string;
  countLabel?: string;
  kind: 'reading_room' | 'library';
}

export interface ExportBooksDialogProps {
  isOpen: boolean;
  onClose: () => void;
  scope: ExportScope;
  books: Book[];
  filteredBooks?: Book[];
  libraryId?: string;
  libraryName?: string;
  isSyncingCatalog?: boolean;
  selectedTarget?: string;
  targetOptions?: ExportTargetOption[];
  onSelectTarget?: (target: string) => void;
  isTargetUncachedOffline?: boolean;
}

export interface ConnectedExportBooksDialogProps {
  isOpen: boolean;
  onClose: () => void;
  initialLibraryId?: string;
}

type ExportWorkPhase = 'idle' | 'fetching_reviews' | 'building';

export function ExportBooksDialog({
  isOpen,
  onClose,
  scope,
  books,
  filteredBooks,
  libraryId,
  libraryName,
  isSyncingCatalog = false,
  selectedTarget,
  targetOptions,
  onSelectTarget,
  isTargetUncachedOffline = false,
}: ExportBooksDialogProps) {
  const isOnline = useOnlineStatus();
  const [format, setFormat] = useState<ExportFormat>('csv');
  const [slice, setSlice] = useState<ReadingRoomExportSlice>('all');
  const [includeReviews, setIncludeReviews] = useState(false);
  const [phase, setPhase] = useState<ExportWorkPhase>('idle');
  const [reviewFetchError, setReviewFetchError] = useState<string | null>(null);

  const hasTargetSwitcher = Boolean(
    selectedTarget &&
    targetOptions &&
    targetOptions.length > 0 &&
    onSelectTarget,
  );

  const hasFilteredSlice = Boolean(
    scope === 'reading_room' &&
    filteredBooks &&
    filteredBooks.length > 0 &&
    filteredBooks.length !== books.length,
  );

  useEffect(() => {
    if (!isOpen) {
      setPhase('idle');
      setReviewFetchError(null);
      setSlice('all');
      setIncludeReviews(false);
      setFormat('csv');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!hasFilteredSlice && slice === 'filtered') {
      setSlice('all');
    }
  }, [hasFilteredSlice, slice]);

  const effectiveIncludeReviews =
    scope === 'reading_room' && isOnline && includeReviews;

  const activeBooks = useMemo(() => {
    if (hasFilteredSlice && slice === 'filtered' && filteredBooks) {
      return filteredBooks;
    }
    return books;
  }, [books, filteredBooks, hasFilteredSlice, slice]);

  const columnCount = useMemo(
    () => getCsvColumnHeaders(scope, effectiveIncludeReviews).length,
    [scope, effectiveIncludeReviews],
  );

  const filenamePreview = useMemo(
    () =>
      buildExportFilename({
        scope,
        format,
        libraryName,
        slice: hasFilteredSlice ? slice : 'all',
      }),
    [scope, format, libraryName, hasFilteredSlice, slice],
  );

  const isWorking = phase !== 'idle';
  const isDownloadDisabled =
    isWorking ||
    activeBooks.length === 0 ||
    isSyncingCatalog ||
    isTargetUncachedOffline;

  const handleDownload = async () => {
    if (isDownloadDisabled) {
      return;
    }
    setReviewFetchError(null);

    let reviewsByKey: Record<string, ExportReviewEntry> | undefined;

    if (effectiveIncludeReviews) {
      setPhase('fetching_reviews');
      try {
        const res = await trpcVanilla.readingStates.list.query({
          status: 'all',
          view: 'WITH_REVIEWS',
        });
        reviewsByKey =
          (
            res as
              {reviewsByKey?: Record<string, ExportReviewEntry>} | undefined
          )?.reviewsByKey ?? {};
      } catch (err) {
        console.warn(
          '[ExportBooksDialog] Failed to fetch export reviews:',
          err,
        );
        setPhase('idle');
        setReviewFetchError(
          "Couldn't load your written reviews right now. Try again, or uncheck reviews to export immediately.",
        );
        return;
      }
    }

    setPhase('building');
    try {
      const exportedAtIso = new Date().toISOString();
      const exportOptions = {
        scope,
        libraryId,
        libraryName,
        slice: hasFilteredSlice ? slice : ('all' as const),
        includeReviews: effectiveIncludeReviews,
        reviewsByKey,
        exportedAtIso,
      };

      const content =
        format === 'csv'
          ? buildBooksCsv(activeBooks, exportOptions)
          : buildBooksJson(activeBooks, exportOptions);

      const filename = buildExportFilename({
        scope,
        format,
        libraryName,
        slice: hasFilteredSlice ? slice : 'all',
        dateIso: exportedAtIso,
      });

      triggerSafeFileDownload(content, filename, format);

      const upperFormat = format.toUpperCase();
      const countLabel = `${activeBooks.length} ${
        activeBooks.length === 1 ? 'book' : 'books'
      }`;

      if (scope === 'reading_room') {
        if (effectiveIncludeReviews) {
          const matchedReviews = countMatchedExportReviews(
            activeBooks,
            reviewsByKey,
          );
          const reviewSuffix =
            matchedReviews > 0
              ? ` (${matchedReviews} with ${
                  matchedReviews === 1 ? 'review' : 'reviews'
                })`
              : '';
          toast.success(
            `Exported ${countLabel}${reviewSuffix} to ${upperFormat}`,
          );
        } else {
          toast.success(
            `Exported ${countLabel} from your Reading Room to ${upperFormat}`,
          );
        }
      } else {
        const displayLib = libraryName ? toTitleCase(libraryName) : 'library';
        toast.success(
          `Exported ${countLabel} from ${displayLib} to ${upperFormat}`,
        );
      }

      setPhase('idle');
      onClose();
    } catch (err) {
      console.error('[ExportBooksDialog] Export generation failed:', err);
      setPhase('idle');
      toast.error('Failed to prepare export file');
    }
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={open => {
        if (!open && !isWorking) {
          onClose();
        }
      }}
    >
      <DialogContent
        data-testid="export-books-dialog"
        className="sm:max-w-lg bg-surface border border-outline-variant/75 shadow-elevation-3 p-6 gap-5"
      >
        <DialogHeader className="pr-8 space-y-1">
          <span className="metadata-eyebrow block">
            {scope === 'library' ? 'Library Export' : 'Reading Room Export'}
          </span>
          <DialogTitle className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-on-surface [text-wrap:balance]">
            {scope === 'library'
              ? `Export ${toTitleCase(libraryName || 'Library')}`
              : 'Export Your Reading Room'}
          </DialogTitle>
          <DialogDescription className="font-sans text-xs sm:text-sm text-on-surface-variant leading-relaxed">
            {scope === 'library'
              ? 'Download this shelf’s catalog, timeline eras, geographic settings, and reading status.'
              : 'Download your tracked books across owned shelves and un-owned reads.'}
          </DialogDescription>
        </DialogHeader>

        {hasTargetSwitcher && targetOptions && onSelectTarget && (
          <div className="space-y-1.5">
            <label
              htmlFor="export-target-select"
              className="font-sans text-xs font-medium text-on-surface-variant block"
            >
              What to export
            </label>
            <Select
              value={selectedTarget}
              disabled={isWorking}
              onValueChange={nextTarget => {
                setReviewFetchError(null);
                onSelectTarget(nextTarget);
              }}
            >
              <SelectTrigger
                id="export-target-select"
                aria-label="What to export"
                className="w-full h-10 bg-surface-container-low border-outline-variant/60 rounded-lg px-3 font-sans text-sm text-on-surface"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {targetOptions.map(option => (
                  <SelectItem key={option.value} value={option.value}>
                    <span className="inline-flex items-center gap-2 min-w-0">
                      {option.kind === 'reading_room' ? (
                        <BookOpen className="w-3.5 h-3.5 text-tertiary shrink-0" />
                      ) : (
                        <LibraryIcon className="w-3.5 h-3.5 text-on-surface-variant shrink-0" />
                      )}
                      <span className="font-sans font-medium text-on-surface truncate">
                        {option.label}
                      </span>
                      {option.countLabel && (
                        <span className="font-mono tabular-nums text-[11px] text-on-surface-variant shrink-0">
                          · {option.countLabel}
                        </span>
                      )}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {hasFilteredSlice && filteredBooks && (
          <div className="space-y-1.5">
            <span className="font-sans text-xs font-medium text-on-surface-variant block">
              Books to include
            </span>
            <div
              role="group"
              aria-label="Books to include in export"
              className="grid grid-cols-2 gap-1 p-1 bg-surface-container rounded-lg border border-outline-variant/60"
            >
              <button
                type="button"
                aria-pressed={slice === 'all'}
                disabled={isWorking}
                onClick={() => setSlice('all')}
                className={`px-3 py-1.5 rounded-md text-xs font-sans font-medium transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  slice === 'all'
                    ? 'bg-surface text-primary font-semibold shadow-2xs border border-outline-variant/50'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <span>All Tracked</span>
                <span className="font-mono tabular-nums text-[11px] text-tertiary">
                  {books.length}
                </span>
              </button>
              <button
                type="button"
                aria-pressed={slice === 'filtered'}
                disabled={isWorking}
                onClick={() => setSlice('filtered')}
                className={`px-3 py-1.5 rounded-md text-xs font-sans font-medium transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  slice === 'filtered'
                    ? 'bg-surface text-primary font-semibold shadow-2xs border border-outline-variant/50'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <span>Current Filter</span>
                <span className="font-mono tabular-nums text-[11px] text-tertiary">
                  {filteredBooks.length}
                </span>
              </button>
            </div>
          </div>
        )}

        <div className="space-y-2">
          <span className="font-sans text-xs font-medium text-on-surface-variant block">
            Format
          </span>
          <div
            role="radiogroup"
            aria-label="Export format"
            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
          >
            <button
              type="button"
              role="radio"
              aria-checked={format === 'csv'}
              disabled={isWorking}
              onClick={() => setFormat('csv')}
              className={`p-3.5 rounded-xl border text-left transition-colors duration-150 flex flex-col gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                format === 'csv'
                  ? 'border-primary/70 bg-surface-container-low shadow-2xs'
                  : 'border-outline-variant/60 bg-surface hover:bg-surface-container-low/60'
              }`}
            >
              <div className="flex items-center gap-2">
                <FileSpreadsheet
                  className={`w-4 h-4 shrink-0 ${
                    format === 'csv'
                      ? 'text-tertiary'
                      : 'text-on-surface-variant'
                  }`}
                />
                <span className="font-sans text-sm font-semibold text-on-surface whitespace-nowrap">
                  Spreadsheet (CSV)
                </span>
              </div>
              <p className="font-sans text-xs text-on-surface-variant leading-relaxed">
                UTF-8 columns for Google Sheets, Excel, or reading trackers.
              </p>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={format === 'json'}
              disabled={isWorking}
              onClick={() => setFormat('json')}
              className={`p-3.5 rounded-xl border text-left transition-colors duration-150 flex flex-col gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                format === 'json'
                  ? 'border-primary/70 bg-surface-container-low shadow-2xs'
                  : 'border-outline-variant/60 bg-surface hover:bg-surface-container-low/60'
              }`}
            >
              <div className="flex items-center gap-2">
                <FileJson
                  className={`w-4 h-4 shrink-0 ${
                    format === 'json'
                      ? 'text-tertiary'
                      : 'text-on-surface-variant'
                  }`}
                />
                <span className="font-sans text-sm font-semibold text-on-surface whitespace-nowrap">
                  Archival Backup (JSON)
                </span>
              </div>
              <p className="font-sans text-xs text-on-surface-variant leading-relaxed">
                Lossless v1 structure with coordinates and setting rationales.
              </p>
            </button>
          </div>
        </div>

        <div className="border-t border-outline-variant/50 pt-4">
          {scope === 'reading_room' ? (
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="export-include-reviews-switch"
                  className={`font-sans text-sm font-medium block ${
                    isOnline
                      ? 'text-on-surface cursor-pointer'
                      : 'text-on-surface-variant'
                  }`}
                >
                  Include my written reviews
                </label>
                <p className="font-sans text-xs text-on-surface-variant mt-0.5 leading-relaxed">
                  {isOnline
                    ? 'Fetches only your personal written reviews on demand.'
                    : 'Connect to the internet to include written reviews.'}
                </p>
              </div>
              <button
                id="export-include-reviews-switch"
                type="button"
                role="switch"
                aria-checked={effectiveIncludeReviews}
                aria-label="Include my written reviews"
                disabled={!isOnline || isWorking}
                onClick={() => {
                  setReviewFetchError(null);
                  setIncludeReviews(prev => !prev);
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                  effectiveIncludeReviews
                    ? 'bg-tertiary border-tertiary'
                    : 'bg-surface-container-high border-outline-variant'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-block h-4 w-4 rounded-full bg-surface shadow-2xs transition-transform duration-150 ${
                    effectiveIncludeReviews
                      ? 'translate-x-5'
                      : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              {isSyncingCatalog && (
                <div className="flex items-center gap-2 text-xs font-sans text-tertiary">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>
                    Loading full shelf catalog so no books are missed…
                  </span>
                </div>
              )}
              {isTargetUncachedOffline && (
                <div className="flex items-center gap-2 text-xs font-sans text-on-surface-variant">
                  <AlertCircle className="w-3.5 h-3.5 text-tertiary shrink-0" />
                  <span>
                    Connect to the internet once to load this library for
                    offline export.
                  </span>
                </div>
              )}
              <p className="font-sans text-xs text-on-surface-variant leading-relaxed">
                Export from your Reading Room to include personal written
                reviews.
              </p>
            </div>
          )}
        </div>

        {reviewFetchError && (
          <div
            role="alert"
            className="rounded-lg border border-error/35 bg-error-container/25 px-3.5 py-2.5 text-xs font-sans text-on-surface flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 text-error shrink-0 mt-0.5" />
            <span>{reviewFetchError}</span>
          </div>
        )}

        <div className="border-t border-outline-variant/50 pt-3.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-on-surface-variant font-sans">
          <span className="font-mono tabular-nums font-medium text-on-surface">
            {activeBooks.length} {activeBooks.length === 1 ? 'book' : 'books'}
          </span>
          <span aria-hidden="true">·</span>
          {format === 'csv' ? (
            <span className="font-mono tabular-nums">
              {columnCount} columns
            </span>
          ) : (
            <span className="font-mono tabular-nums">JSON schema v1</span>
          )}
          <span aria-hidden="true">·</span>
          <span
            className="font-mono tabular-nums truncate max-w-[230px]"
            title={filenamePreview}
          >
            {filenamePreview}
          </span>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <Button
            type="button"
            variant="outline"
            disabled={isWorking}
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-lg font-sans font-semibold whitespace-nowrap shrink-0"
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={isDownloadDisabled}
            onClick={() => void handleDownload()}
            className="min-h-[40px] px-4 sm:px-5 rounded-lg bg-primary text-on-primary hover:bg-primary/90 font-sans font-semibold whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            {phase === 'fetching_reviews' ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>Fetching reviews…</span>
              </>
            ) : isSyncingCatalog ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>Loading catalog…</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4 shrink-0" />
                <span>
                  {format === 'csv' ? 'Download CSV' : 'Download JSON'}
                </span>
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ConnectedExportBooksDialog({
  isOpen,
  onClose,
  initialLibraryId,
}: ConnectedExportBooksDialogProps) {
  const {user} = useAuth();
  const isOnline = useOnlineStatus();
  const readingRoomFilteredBooks = useAppStore(
    state => state.readingRoomFilteredBooks,
  );
  const cachedLibrariesById = useEntityCacheStore(state => state.librariesById);

  const defaultTarget = initialLibraryId
    ? `library:${initialLibraryId}`
    : 'reading_room';
  const [selectedTarget, setSelectedTarget] = useState<string>(defaultTarget);

  useEffect(() => {
    if (isOpen) {
      setSelectedTarget(
        initialLibraryId ? `library:${initialLibraryId}` : 'reading_room',
      );
    }
  }, [isOpen, initialLibraryId]);

  const {libraries} = useLibraries(['owned', 'shared']);
  const {
    allItems,
    counts: shelfCounts,
    isLoading: isLoadingShelf,
  } = useReadingShelf({enabled: isOpen});

  const activeLibraryId = selectedTarget.startsWith('library:')
    ? selectedTarget.slice('library:'.length)
    : undefined;

  const libraryData = useLibraryData(
    isOpen ? activeLibraryId : undefined,
    user?.uid,
  );

  const scope: ExportScope = activeLibraryId ? 'library' : 'reading_room';

  const selectedLibrary: Library | null = useMemo(() => {
    if (!activeLibraryId) {
      return null;
    }
    return (
      libraryData.library ??
      libraries.find(lib => lib.id === activeLibraryId) ??
      cachedLibrariesById[activeLibraryId] ??
      null
    );
  }, [activeLibraryId, libraryData.library, libraries, cachedLibrariesById]);

  const targetOptions = useMemo<ExportTargetOption[]>(() => {
    const options: ExportTargetOption[] = [
      {
        value: 'reading_room',
        label: 'Your Reading Room',
        countLabel: `${shelfCounts.all} tracked`,
        kind: 'reading_room',
      },
    ];

    const seenLibraryIds = new Set<string>();
    const appendLibraryOption = (lib: Library) => {
      if (!lib.id || seenLibraryIds.has(lib.id)) {
        return;
      }
      seenLibraryIds.add(lib.id);
      const liveBookCount =
        lib.id === activeLibraryId && libraryData.books.length > 0
          ? Math.max(libraryData.books.length, lib.bookCount ?? 0)
          : lib.bookCount;
      options.push({
        value: `library:${lib.id}`,
        label: toTitleCase(lib.name || 'Library'),
        countLabel:
          typeof liveBookCount === 'number'
            ? `${liveBookCount} ${liveBookCount === 1 ? 'book' : 'books'}`
            : undefined,
        kind: 'library',
      });
    };

    if (initialLibraryId) {
      const initialLib =
        (activeLibraryId === initialLibraryId ? libraryData.library : null) ??
        libraries.find(lib => lib.id === initialLibraryId) ??
        cachedLibrariesById[initialLibraryId];
      if (initialLib) {
        appendLibraryOption(initialLib);
      } else {
        seenLibraryIds.add(initialLibraryId);
        options.push({
          value: `library:${initialLibraryId}`,
          label: 'Current Library',
          kind: 'library',
        });
      }
    }

    for (const lib of libraries) {
      appendLibraryOption(lib);
    }

    return options;
  }, [
    shelfCounts.all,
    activeLibraryId,
    libraryData.books.length,
    libraryData.library,
    initialLibraryId,
    libraries,
    cachedLibrariesById,
  ]);

  const books = scope === 'reading_room' ? allItems : libraryData.books;
  const filteredBooks =
    scope === 'reading_room' && readingRoomFilteredBooks
      ? readingRoomFilteredBooks
      : undefined;

  const isSyncingCatalog =
    scope === 'library'
      ? libraryData.isBooksLoading || libraryData.isPaginating
      : isLoadingShelf && allItems.length === 0;

  const isTargetUncachedOffline =
    scope === 'library' &&
    !isOnline &&
    libraryData.books.length === 0 &&
    !libraryData.isBooksLoading;

  return (
    <ExportBooksDialog
      isOpen={isOpen}
      onClose={onClose}
      scope={scope}
      books={books}
      filteredBooks={filteredBooks}
      libraryId={activeLibraryId}
      libraryName={selectedLibrary?.name}
      isSyncingCatalog={isSyncingCatalog}
      selectedTarget={selectedTarget}
      targetOptions={targetOptions}
      onSelectTarget={setSelectedTarget}
      isTargetUncachedOffline={isTargetUncachedOffline}
    />
  );
}
