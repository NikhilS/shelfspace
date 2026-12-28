import {useState, useEffect} from 'react';
import {useNavigate} from 'react-router-dom';
import {
  BookOpen,
  Camera,
  Check,
  FileText,
  Library as LibraryIcon,
  Plus,
  ScanBarcode,
  Search,
} from 'lucide-react';
import {toast} from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '../ui/dialog';
import {Button} from '../ui/button';
import {Checkbox} from '../ui/checkbox';
import {Input} from '../ui/input';
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '../ui/segmented-control';
import {BookSearch} from '../import/BookSearch';
import {
  useAddBooks,
  type AddBookDestination,
} from '../../pages/add-book/useAddBooks';
import {useExistingBooks} from '../../pages/add-book/useExistingBooks';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {
  isDuplicateBook,
  normalizeBookDetails,
  toTitleCase,
} from '../../lib/utils';
import type {BookDetails, TrackedShelfStatus} from '../../types';

type QuickAddModeOption = 'search' | 'scan' | 'camera' | 'csv' | 'manual';

const READING_STATUS_OPTIONS: Array<{
  id: TrackedShelfStatus;
  label: string;
}> = [
  {id: 'want_to_read', label: 'Want to Read'},
  {id: 'reading', label: 'Currently Reading'},
  {id: 'finished', label: 'Read'},
  {id: 'abandoned', label: 'Abandoned'},
];

export interface QuickAddBookDialogProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'reading' | 'library';
  libraryId?: string;
  libraryName?: string;
  initialStatus?: TrackedShelfStatus;
}

