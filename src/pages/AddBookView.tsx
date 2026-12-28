import {useState, useEffect, Suspense, lazy} from 'react';
import {
  Camera,
  FileText,
  Plus,
  ScanBarcode,
  Search,
  BookOpen,
  Inbox,
  Library as LibraryIcon,
} from 'lucide-react';
import {type BookDetails, type TrackedShelfStatus} from '../types';
import {toast} from 'sonner';
import {Link, useNavigate, useParams, useSearchParams} from 'react-router-dom';
import {BackToLibrary} from '../components/layout/BackToLibrary';
import {useAddBooks, type AddBookDestination} from './add-book/useAddBooks';
import {useExistingBooks} from './add-book/useExistingBooks';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {useAppPermissions} from '../hooks/useAppPermissions';
import {Checkbox} from '../components/ui/checkbox';
import {Input} from '../components/ui/input';
import {InlineNoticeBanner} from '../components/ui/inline-notice-banner';
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '../components/ui/segmented-control';
import {getTabPanelAriaProps} from '../lib/tablistA11y';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import {isDuplicateBook, normalizeBookDetails} from '../lib/utils';
import {BookLoader} from '../components/ui/loader';

import {BookSearch} from '../components/import/BookSearch';
import {ManualEntryTab} from './add-book/ManualEntryTab';

const CsvImportTab = lazy(() =>
  import('../components/import/CsvImportTab').then(m => ({
    default: m.CsvImportTab,
  })),
);
const ScanIsbnTab = lazy(() =>
  import('./add-book/ScanIsbnTab').then(m => ({default: m.ScanIsbnTab})),
);
const CaptureShelfTab = lazy(() =>
  import('./add-book/CaptureShelfTab').then(m => ({
    default: m.CaptureShelfTab,
  })),
);

type TabId = 'scan' | 'search' | 'camera' | 'csv' | 'manual';

const READING_STATUS_OPTIONS: Array<{
  id: TrackedShelfStatus;
  label: string;
}> = [
  {id: 'want_to_read', label: 'Want to Read'},
  {id: 'reading', label: 'Currently Reading'},
  {id: 'finished', label: 'Read'},
  {id: 'abandoned', label: 'Abandoned'},
];

function parseInitialStatus(
  rawStatus: string | null,
  isReadingMode: boolean,
): TrackedShelfStatus | 'unset' {
  if (
    rawStatus === 'want_to_read' ||
    rawStatus === 'reading' ||
    rawStatus === 'finished' ||
    rawStatus === 'abandoned'
  ) {
    return rawStatus;
  }
  return isReadingMode ? 'want_to_read' : 'unset';
}

