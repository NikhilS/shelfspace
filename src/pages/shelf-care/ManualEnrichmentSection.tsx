import {AlertCircle, Check, Loader2, Play, Sparkles, X} from 'lucide-react';
import {useCallback, useMemo, useState} from 'react';
import {Virtuoso} from 'react-virtuoso';
import {toast} from 'sonner';
import {MonographCoverFallback} from '../../components/book/MonographCoverFallback';
import {
  BookEnrichmentIndicator,
  EnrichmentStatusCard,
} from '../../components/enrichment';
import {Button} from '../../components/ui/button';
import {Checkbox} from '../../components/ui/checkbox';
import {
  BookTitleCell,
  DataTable,
  DataTableCheckboxCell,
  DataTableCheckboxHeader,
  type DataTableColumn,
} from '../../components/ui/data-table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';
import {
  type BookDetailCellState,
  ENRICHMENT_DESCRIPTORS,
  getBookEnrichmentCellState,
  isEnrichmentMetadataPresent,
  requiresAiPlanForEnrichment,
} from '../../constants/enrichmentDescriptors';
import {useAppPermissions} from '../../hooks/useAppPermissions';
import {useCompactViewport} from '../../hooks/useCompactViewport';
import {useLibraryEnrichment} from '../../hooks/useLibraryEnrichment';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {cn} from '../../lib/utils';
import {type Book, type EnrichmentKind, type MetadataKey} from '../../types';

interface ManualEnrichmentSectionProps {
  books: Book[];
  libraryId: string;
  isAuditingCovers?: boolean;
}

type ShelfCareFilterValue =
  MetadataKey | 'all' | 'selected_missing' | 'needs_retry';

const SUMMARY_DEPENDENT_KINDS = new Set<EnrichmentKind>([
  'series',
  'genre',
  'temporal',
  'geo',
  'embedding',
]);

const MOBILE_DETAIL_SHORT_LABELS: Readonly<Record<EnrichmentKind, string>> = {
  geo: 'Places',
  temporal: 'Eras',
  genre: 'Genre',
  series: 'Series',
  synopsis: 'Summary',
  authorBio: 'Bio',
  embedding: 'Themes',
  coverImage: 'Cover',
};

const MOBILE_VIRTUALIZATION_THRESHOLD = 50;

function DetailStateCell({
  state,
  label,
}: {
  readonly state: BookDetailCellState;
  readonly label: string;
}) {
  if (state === 'filled') {
    return (
      <span
        data-testid="detail-cell-filled"
        title={`${label}: Filled`}
        className="inline-flex items-center justify-center w-5 h-5"
      >
        <span className="w-2.5 h-2.5 rounded-full bg-success" />
        <span className="sr-only">{label}: Filled</span>
      </span>
    );
  }
  if (state === 'not_applicable') {
    return (
      <span
        data-testid="detail-cell-checked-na"
        title={`${label}: Checked — doesn't apply or none found`}
        className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-surface-container text-on-surface-variant border border-outline-variant/55"
      >
        <Check className="w-3 h-3" aria-hidden="true" />
        <span className="sr-only">{label}: Checked, none applicable</span>
      </span>
    );
  }
  if (state === 'failed') {
    return (
      <span
        data-testid="detail-cell-failed"
        title={`${label}: Couldn't update last time — select to retry`}
        className="inline-flex items-center justify-center w-5 h-5 text-error"
      >
        <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
        <span className="sr-only">{label}: Needs retry</span>
      </span>
    );
  }
  return (
    <span
      data-testid="detail-cell-missing"
      title={`${label}: Missing`}
      className="inline-flex items-center justify-center w-5 h-5"
    >
      <span className="w-2.5 h-2.5 rounded-full border border-outline-variant bg-surface" />
      <span className="sr-only">{label}: Missing</span>
    </span>
  );
}