export function QuickAddBookDialog({
  isOpen,
  onClose,
  mode,
  libraryId,
  libraryName,
  initialStatus = 'want_to_read',
}: QuickAddBookDialogProps) {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();

  const isReadingMode =
    mode === 'reading' || !libraryId || libraryId.startsWith('virtual_');
  const resolvedMode: 'reading' | 'library' = isReadingMode
    ? 'reading'
    : 'library';

  const [targetStatus, setTargetStatus] = useState<
    TrackedShelfStatus | 'unset'
  >(() => (isReadingMode ? initialStatus : 'unset'));
  const [destination, setDestination] = useState<AddBookDestination>('shelf');
  const [sourceLabel, setSourceLabel] = useState('');
  const [allowDuplicates, setAllowDuplicates] = useState(false);
  const [sessionAddedCount, setSessionAddedCount] = useState(0);
  const [currentQuery, setCurrentQuery] = useState('');

  // Reset session state cleanly when dialog opens or shelf context changes
  useEffect(() => {
    if (isOpen) {
      setTargetStatus(isReadingMode ? initialStatus : 'unset');
      setDestination('shelf');
      setSourceLabel('');
      setAllowDuplicates(false);
      setSessionAddedCount(0);
      setCurrentQuery('');
    }
  }, [isOpen, isReadingMode, initialStatus]);

  const {existingBooks} = useExistingBooks(libraryId, resolvedMode);
  const {addBooks, trackExistingBook} = useAddBooks(libraryId, {
    mode: resolvedMode,
    initialStatus: targetStatus,
    destination: isReadingMode ? 'shelf' : destination,
    sourceLabel,
    onOpenStagingQueue: libraryId
      ? () => {
          onClose();
          void navigate(`/library/${encodeURIComponent(libraryId)}/staging`);
        }
      : undefined,
  });

  const handleAdd = async (book: BookDetails) => {
    if (!isOnline) {
      toast.error(
        "You're offline. Reconnect to the internet to add books to your shelf.",
      );
      return;
    }

    const bookToAdd = normalizeBookDetails(book);

    if (
      !isReadingMode &&
      destination === 'shelf' &&
      !allowDuplicates &&
      isDuplicateBook(bookToAdd, existingBooks)
    ) {
      toast.info(`"${bookToAdd.title}" is already in this library.`);
      return;
    }

    const added = await addBooks([bookToAdd]);
    if (Array.isArray(added) && added.length > 0) {
      setSessionAddedCount(prev => prev + added.length);
    }
  };

  const handleTrackExisting = async (match: {
    libraryId: string;
    bookId: string;
    title: string;
  }) => {
    await trackExistingBook(match);
    setSessionAddedCount(prev => prev + 1);
  };

  const navigateToAddWorkbench = (
    tab?: Exclude<QuickAddModeOption, 'search'>,
    queryOverride?: string,
  ) => {
    onClose();
    const params = new URLSearchParams();
    if (tab) {
      params.set('tab', tab);
    }
    const trimmedQuery = (queryOverride ?? currentQuery).trim();
    if (trimmedQuery) {
      params.set('q', trimmedQuery);
    }

    if (isReadingMode) {
      const statusParam =
        targetStatus === 'unset' ? 'want_to_read' : targetStatus;
      params.set('status', statusParam);
      void navigate(`/reading/add?${params.toString()}`);
      return;
    }

    if (libraryId) {
      if (destination === 'staging') {
        params.set('destination', 'staging');
        if (sourceLabel.trim()) {
          params.set('note', sourceLabel.trim());
        }
      }
      const qs = params.toString();
      void navigate(
        `/library/${encodeURIComponent(libraryId)}/add${qs ? `?${qs}` : ''}`,
      );
    }
  };

  const modeOptions: Array<SegmentedControlOption<QuickAddModeOption>> = [
    {
      value: 'search',
      label: 'Search',
      icon: <Search className="w-3.5 h-3.5" />,
      testId: 'quick-add-mode-search',
    },
    {
      value: 'scan',
      label: (
        <>
          <span className="sm:hidden">Scan</span>
          <span className="hidden sm:inline">Barcode</span>
        </>
      ),
      icon: <ScanBarcode className="w-3.5 h-3.5" />,
      testId: 'quick-add-mode-scan',
    },
    ...(!isReadingMode
      ? [
          {
            value: 'camera' as const,
            label: (
              <>
                <span className="sm:hidden">Photo</span>
                <span className="hidden sm:inline">Shelf Photo</span>
              </>
            ),
            icon: <Camera className="w-3.5 h-3.5" />,
            testId: 'quick-add-mode-camera',
          },
        ]
      : []),
    {
      value: 'csv',
      label: (
        <>
          <span className="sm:hidden">CSV</span>
          <span className="hidden sm:inline">CSV / List</span>
        </>
      ),
      icon: <FileText className="w-3.5 h-3.5" />,
      testId: 'quick-add-mode-csv',
    },
    {
      value: 'manual',
      label: 'Manual',
      icon: <Plus className="w-3.5 h-3.5" />,
      testId: 'quick-add-mode-manual',
    },
  ];

  return (
    <Dialog
      open={isOpen}
      onOpenChange={open => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent
        showDragHandle={false}
        className="sm:max-w-2xl max-sm:top-3 max-sm:bottom-auto max-sm:left-2.5 max-sm:right-2.5 max-sm:w-auto max-sm:rounded-2xl max-sm:p-4 max-sm:pb-4 max-sm:max-h-[82dvh] sm:max-h-[88dvh] flex flex-col overflow-hidden gap-3 p-4 sm:p-6"
        data-testid="quick-add-book-dialog"
      >
        <DialogHeader className="space-y-2.5 pb-2.5 border-b border-outline-variant/40 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-9 min-h-8">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle className="font-display text-xl sm:text-2xl text-on-surface leading-tight">
                {isReadingMode
                  ? 'Find a Book'
                  : libraryName
                    ? `Add to ${toTitleCase(libraryName)}`
                    : 'Add Books'}
              </DialogTitle>
              <span
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-sans font-semibold bg-surface-container text-on-surface-variant border border-outline-variant/50"
                data-testid="quick-add-context-badge"
              >
                {isReadingMode ? (
                  <>
                    <BookOpen className="w-3.5 h-3.5 text-primary" />
                    <span>Personal Reading Shelf</span>
                  </>
                ) : (
                  <>
                    <LibraryIcon className="w-3.5 h-3.5 text-primary" />
                    <span>Library Shelf</span>
                  </>
                )}
              </span>
            </div>

            {sessionAddedCount > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onClose}
                data-testid="quick-add-session-done"
                className="rounded-lg h-8 px-2.5 text-xs font-sans font-semibold gap-1.5 border-primary/40 text-primary"
              >
                <Check className="w-3.5 h-3.5" />
                <span className="font-mono tabular-nums">
                  {sessionAddedCount}
                </span>
                <span>added · Done</span>
              </Button>
            )}
          </div>

          <DialogDescription className="sr-only">
            {isReadingMode
              ? 'Search your libraries and global catalogs to track books, or switch to barcode scan, CSV or list import, or manual entry.'
              : 'Search by title, author, or ISBN to add books, or switch right from the top bar to barcode scan, shelf photo, CSV or list import, or manual entry.'}
          </DialogDescription>

          {/* Always-visible Mode Strip ABOVE the search field so mobile virtual keyboards never hide other tools */}
          <SegmentedControl<QuickAddModeOption>
            role="radiogroup"
            ariaLabel="Choose how to add books"
            layoutId="quick-add-mode-pill"
            testId="quick-add-mode-strip"
            size="sm"
            fullWidth
            itemClassName="px-2 sm:px-3 gap-1 sm:gap-1.5"
            value="search"
            onChange={nextMode => {
              if (nextMode !== 'search') {
                navigateToAddWorkbench(nextMode);
              }
            }}
            options={modeOptions}
          />

          {!isReadingMode ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <SegmentedControl<AddBookDestination>
                  role="radiogroup"
                  ariaLabel="Destination for added book"
                  layoutId="quick-add-dest-pill"
                  size="sm"
                  value={destination}
                  onChange={setDestination}
                  options={[
                    {
                      value: 'shelf',
                      label: 'Live Shelf',
                      testId: 'quick-add-dest-shelf',
                    },
                    {
                      value: 'staging',
                      label: 'Stage for Review',
                      testId: 'quick-add-dest-staging',
                    },
                  ]}
                />

                {destination === 'shelf' && (
                  <label className="inline-flex items-center gap-1.5 text-xs font-sans text-on-surface-variant cursor-pointer select-none px-1">
                    <Checkbox
                      className="w-3.5 h-3.5"
                      checked={allowDuplicates}
                      onCheckedChange={checked =>
                        setAllowDuplicates(checked === true)
                      }
                      data-testid="quick-add-allow-duplicates"
                    />
                    <span>Allow duplicates</span>
                  </label>
                )}
              </div>

              {destination === 'staging' && (
                <div className="flex-1 min-w-[180px] sm:max-w-[240px]">
                  <Input
                    value={sourceLabel}
                    onChange={e => setSourceLabel(e.target.value)}
                    placeholder="Optional note (e.g., Gift idea)"
                    aria-label="Staging note"
                    data-testid="quick-add-staging-note"
                    className="h-8 text-xs rounded-lg"
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-xs font-sans font-semibold text-on-surface-variant shrink-0 hidden sm:inline">
                Reading Shelf:
              </span>
              <SegmentedControl<TrackedShelfStatus>
                role="radiogroup"
                ariaLabel="Target reading status for added book"
                layoutId="quick-add-reading-status-pill"
                size="sm"
                value={targetStatus === 'unset' ? 'want_to_read' : targetStatus}
                onChange={setTargetStatus}
                options={READING_STATUS_OPTIONS.map(opt => ({
                  value: opt.id,
                  label: opt.label,
                }))}
              />
            </div>
          )}
        </DialogHeader>

        <div className="flex-1 overflow-y-auto pr-1 custom-scrollbar min-h-0">
          {isOpen && (
            <BookSearch
              key={`${resolvedMode}-${libraryId || 'reading'}`}
              existingBooks={existingBooks}
              allowDuplicates={allowDuplicates}
              onAdd={handleAdd}
              mode={resolvedMode}
              destination={isReadingMode ? 'shelf' : destination}
              targetStatus={targetStatus}
              onTrackExisting={handleTrackExisting}
              onOpenAdvanced={() => navigateToAddWorkbench()}
              onOpenManualEntry={draftQuery =>
                navigateToAddWorkbench('manual', draftQuery)
              }
              onQueryChange={setCurrentQuery}
              autoFocus
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