export function AddBookView() {
  const {id: libraryId} = useParams<{id: string}>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isOnline = useOnlineStatus();
  const {hasAiPlan} = useAppPermissions();

  const isReadingMode = !libraryId || libraryId.startsWith('virtual_');
  const mode: 'library' | 'reading' = isReadingMode ? 'reading' : 'library';

  const pendingStagedCount = useEntityCacheStore(state =>
    libraryId && !isReadingMode
      ? state.librariesById[libraryId]?.pendingStagedCount
      : undefined,
  );

  const [activeTab, setActiveTab] = useState<TabId>(() => {
    const requestedTab = searchParams.get('tab');
    if (
      requestedTab === 'search' ||
      requestedTab === 'scan' ||
      requestedTab === 'csv' ||
      requestedTab === 'manual' ||
      (!isReadingMode && requestedTab === 'camera')
    ) {
      return requestedTab;
    }
    return 'search';
  });
  const [targetStatus, setTargetStatus] = useState<
    TrackedShelfStatus | 'unset'
  >(() => parseInitialStatus(searchParams.get('status'), isReadingMode));
  const [destination, setDestination] = useState<AddBookDestination>(() =>
    !isReadingMode && searchParams.get('destination') === 'staging'
      ? 'staging'
      : 'shelf',
  );
  const [sourceLabel, setSourceLabel] = useState(
    () => searchParams.get('note') || '',
  );
  const [allowDuplicates, setAllowDuplicates] = useState(false);

  const requestedUrlTab = searchParams.get('tab');
  const initialSearchQuery = searchParams.get('q') || '';

  useEffect(() => {
    if (
      requestedUrlTab === 'search' ||
      requestedUrlTab === 'scan' ||
      requestedUrlTab === 'csv' ||
      requestedUrlTab === 'manual' ||
      (!isReadingMode && requestedUrlTab === 'camera')
    ) {
      setActiveTab(prev => (prev === requestedUrlTab ? prev : requestedUrlTab));
    }
  }, [requestedUrlTab, isReadingMode]);

  useEffect(() => {
    if (isReadingMode && activeTab === 'camera') {
      setActiveTab('search');
    }
  }, [isReadingMode, activeTab]);

  const {existingBooks} = useExistingBooks(libraryId, mode);
  const {addBooks, trackExistingBook, isAddingAll} = useAddBooks(libraryId, {
    mode,
    initialStatus: targetStatus,
    destination: isReadingMode ? 'shelf' : destination,
    sourceLabel,
    onOpenStagingQueue:
      libraryId && !isReadingMode
        ? () => {
            void navigate(`/library/${encodeURIComponent(libraryId)}/staging`);
          }
        : undefined,
  });

  const handleTabChange = (val: TabId, nextQuery?: string) => {
    setActiveTab(val);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', val);
    if (nextQuery !== undefined) {
      if (nextQuery.trim()) {
        nextParams.set('q', nextQuery.trim());
      } else {
        nextParams.delete('q');
      }
    }
    setSearchParams(nextParams, {replace: true});
  };

  const handleDestinationSelect = (nextDest: AddBookDestination) => {
    setDestination(nextDest);
    const nextParams = new URLSearchParams(searchParams);
    if (nextDest === 'staging') {
      nextParams.set('destination', 'staging');
    } else {
      nextParams.delete('destination');
      nextParams.delete('note');
    }
    setSearchParams(nextParams, {replace: true});
  };

  const handleStatusSelect = (nextStatus: TrackedShelfStatus | 'unset') => {
    setTargetStatus(nextStatus);
    if (isReadingMode && nextStatus !== 'unset') {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set('status', nextStatus);
      setSearchParams(nextParams, {replace: true});
    }
  };

  const handleAdd = async (book: BookDetails) => {
    if (!isOnline) {
      toast.error(
        "You're offline. Reconnect to the internet to add books to your shelf.",
      );
      return;
    }

    const bookToAdd = normalizeBookDetails(book);

    if (
      destination === 'shelf' &&
      !allowDuplicates &&
      isDuplicateBook(bookToAdd, existingBooks)
    ) {
      toast.info(`"${bookToAdd.title}" is already in this library.`);
      return;
    }

    try {
      await addBooks([bookToAdd]);
    } catch {
      // Handled inside useAddBooks
    }
  };

  const effectiveDestination: AddBookDestination = isReadingMode
    ? 'shelf'
    : destination;

  return (
    <div className="layout-page-content">
      <div className="layout-header flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div className="space-y-1">
          <BackToLibrary libraryId={libraryId} mode={mode} className="mb-2" />
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="layout-header-title">
              {isReadingMode
                ? 'Find a Book'
                : destination === 'staging'
                  ? 'Stage Books for Review'
                  : 'Add Books'}
            </h1>
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-sans font-semibold bg-surface-container text-on-surface-variant border border-outline-variant/50"
              data-testid="add-book-context-badge"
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
          <p className="layout-header-subtitle">
            {isReadingMode
              ? 'Search across your libraries and global catalogs, scan an ISBN barcode, import a CSV or pasted list, or enter details manually.'
              : destination === 'staging'
                ? 'Send books from search, barcode scan, shelf photo, CSV or pasted list, or manual entry into your staging queue for review before shelving.'
                : 'Add books to your collection by search, ISBN barcode scan, shelf photo, CSV or pasted list, or manual entry.'}
          </p>
        </div>

        {!isReadingMode && libraryId && (
          <Link
            to={`/library/${encodeURIComponent(libraryId)}/staging`}
            data-testid="add-book-open-staging-link"
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-outline-variant/60 bg-surface text-xs font-sans font-semibold text-on-surface hover:bg-surface-container-low transition-colors whitespace-nowrap shrink-0 self-start md:self-auto"
          >
            <Inbox className="w-3.5 h-3.5 text-primary" />
            <span>Staging Queue</span>
            {typeof pendingStagedCount === 'number' &&
              pendingStagedCount > 0 && (
                <span className="ml-0.5 font-mono tabular-nums text-[11px] text-tertiary font-semibold">
                  ({pendingStagedCount})
                </span>
              )}
          </Link>
        )}
      </div>

      {!isOnline && (
        <InlineNoticeBanner
          variant="offline"
          testId="add-book-offline-notice"
          className="mb-4"
        >
          You&apos;re offline. Adding books, barcode lookup, and shelf scanning
          require an internet connection.
        </InlineNoticeBanner>
      )}

      <div className="bg-surface rounded-xl w-full flex flex-col overflow-x-clip shadow-2xs border border-outline-variant/50 relative">
        <div className="px-4 sm:px-6 py-3.5 bg-surface-container-lowest border-b border-outline-variant/35 rounded-t-xl flex flex-col gap-3 w-full">
          <div className="flex flex-col lg:flex-row lg:justify-between lg:items-center gap-2.5 w-full">
            <SegmentedControl<TabId>
              ariaLabel="Add book method"
              tabPrefix="add-book-method"
              layoutId="add-book-method-pill"
              testId="method-selector-trigger"
              value={activeTab}
              onChange={val => handleTabChange(val)}
              options={
                [
                  {
                    value: 'search',
                    label: 'Search',
                    icon: <Search className="w-3.5 h-3.5 text-primary" />,
                    testId: 'method-option-search',
                  },
                  {
                    value: 'scan',
                    label: 'Scan ISBN',
                    icon: <ScanBarcode className="w-3.5 h-3.5 text-primary" />,
                    testId: 'method-option-scan',
                  },
                  ...(!isReadingMode
                    ? [
                        {
                          value: 'camera' as const,
                          label: hasAiPlan
                            ? 'Capture Shelf'
                            : 'Capture Shelf (AI Plan)',
                          icon: <Camera className="w-3.5 h-3.5 text-primary" />,
                          testId: 'method-option-camera',
                        },
                      ]
                    : []),
                  {
                    value: 'csv',
                    label: 'CSV / List',
                    icon: <FileText className="w-3.5 h-3.5 text-primary" />,
                    testId: 'method-option-csv',
                  },
                  {
                    value: 'manual',
                    label: 'Manual',
                    icon: <Plus className="w-3.5 h-3.5 text-primary" />,
                    testId: 'method-option-manual',
                  },
                ] as Array<SegmentedControlOption<TabId>>
              }
            />

            {effectiveDestination !== 'staging' && (
              <label className="inline-flex items-center gap-2 cursor-pointer lg:ml-auto text-xs sm:text-sm font-sans text-on-surface-variant shrink-0 select-none">
                <Checkbox
                  className="w-4 h-4"
                  checked={allowDuplicates}
                  onCheckedChange={checked =>
                    setAllowDuplicates(checked === true)
                  }
                  data-testid="add-book-allow-duplicates"
                />
                <span>Allow duplicate copies</span>
              </label>
            )}
          </div>

          {/* Consolidated Single-Row Archival Options Strip */}
          <div className="pt-2.5 border-t border-outline-variant/30 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
            {!isReadingMode && (
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-xs font-sans font-semibold text-on-surface-variant">
                  Destination:
                </span>
                <SegmentedControl<AddBookDestination>
                  role="radiogroup"
                  ariaLabel="Destination for added books"
                  layoutId="add-book-destination-pill"
                  size="sm"
                  value={destination}
                  onChange={handleDestinationSelect}
                  options={[
                    {
                      value: 'shelf',
                      label: 'Live Shelf',
                      testId: 'add-book-dest-shelf',
                    },
                    {
                      value: 'staging',
                      label: 'Stage for Review',
                      testId: 'add-book-dest-staging',
                    },
                  ]}
                />

                {destination === 'staging' && (
                  <Input
                    value={sourceLabel}
                    onChange={e => setSourceLabel(e.target.value)}
                    placeholder="Optional note (e.g., Bookshop haul)"
                    aria-label="Staging note"
                    data-testid="add-book-staging-note"
                    className="h-8 text-xs bg-surface rounded-lg w-full sm:w-56"
                  />
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-sans font-semibold text-on-surface-variant">
                {isReadingMode ? 'Reading Shelf:' : 'Reading Status:'}
              </span>
              <SegmentedControl<TrackedShelfStatus | 'unset'>
                role="radiogroup"
                ariaLabel="Target reading status for added books"
                layoutId="add-book-status-pill"
                size="sm"
                value={targetStatus}
                onChange={handleStatusSelect}
                options={[
                  ...(!isReadingMode
                    ? [{value: 'unset' as const, label: 'Shelf Only'}]
                    : []),
                  ...READING_STATUS_OPTIONS.map(opt => ({
                    value: opt.id,
                    label: opt.label,
                  })),
                ]}
              />
            </div>
          </div>
        </div>

        <div
          {...getTabPanelAriaProps('add-book-method', activeTab)}
          className="flex-1 p-4 sm:p-6 bg-surface rounded-b-xl min-h-[420px]"
        >
          <Suspense
            fallback={
              <div className="flex flex-col items-center justify-center min-h-[260px]">
                <BookLoader size="lg" className="mb-3" />
                <p className="text-sm font-sans text-on-surface-variant animate-pulse">
                  Loading tools…
                </p>
              </div>
            }
          >
            {activeTab === 'search' && (
              <BookSearch
                existingBooks={existingBooks}
                allowDuplicates={allowDuplicates}
                onAdd={handleAdd}
                mode={mode}
                destination={effectiveDestination}
                targetStatus={targetStatus}
                onTrackExisting={trackExistingBook}
                onOpenManualEntry={draftQuery =>
                  handleTabChange('manual', draftQuery)
                }
                initialQuery={initialSearchQuery}
              />
            )}

            {activeTab === 'scan' && (
              <ScanIsbnTab
                addBooks={addBooks}
                isAddingAll={isAddingAll}
                existingBooks={existingBooks}
                allowDuplicates={allowDuplicates}
                mode={mode}
                destination={effectiveDestination}
              />
            )}

            {!isReadingMode && activeTab === 'camera' && (
              <CaptureShelfTab
                addBooks={addBooks}
                existingBooks={existingBooks}
                allowDuplicates={allowDuplicates}
                hasAiPlan={hasAiPlan}
                destination={effectiveDestination}
              />
            )}

            {activeTab === 'csv' && (
              <CsvImportTab
                allowDuplicates={allowDuplicates}
                existingBooks={existingBooks}
                addBooks={addBooks}
                mode={mode}
                destination={effectiveDestination}
              />
            )}

            {activeTab === 'manual' && (
              <ManualEntryTab
                existingBooks={existingBooks}
                allowDuplicates={allowDuplicates}
                addBooks={addBooks}
                mode={mode}
                destination={effectiveDestination}
                initialQuery={initialSearchQuery}
              />
            )}
          </Suspense>
        </div>
      </div>
    </div>
  );
}