function MobileBookEnrichmentRow({
  book,
  libraryId,
  isSelected,
  selectedKinds,
  showLiveStatus,
  onToggleSelect,
}: {
  readonly book: Book;
  readonly libraryId: string;
  readonly isSelected: boolean;
  readonly selectedKinds: ReadonlySet<EnrichmentKind>;
  readonly showLiveStatus: boolean;
  readonly onToggleSelect: (bookId: string) => void;
}) {
  return (
    <div
      data-testid={`mobile-book-card-${book.id}`}
      onClick={() => onToggleSelect(book.id)}
      className={cn(
        'px-4 py-3.5 transition-colors cursor-pointer select-none',
        isSelected
          ? 'bg-primary/8'
          : 'bg-surface active:bg-surface-container-low/70',
      )}
    >
      <div className="flex items-start gap-3">
        <div
          onClick={event => event.stopPropagation()}
          className="min-w-[32px] min-h-[44px] -ml-1 flex items-center justify-center shrink-0"
        >
          <Checkbox
            checked={isSelected}
            onCheckedChange={() => onToggleSelect(book.id)}
            aria-label={`Select ${book.title}`}
          />
        </div>

        <div className="w-10 h-14 rounded-md bg-surface-container border border-outline-variant/30 overflow-hidden shrink-0 flex items-center justify-center">
          {book.coverUrl ? (
            <img
              src={book.coverUrl}
              alt=""
              className="w-full h-full object-cover"
              loading="lazy"
            />
          ) : (
            <MonographCoverFallback
              title={book.title}
              author={book.author}
              variant="micro"
              className="w-full h-full border-0"
            />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="font-display text-sm font-semibold text-on-surface leading-snug line-clamp-2">
              {book.title}
            </p>
          </div>
          <p className="text-xs font-sans text-on-surface-variant truncate mt-0.5">
            {book.author || 'Unknown Author'}
          </p>
          {showLiveStatus && (
            <div className="mt-1">
              <BookEnrichmentIndicator
                libraryId={libraryId}
                bookId={book.id}
                variant="table-cell"
              />
            </div>
          )}
        </div>
      </div>

      {/* 4x2 Named Detail Ledger — Zero Horizontal Scroll */}
      <div
        aria-label={`Detail status for ${book.title}`}
        className="mt-2.5 pt-2 border-t border-outline-variant/20 grid grid-cols-4 gap-x-1.5 gap-y-1.5"
      >
        {ENRICHMENT_DESCRIPTORS.map(descriptor => {
          const state = getBookEnrichmentCellState(book, descriptor.key);
          const shortLabel = MOBILE_DETAIL_SHORT_LABELS[descriptor.statusKey];
          const isTargetedGap =
            (state === 'missing' || state === 'failed') &&
            selectedKinds.has(descriptor.statusKey);

          return (
            <span
              key={descriptor.key}
              title={
                state === 'filled'
                  ? `${descriptor.label}: Filled`
                  : state === 'not_applicable'
                    ? `${descriptor.label}: Checked — none applicable`
                    : state === 'failed'
                      ? `${descriptor.label}: Needs retry`
                      : `${descriptor.label}: Missing`
              }
              className={cn(
                'inline-flex items-center gap-1 min-w-0 text-[11px] font-sans leading-tight',
                state === 'failed'
                  ? 'text-error font-medium'
                  : isTargetedGap
                    ? 'text-primary font-semibold'
                    : state === 'filled'
                      ? 'text-on-surface'
                      : 'text-on-surface-variant',
              )}
            >
              {state === 'filled' ? (
                <span
                  data-testid="detail-cell-filled"
                  className="w-2 h-2 rounded-full bg-success shrink-0"
                />
              ) : state === 'not_applicable' ? (
                <span
                  data-testid="detail-cell-checked-na"
                  className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-surface-container border border-outline-variant/55 text-on-surface-variant shrink-0"
                >
                  <Check className="w-2.5 h-2.5" aria-hidden="true" />
                </span>
              ) : state === 'failed' ? (
                <AlertCircle
                  data-testid="detail-cell-failed"
                  className="w-3 h-3 text-error shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <span
                  data-testid="detail-cell-missing"
                  className={cn(
                    'w-2 h-2 rounded-full border shrink-0',
                    isTargetedGap
                      ? 'border-primary bg-primary/10'
                      : 'border-outline-variant bg-surface',
                  )}
                />
              )}
              <span className="truncate">{shortLabel}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function ManualEnrichmentSection({
  books,
  libraryId,
  isAuditingCovers = false,
}: ManualEnrichmentSectionProps) {
  const {hasAiPlan} = useAppPermissions();
  const isOnline = useOnlineStatus();
  const isCompactViewport = useCompactViewport(767);
  const liveEnrichment = useLibraryEnrichment(isOnline ? libraryId : undefined);

  const [filterMissing, setFilterMissing] =
    useState<ShelfCareFilterValue>('all');
  const [selectedBookIds, setSelectedBookIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [selectedKinds, setSelectedKinds] = useState<Set<EnrichmentKind>>(
    () => new Set([hasAiPlan ? 'geo' : 'synopsis']),
  );
  const [overwrite, setOverwrite] = useState(false);

  const permittedDescriptors = useMemo(
    () =>
      ENRICHMENT_DESCRIPTORS.filter(
        descriptor => hasAiPlan || !descriptor.requiresAiPlan,
      ),
    [hasAiPlan],
  );

  const activeKindsList = useMemo(
    () =>
      ENRICHMENT_DESCRIPTORS.map(d => d.statusKey).filter(
        k =>
          selectedKinds.has(k) &&
          (hasAiPlan || !requiresAiPlanForEnrichment(k)),
      ),
    [hasAiPlan, selectedKinds],
  );

  const missingCountByKind = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const descriptor of ENRICHMENT_DESCRIPTORS) {
      let missing = 0;
      for (const book of books) {
        if (!descriptor.isPresent(book)) {
          missing += 1;
        }
      }
      counts[descriptor.statusKey] = missing;
    }
    return counts;
  }, [books]);

  const booksMissingSelectedKinds = useMemo(
    () =>
      books.filter(book =>
        activeKindsList.some(
          kind => !isEnrichmentMetadataPresent(book, kind as MetadataKey),
        ),
      ),
    [activeKindsList, books],
  );

  const booksNeedingRetry = useMemo(
    () =>
      books.filter(book =>
        ENRICHMENT_DESCRIPTORS.some(
          d => getBookEnrichmentCellState(book, d.key) === 'failed',
        ),
      ),
    [books],
  );

  const willAutoFetchSummariesFirst = useMemo(
    () =>
      !selectedKinds.has('synopsis') &&
      activeKindsList.some(k => SUMMARY_DEPENDENT_KINDS.has(k)) &&
      booksMissingSelectedKinds.some(
        b => !isEnrichmentMetadataPresent(b, 'synopsis' as MetadataKey),
      ),
    [activeKindsList, booksMissingSelectedKinds, selectedKinds],
  );

  const filteredBooks = useMemo(() => {
    if (filterMissing === 'all') {
      return books;
    }
    if (filterMissing === 'selected_missing') {
      return booksMissingSelectedKinds;
    }
    if (filterMissing === 'needs_retry') {
      return booksNeedingRetry;
    }
    return books.filter(b => !isEnrichmentMetadataPresent(b, filterMissing));
  }, [books, booksMissingSelectedKinds, booksNeedingRetry, filterMissing]);

  const allFilteredSelected =
    filteredBooks.length > 0 &&
    filteredBooks.every(b => selectedBookIds.has(b.id));

  const someFilteredSelected =
    filteredBooks.length > 0 &&
    filteredBooks.some(b => selectedBookIds.has(b.id)) &&
    !allFilteredSelected;

  const selectAllState = allFilteredSelected
    ? true
    : someFilteredSelected
      ? 'indeterminate'
      : false;

  const toggleSelectAll = useCallback(() => {
    setSelectedBookIds(prev => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        filteredBooks.forEach(b => next.delete(b.id));
      } else {
        filteredBooks.forEach(b => next.add(b.id));
      }
      return next;
    });
  }, [allFilteredSelected, filteredBooks]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedBookIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const toggleKind = useCallback(
    (kind: EnrichmentKind) => {
      if (!hasAiPlan && requiresAiPlanForEnrichment(kind)) {
        return;
      }
      setSelectedKinds(prev => {
        const next = new Set(prev);
        if (next.has(kind)) {
          if (next.size > 1) {
            next.delete(kind);
          }
        } else {
          next.add(kind);
        }
        return next;
      });
    },
    [hasAiPlan],
  );

  const allPermittedKindsSelected =
    permittedDescriptors.length > 0 &&
    permittedDescriptors.every(d => selectedKinds.has(d.statusKey));

  const handleToggleAllPermittedKinds = useCallback(() => {
    if (allPermittedKindsSelected) {
      const fallback: EnrichmentKind =
        filterMissing !== 'all' &&
        filterMissing !== 'selected_missing' &&
        filterMissing !== 'needs_retry' &&
        (hasAiPlan || !requiresAiPlanForEnrichment(filterMissing))
          ? filterMissing
          : hasAiPlan
            ? 'geo'
            : 'synopsis';
      setSelectedKinds(new Set([fallback]));
    } else {
      setSelectedKinds(new Set(permittedDescriptors.map(d => d.statusKey)));
    }
  }, [
    allPermittedKindsSelected,
    filterMissing,
    hasAiPlan,
    permittedDescriptors,
  ]);

  const isTargetBlockedByAiPlan = activeKindsList.length === 0;

  const runEnrichmentForBooks = async (
    targetBooks: Book[],
    forceOverwrite: boolean,
  ) => {
    if (
      isTargetBlockedByAiPlan ||
      !isOnline ||
      liveEnrichment.isRunning ||
      targetBooks.length === 0
    ) {
      return;
    }

    try {
      const snap = await liveEnrichment.startEnrichment({
        enrichmentTypes: activeKindsList,
        bookIds: targetBooks.map(b => b.id),
        overwrite: forceOverwrite,
      });
      setSelectedBookIds(new Set());
      if (
        snap?.skippedLockedBookIds &&
        snap.skippedLockedBookIds.length > 0 &&
        snap.totalBooks === 0
      ) {
        toast.info('Those books are already being updated in the background.');
      }
    } catch {
      toast.error('Could not start filling book details. Please try again.');
    }
  };

  const handleStartSelectedBooks = async () => {
    const selected = books.filter(b => selectedBookIds.has(b.id));
    if (selected.length === 0) {
      return;
    }
    const missingAnySelectedKind = selected.filter(book =>
      activeKindsList.some(
        kind => !isEnrichmentMetadataPresent(book, kind as MetadataKey),
      ),
    );
    const shouldOverwriteAll = overwrite || missingAnySelectedKind.length === 0;
    const batchToRun = shouldOverwriteAll ? selected : missingAnySelectedKind;
    await runEnrichmentForBooks(batchToRun, shouldOverwriteAll);
  };

  const handleFillAllMissingForSelectedKinds = async () => {
    if (booksMissingSelectedKinds.length === 0) {
      return;
    }
    await runEnrichmentForBooks(booksMissingSelectedKinds, false);
  };

  const selectedBooksCount = selectedBookIds.size;
  const showActionBar = selectedBooksCount > 0 && !liveEnrichment.isRunning;
  const showLiveStatusColumn = liveEnrichment.isVisible;

  const columns: Array<DataTableColumn<Book>> = useMemo(
    () => [
      {
        id: 'select',
        width: 48,
        minWidth: 48,
        maxWidth: 48,
        headerClassName:
          'sticky left-0 z-20 w-[48px] px-3 py-3 bg-surface-container-low border-b border-outline-variant/30 text-center',
        cellClassName:
          'sticky left-0 z-10 w-[48px] px-3 py-3 text-center bg-inherit',
        header: () => (
          <DataTableCheckboxHeader
            checked={selectAllState}
            onCheckedChange={toggleSelectAll}
            ariaLabel="Select all shown books"
          />
        ),
        cell: book => (
          <DataTableCheckboxCell
            checked={selectedBookIds.has(book.id)}
            onCheckedChange={() => toggleSelect(book.id)}
            ariaLabel={`Select ${book.title}`}
          />
        ),
      },
      {
        id: 'book',
        header: 'Book',
        width: 280,
        minWidth: 280,
        maxWidth: 280,
        headerClassName:
          'sticky left-[48px] z-20 w-[280px] px-4 py-3 bg-surface-container-low border-b border-r border-outline-variant/30 font-medium font-sans text-on-surface-variant',
        cellClassName:
          'sticky left-[48px] z-10 w-[280px] px-4 py-3 overflow-hidden bg-inherit border-r border-outline-variant/20',
        wrap: true,
        cell: book => (
          <BookTitleCell
            title={book.title}
            author={book.author}
            coverUrl={book.coverUrl}
            size="sm"
            maxWidth={248}
          />
        ),
      },
      ...(showLiveStatusColumn
        ? [
            {
              id: 'liveStatus',
              header: (
                <span className="block text-center leading-tight whitespace-normal">
                  Live Progress
                </span>
              ),
              width: 156,
              minWidth: 156,
              maxWidth: 156,
              align: 'center' as const,
              headerClassName:
                'w-[156px] h-auto px-2.5 py-2.5 border-b border-outline-variant/30 text-center whitespace-normal break-words leading-tight bg-surface-container-low font-medium font-sans text-primary align-middle',
              cellClassName:
                'w-[156px] px-2.5 py-3 text-center whitespace-nowrap overflow-hidden text-ellipsis',
              cell: (book: Book) => (
                <BookEnrichmentIndicator
                  libraryId={libraryId}
                  bookId={book.id}
                  variant="table-cell"
                />
              ),
            },
          ]
        : []),
      ...ENRICHMENT_DESCRIPTORS.map(descriptor => ({
        id: descriptor.key,
        header: (
          <span className="block text-center leading-tight whitespace-normal">
            {descriptor.label}
          </span>
        ),
        width: 104,
        minWidth: 104,
        maxWidth: 104,
        align: 'center' as const,
        headerClassName:
          'w-[104px] h-auto px-2 py-2.5 border-b border-outline-variant/30 text-center whitespace-normal break-words leading-tight bg-surface-container-low font-medium font-sans text-on-surface-variant align-middle',
        cellClassName: 'w-[104px] px-2 py-3 text-center',
        cell: (book: Book) => (
          <DetailStateCell
            state={getBookEnrichmentCellState(book, descriptor.key)}
            label={descriptor.label}
          />
        ),
      })),
    ],
    [
      libraryId,
      selectAllState,
      selectedBookIds,
      showLiveStatusColumn,
      toggleSelect,
      toggleSelectAll,
    ],
  );

  const emptyMessage =
    books.length === 0
      ? 'No books on this shelf yet.'
      : 'All caught up—every book has these details filled in.';

  return (
    <div className="@container bg-surface-container-low border border-outline-variant/30 rounded-2xl overflow-hidden shadow-sm flex flex-col">
      {/* Step 1: Always-Visible Detail Picker & 1-Click Fill Header */}
      <div className="p-4 sm:p-6 border-b border-outline-variant/30 bg-surface-container-low flex flex-col gap-3.5 sm:gap-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-lg sm:text-xl font-semibold text-on-surface text-balance">
                Fill In Missing Details
              </h3>
              {isAuditingCovers && (
                <span
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-mono bg-primary/10 text-primary"
                  data-testid="auditing-placeholder-covers-badge"
                >
                  <Loader2
                    className="w-3 h-3 animate-spin"
                    aria-hidden="true"
                  />
                  Checking covers…
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-on-surface-variant font-sans mt-1 max-w-[68ch] text-pretty">
              Choose which details to look up—fill every book missing them in
              one tap, or select individual books below.
            </p>
          </div>

          {!liveEnrichment.isRunning && selectedBooksCount === 0 && (
            <div className="flex items-center w-full sm:w-auto shrink-0">
              {isTargetBlockedByAiPlan ? (
                <span
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] [@media(pointer:coarse)]:min-h-[44px] rounded-lg text-xs font-sans font-medium bg-surface-container text-on-surface-variant border border-outline-variant/50 whitespace-nowrap"
                  title="Requires an active AI Plan"
                >
                  <Sparkles
                    className="w-3.5 h-3.5 text-on-surface-variant/70"
                    aria-hidden="true"
                  />
                  Requires AI Plan
                </span>
              ) : booksMissingSelectedKinds.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={!isOnline}
                  title={!isOnline ? 'Unavailable while offline' : undefined}
                  onClick={() => void handleFillAllMissingForSelectedKinds()}
                  data-testid="shelf-care-fill-missing-btn"
                  className="gap-2 w-full sm:w-auto min-h-[42px] sm:min-h-[38px] [@media(pointer:coarse)]:min-h-[44px] px-4 cursor-pointer"
                >
                  <Play
                    className="w-3.5 h-3.5 fill-current"
                    aria-hidden="true"
                  />
                  <span className="tabular-nums">
                    Fill {booksMissingSelectedKinds.length} Missing{' '}
                    {booksMissingSelectedKinds.length === 1 ? 'Book' : 'Books'}
                  </span>
                </Button>
              ) : books.length > 0 ? (
                <span className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg text-xs font-sans font-medium bg-success/10 text-success border border-success/25 whitespace-nowrap">
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  Selected details complete
                </span>
              ) : null}
            </div>
          )}
        </div>

        {/* Always-Visible Detail Coverage Chips (2-col aligned grid on mobile, inline pills on sm+) */}
        <div className="flex flex-col gap-2 pt-3 border-t border-outline-variant/25">
          <div className="flex items-center justify-between sm:justify-start gap-2 flex-wrap">
            <span className="text-xs font-medium text-on-surface-variant whitespace-nowrap mr-1 sr-only sm:not-sr-only">
              Enrich with:
            </span>
            <button
              type="button"
              aria-pressed={allPermittedKindsSelected}
              data-testid="shelf-care-select-all-missing-kinds"
              onClick={handleToggleAllPermittedKinds}
              className={cn(
                'w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[38px] sm:min-h-[32px] [@media(pointer:coarse)]:min-h-[44px] rounded-lg border text-xs font-sans font-semibold transition-colors cursor-pointer select-none',
                allPermittedKindsSelected
                  ? 'bg-primary text-on-primary border-primary'
                  : 'bg-surface text-on-surface border-outline-variant/60 hover:bg-surface-container',
              )}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>All Missing</span>
            </button>
          </div>

          <div
            role="group"
            aria-label="Book details to fill in"
            className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-1.5"
          >
            {ENRICHMENT_DESCRIPTORS.map(descriptor => {
              const kind = descriptor.statusKey;
              const blocked = !hasAiPlan && descriptor.requiresAiPlan;
              const isSelected = !blocked && selectedKinds.has(kind);
              const missingCount = missingCountByKind[kind] ?? 0;

              return (
                <button
                  key={kind}
                  type="button"
                  disabled={blocked}
                  aria-pressed={isSelected}
                  data-testid={`shelf-care-kind-chip-${kind}`}
                  title={
                    blocked
                      ? `${descriptor.label} requires an AI Plan`
                      : `Source: ${descriptor.providerLabel}`
                  }
                  onClick={() => toggleKind(kind)}
                  className={cn(
                    'inline-flex items-center justify-between sm:justify-start gap-1.5 px-2.5 py-1.5 min-h-[38px] sm:min-h-[32px] [@media(pointer:coarse)]:min-h-[44px] rounded-lg border text-xs font-sans transition-colors select-none min-w-0',
                    blocked
                      ? 'bg-surface-container/60 text-on-surface-variant/55 border-outline-variant/35 cursor-not-allowed'
                      : isSelected
                        ? 'bg-primary/12 text-primary border-primary/45 font-semibold cursor-pointer'
                        : 'bg-surface text-on-surface-variant border-outline-variant/60 hover:text-on-surface hover:bg-surface-container cursor-pointer',
                  )}
                >
                  <span className="truncate">{descriptor.label}</span>
                  {blocked ? (
                    <span className="px-1 py-0.2 rounded text-[10px] font-mono bg-surface-container text-on-surface-variant/75 shrink-0">
                      AI
                    </span>
                  ) : books.length > 0 && missingCount === 0 ? (
                    <Check
                      className="w-3 h-3 text-success shrink-0"
                      aria-hidden="true"
                    />
                  ) : missingCount > 0 ? (
                    <span
                      className={cn(
                        'px-1.5 py-0.2 rounded text-[10px] font-mono tabular-nums shrink-0',
                        isSelected
                          ? 'bg-primary/15 text-primary'
                          : 'bg-surface-container text-on-surface-variant',
                      )}
                    >
                      {missingCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {willAutoFetchSummariesFirst && (
            <p className="text-xs font-sans text-on-surface-variant text-pretty">
              Books missing summaries will look those up first so places, eras,
              genres, and themes stay accurate.
            </p>
          )}
        </div>
      </div>

      {/* Live Multi-Step Progress Card */}
      {liveEnrichment.isVisible && (
        <EnrichmentStatusCard
          variant="workspace"
          state={liveEnrichment}
          libraryId={libraryId}
          canEdit
          onCancel={() => void liveEnrichment.cancelEnrichment()}
          onDismiss={liveEnrichment.dismissBanner}
        />
      )}

      {/* Filter Bar + 4-State Visual Key */}
      <div className="px-4 sm:px-6 py-3 bg-surface border-b border-outline-variant/25 flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-2 w-full md:w-auto md:order-2">
          <label
            htmlFor="shelf-care-filter-missing"
            className="text-xs font-medium text-on-surface-variant whitespace-nowrap shrink-0"
          >
            Show:
          </label>
          <Select
            value={filterMissing}
            onValueChange={val => {
              const typedVal = val as ShelfCareFilterValue;
              setFilterMissing(typedVal);
              setSelectedBookIds(new Set());
              if (
                typedVal !== 'all' &&
                typedVal !== 'selected_missing' &&
                typedVal !== 'needs_retry' &&
                (hasAiPlan || !requiresAiPlanForEnrichment(typedVal))
              ) {
                setSelectedKinds(new Set([typedVal]));
              }
            }}
          >
            <SelectTrigger
              id="shelf-care-filter-missing"
              className="bg-surface text-xs sm:text-sm border-outline-variant/50 rounded-lg px-3 py-1.5 text-on-surface min-h-[38px] [@media(pointer:coarse)]:min-h-[44px] flex-1 md:w-[220px]"
            >
              <SelectValue placeholder="All Books" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Books ({books.length})</SelectItem>
              <SelectItem value="selected_missing">
                Missing Selected ({booksMissingSelectedKinds.length})
              </SelectItem>
              {booksNeedingRetry.length > 0 && (
                <SelectItem value="needs_retry">
                  Needs Retry ({booksNeedingRetry.length})
                </SelectItem>
              )}
              {ENRICHMENT_DESCRIPTORS.map(descriptor => (
                <SelectItem key={descriptor.key} value={descriptor.key}>
                  Missing {descriptor.label} (
                  {missingCountByKind[descriptor.statusKey] ?? 0})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div
          aria-label="Detail status key"
          className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] sm:text-xs font-sans text-on-surface-variant md:order-1"
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-success shrink-0" />
            <span>Filled</span>
          </span>
          <span
            className="inline-flex items-center gap-1.5"
            title="Already checked—for example, a standalone book without a series or a title not set in a historical era"
          >
            <span className="inline-flex items-center justify-center w-3.5 h-3.5 sm:w-4 sm:h-4 rounded-full bg-surface-container text-on-surface-variant border border-outline-variant/55 shrink-0">
              <Check className="w-2.5 h-2.5" aria-hidden="true" />
            </span>
            <span>Checked (none applies)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full border border-outline-variant bg-surface shrink-0" />
            <span>Missing</span>
          </span>
          {booksNeedingRetry.length > 0 && (
            <span className="inline-flex items-center gap-1 text-error font-medium">
              <AlertCircle
                className="w-3.5 h-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>Needs retry ({booksNeedingRetry.length})</span>
            </span>
          )}
        </div>
      </div>

      {/* Safe-Area-Aware Compact Floating Selection Action Bar */}
      <div
        className={cn(
          'fixed bottom-[max(1rem,env(safe-area-inset-bottom,0px))] left-3 right-3 sm:left-4 sm:right-4 lg:left-1/2 lg:-translate-x-1/2 lg:max-w-[760px] z-50 rounded-2xl bg-surface-container-highest shadow-2xl border border-outline/20 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 transition-all duration-300',
          showActionBar
            ? 'opacity-100 translate-y-0'
            : 'opacity-0 translate-y-8 pointer-events-none hidden',
        )}
      >
        <div className="flex flex-wrap items-center justify-between sm:justify-start gap-x-3 gap-y-1.5">
          <div className="flex items-center gap-2.5">
            <span className="font-semibold text-primary text-sm font-sans whitespace-nowrap tabular-nums">
              {selectedBooksCount} {selectedBooksCount === 1 ? 'book' : 'books'}{' '}
              selected
            </span>
            <button
              type="button"
              onClick={() => setSelectedBookIds(new Set())}
              className="inline-flex items-center gap-1 px-2 min-h-[32px] [@media(pointer:coarse)]:min-h-[38px] rounded-md text-xs font-sans text-on-surface-variant hover:text-on-surface hover:bg-surface-container cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear</span>
            </button>
          </div>
          <label
            htmlFor="overwrite"
            className="text-xs sm:text-sm text-on-surface-variant font-sans cursor-pointer select-none inline-flex items-center gap-2 min-h-[32px] [@media(pointer:coarse)]:min-h-[38px]"
          >
            <Checkbox
              id="overwrite"
              checked={overwrite}
              onCheckedChange={v => setOverwrite(Boolean(v))}
            />
            Replace existing
          </label>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
          {isTargetBlockedByAiPlan ? (
            <span
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] [@media(pointer:coarse)]:min-h-[44px] rounded-lg text-xs font-sans font-medium bg-surface-container text-on-surface-variant border border-outline-variant/50 whitespace-nowrap"
              title="Requires an active AI Plan"
            >
              <Sparkles
                className="w-3.5 h-3.5 text-on-surface-variant/70"
                aria-hidden="true"
              />
              Requires AI Plan
            </span>
          ) : (
            <Button
              type="button"
              disabled={!isOnline}
              onClick={() => void handleStartSelectedBooks()}
              size="sm"
              data-testid="shelf-care-start-enrichment-btn"
              className="gap-2 w-full sm:w-auto min-h-[42px] sm:min-h-[36px] [@media(pointer:coarse)]:min-h-[44px] flex-shrink-0 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" aria-hidden="true" />
              <span>
                Start ({activeKindsList.length}{' '}
                {activeKindsList.length === 1 ? 'detail' : 'details'})
              </span>
            </Button>
          )}
        </div>
      </div>

      {/* Responsive Book View: Stacked Mobile Cards (<768px) vs Sticky-Column Desktop Matrix (>=768px) */}
      {isCompactViewport ? (
        <div
          data-testid="shelf-care-mobile-book-list"
          className="bg-surface rounded-b-xl overflow-hidden flex flex-col"
        >
          {filteredBooks.length > 0 && (
            <div className="px-4 py-2 bg-surface-container-lowest border-b border-outline-variant/25 flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2.5 min-h-[38px] [@media(pointer:coarse)]:min-h-[44px] cursor-pointer select-none text-xs font-sans font-medium text-on-surface">
                <Checkbox
                  checked={selectAllState}
                  onCheckedChange={toggleSelectAll}
                  aria-label="Select all shown books"
                />
                <span className="tabular-nums">
                  Select all ({filteredBooks.length})
                </span>
              </label>
              <span className="text-[11px] font-sans text-on-surface-variant tabular-nums">
                {selectedBooksCount > 0
                  ? `${selectedBooksCount} selected`
                  : 'Tap book to select'}
              </span>
            </div>
          )}

          {filteredBooks.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm font-sans text-on-surface-variant">
              {emptyMessage}
            </div>
          ) : filteredBooks.length > MOBILE_VIRTUALIZATION_THRESHOLD ? (
            <Virtuoso
              data={filteredBooks}
              style={{height: 520}}
              itemContent={(_index, book) => (
                <div className="border-b border-outline-variant/25">
                  <MobileBookEnrichmentRow
                    book={book}
                    libraryId={libraryId}
                    isSelected={selectedBookIds.has(book.id)}
                    selectedKinds={selectedKinds}
                    showLiveStatus={showLiveStatusColumn}
                    onToggleSelect={toggleSelect}
                  />
                </div>
              )}
            />
          ) : (
            <div className="max-h-[540px] overflow-y-auto divide-y divide-outline-variant/25">
              {filteredBooks.map(book => (
                <MobileBookEnrichmentRow
                  key={book.id}
                  book={book}
                  libraryId={libraryId}
                  isSelected={selectedBookIds.has(book.id)}
                  selectedKinds={selectedKinds}
                  showLiveStatus={showLiveStatusColumn}
                  onToggleSelect={toggleSelect}
                />
              ))}
            </div>
          )}

          <div className="px-4 py-2.5 bg-surface-container-lowest border-t border-outline-variant/20 flex items-center justify-between text-xs text-on-surface-variant select-none">
            <span className="font-medium text-on-surface tabular-nums">
              {filteredBooks.length}{' '}
              {filteredBooks.length === 1 ? 'book' : 'books'} shown
            </span>
            <span className="text-[11px] text-on-surface-variant">
              Use Fill Missing above for 1-tap updates
            </span>
          </div>
        </div>
      ) : (
        <div className="relative bg-surface rounded-b-xl overflow-hidden">
          <div
            tabIndex={0}
            role="region"
            aria-label="Book details matrix"
            className="max-h-[500px] overflow-y-auto overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
          >
            <DataTable<Book>
              data={filteredBooks}
              columns={columns}
              keyExtractor={b => b.id}
              onRowClick={book => toggleSelect(book.id)}
              tableClassName="table-fixed w-full min-w-[1160px]"
              rowClassName={item =>
                `transition-colors ${selectedBookIds.has(item.id) ? 'bg-primary/5' : 'bg-surface hover:bg-surface-container-lowest/50'}`
              }
              emptyPlaceholder={emptyMessage}
              useWindowScroll={false}
              style={{
                height: Math.min(
                  500,
                  Math.max(220, filteredBooks.length * 52 + 50),
                ),
              }}
            />
          </div>
          <div className="px-4 py-2.5 bg-surface-container-lowest border-t border-outline-variant/20 flex items-center justify-between text-xs text-on-surface-variant select-none">
            <span className="font-medium text-on-surface tabular-nums">
              {filteredBooks.length}{' '}
              {filteredBooks.length === 1 ? 'book' : 'books'} shown
              {selectedBookIds.size > 0 &&
                ` (${selectedBookIds.size} selected)`}
            </span>
            <span className="text-[11px] text-on-surface-variant">
              Click any book row to select it, or use Fill Missing above
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
