import {useEffect, useMemo, useState} from 'react';
import {Link, useParams, useSearchParams} from 'react-router-dom';
import {Check, Plus, RefreshCw, ScanBarcode, Trash2, X} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from '../components/ui/button';
import {Checkbox} from '../components/ui/checkbox';
import {InlineNoticeBanner} from '../components/ui/inline-notice-banner';
import {SearchInput} from '../components/ui/search-input';
import {SegmentedControl} from '../components/ui/segmented-control';
import {
  FallenBookendIllustration,
  MagnifyingBookmarkIllustration,
  StagingTrayIllustration,
} from '../components/ui/empty-state-illustrations';
import {BackToLibrary} from '../components/layout/BackToLibrary';
import {WorkbenchFormSkeleton} from '../components/book/LibrarySkeletons';
import {useLibraryData} from '../hooks/useLibraryData';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {
  commitBookUpsertDelta,
  setLibraryPendingStagedCountInCaches,
} from '../lib/reading-status-cache';
import {preloadRouteChunk} from '../lib/routePreload';
import {getTabPanelAriaProps} from '../lib/tablistA11y';
import {trpc, trpcVanilla} from '../lib/trpc';
import {toTitleCase} from '../lib/utils';
import {useAuth} from '../stores/authStore';
import {enrichmentLiveStore} from '../stores/enrichmentLiveStore';
import type {
  BookDetails,
  StageBookInputItem,
  StagedBookEditableFields,
  StoredStagedBookDoc,
} from '../types';
import {EditStagedBookDialog} from './staging/EditStagedBookDialog';
import {QuickStageDialog} from './staging/QuickStageDialog';
import {StagedBookCard} from './staging/StagedBookCard';

export type StagingFilterTab = 'pending' | 'duplicates' | 'resolved';

const STAGING_TAB_PREFIX = 'staging-filter';

interface CachedStagedListData {
  stagedBooks: StoredStagedBookDoc[];
  counts: {
    pending: number;
    duplicates: number;
    approved: number;
    rejected: number;
  };
  pendingStagedCount: number;
  nextPageToken?: string;
}

function buildListSnapshot(
  stagedBooks: StoredStagedBookDoc[],
): CachedStagedListData {
  let pending = 0;
  let duplicates = 0;
  let approved = 0;
  let rejected = 0;

  for (const item of stagedBooks) {
    if (item.status === 'pending') {
      pending += 1;
      if (item.duplicateMatch) {
        duplicates += 1;
      }
    } else if (item.status === 'approved') {
      approved += 1;
    } else if (item.status === 'rejected') {
      rejected += 1;
    }
  }

  return {
    stagedBooks,
    counts: {pending, duplicates, approved, rejected},
    pendingStagedCount: pending,
  };
}

function parseTabParam(raw: string | null): StagingFilterTab {
  if (raw === 'duplicates' || raw === 'resolved') {
    return raw;
  }
  return 'pending';
}

export function StagingView() {
  const {id: libraryId} = useParams<{id: string}>();
  const [searchParams, setSearchParams] = useSearchParams();
  const {user} = useAuth();
  const isOnline = useOnlineStatus();
  const utils = trpc.useUtils();

  const activeTab = parseTabParam(searchParams.get('tab'));
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [editingItem, setEditingItem] = useState<StoredStagedBookDoc | null>(
    null,
  );
  const [isQuickStageOpen, setIsQuickStageOpen] = useState(false);
  const [isMutating, setIsMutating] = useState(false);

  const {library, books} = useLibraryData(libraryId, user?.uid);

  const stagedQuery = trpc.stagedBooks.list.useQuery(
    {libraryId: libraryId || '', status: 'all'},
    {enabled: Boolean(libraryId)},
  );

  // Sync authoritative pendingStagedCount into library & entity caches whenever list resolves
  useEffect(() => {
    if (
      libraryId &&
      stagedQuery.data &&
      typeof stagedQuery.data.pendingStagedCount === 'number'
    ) {
      setLibraryPendingStagedCountInCaches(
        utils,
        libraryId,
        stagedQuery.data.pendingStagedCount,
      );
    }
  }, [libraryId, stagedQuery.data, utils]);

  const allItems = useMemo(
    () => stagedQuery.data?.stagedBooks ?? [],
    [stagedQuery.data?.stagedBooks],
  );

  const counts = useMemo(() => {
    if (stagedQuery.data?.counts) {
      return stagedQuery.data.counts;
    }
    return buildListSnapshot(allItems).counts;
  }, [allItems, stagedQuery.data?.counts]);

  const resolvedCount = counts.approved + counts.rejected;

  const filteredItems = useMemo(() => {
    const tabFiltered = allItems.filter(item => {
      if (activeTab === 'pending') {
        return item.status === 'pending';
      }
      if (activeTab === 'duplicates') {
        return item.status === 'pending' && Boolean(item.duplicateMatch);
      }
      return item.status === 'approved' || item.status === 'rejected';
    });

    const sorted = [...tabFiltered].sort((a, b) => {
      const aKey =
        activeTab === 'resolved'
          ? a.resolvedAt || a.updatedAt
          : a.createdAt || a.updatedAt;
      const bKey =
        activeTab === 'resolved'
          ? b.resolvedAt || b.updatedAt
          : b.createdAt || b.updatedAt;
      return bKey.localeCompare(aKey);
    });

    const needle = searchQuery.trim().toLowerCase();
    if (!needle) {
      return sorted;
    }

    return sorted.filter(item => {
      const haystack = [
        item.title,
        item.author,
        item.isbn,
        item.cleanIsbn,
        item.primaryGenre,
        item.series,
        item.sourceLabel,
        item.stagedByName,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [activeTab, allItems, searchQuery]);

  const visiblePendingIds = useMemo(
    () =>
      filteredItems
        .filter(item => item.status === 'pending')
        .map(item => item.id),
    [filteredItems],
  );

  // Prune selections that are no longer pending
  useEffect(() => {
    const pendingSet = new Set(
      allItems.filter(i => i.status === 'pending').map(i => i.id),
    );
    setSelectedIds(prev => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (pendingSet.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [allItems]);

  const existingBookDetails = useMemo<BookDetails[]>(
    () =>
      books.map(b => ({
        title: b.title,
        author: b.author,
        isbn: b.isbn || '',
        coverUrl: b.coverUrl || '',
        publishedDate: b.publishedDate || '',
        pageCount: b.pageCount,
        primaryGenre: b.primaryGenre,
        subgenres: b.subgenres,
        series: b.series || '',
        synopsis: b.synopsis || '',
        authorBio: b.authorBio || '',
        format: b.format,
      })),
    [books],
  );

  const handleSetTab = (nextTab: StagingFilterTab) => {
    const next = new URLSearchParams(searchParams);
    if (nextTab === 'pending') {
      next.delete('tab');
    } else {
      next.set('tab', nextTab);
    }
    setSearchParams(next, {replace: true});
  };

  const commitStagedListTransform = (
    updater: (prev: StoredStagedBookDoc[]) => StoredStagedBookDoc[],
    authoritativePendingCount?: number,
  ) => {
    if (!libraryId) {
      return;
    }
    let computedPending = authoritativePendingCount;
    utils.stagedBooks.list.setData({libraryId, status: 'all'}, old => {
      const nextItems = updater(old?.stagedBooks ?? []);
      const snap = buildListSnapshot(nextItems);
      if (computedPending === undefined) {
        computedPending = snap.pendingStagedCount;
      }
      return {
        ...snap,
        ...(old?.nextPageToken ? {nextPageToken: old.nextPageToken} : {}),
        pendingStagedCount: computedPending,
      };
    });
    if (typeof computedPending === 'number') {
      setLibraryPendingStagedCountInCaches(utils, libraryId, computedPending);
    }
  };

  const handleToggleSelect = (id: string, nextSelected: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (nextSelected) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };

  const allVisibleSelected =
    visiblePendingIds.length > 0 &&
    visiblePendingIds.every(id => selectedIds.has(id));

  const handleToggleSelectAllVisible = (checked: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (checked) {
        for (const id of visiblePendingIds) {
          next.add(id);
        }
      } else {
        for (const id of visiblePendingIds) {
          next.delete(id);
        }
      }
      return next;
    });
  };

  const handleStageCandidates = async (
    candidates: StageBookInputItem[],
    sourceLabel?: string,
  ) => {
    if (!libraryId || candidates.length === 0) {
      return;
    }
    setIsMutating(true);
    try {
      const res = await trpcVanilla.stagedBooks.batchCreate.mutate({
        libraryId,
        books: candidates,
        source: 'ui',
        ...(sourceLabel ? {sourceLabel} : {}),
        autoEnrich: true,
      });

      commitStagedListTransform(prev => {
        const byId = new Map(prev.map(item => [item.id, item]));
        for (const doc of res.stagedBooks) {
          byId.set(doc.id, doc);
        }
        return Array.from(byId.values());
      }, res.pendingStagedCount);

      if (activeTab === 'resolved') {
        handleSetTab('pending');
      }

      if (res.stagedBooks.length === 1) {
        toast.success(`Staged "${res.stagedBooks[0].title}" for review`);
      } else {
        toast.success(`Staged ${res.stagedBooks.length} books for review`);
      }
    } catch (err) {
      console.error('Failed to stage books:', err);
      toast.error('Failed to stage books for review.');
      throw err;
    } finally {
      setIsMutating(false);
    }
  };

  const handleSaveDraft = async (
    stagedBookId: string,
    updates: StagedBookEditableFields,
  ) => {
    if (!libraryId) {
      return;
    }
    setIsMutating(true);
    try {
      const res = await trpcVanilla.stagedBooks.batchUpdate.mutate({
        libraryId,
        items: [{stagedBookId, updates}],
      });
      const updatedDoc = res.stagedBooks.find(doc => doc.id === stagedBookId);
      if (updatedDoc) {
        commitStagedListTransform(
          prev =>
            prev.map(item => (item.id === stagedBookId ? updatedDoc : item)),
          res.pendingStagedCount,
        );
      }
      setEditingItem(null);
      toast.success('Updated staged draft');
    } catch (err) {
      console.error('Failed to update staged book:', err);
      toast.error('Failed to update staged draft.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleApproveIds = async (
    ids: string[],
    overridesById?: Record<string, StagedBookEditableFields>,
  ) => {
    if (!libraryId || ids.length === 0) {
      return;
    }
    setIsMutating(true);
    try {
      const res = await trpcVanilla.stagedBooks.batchApprove.mutate({
        libraryId,
        stagedBookIds: ids,
        ...(overridesById ? {overridesById} : {}),
      });

      for (const book of res.promotedBooks) {
        commitBookUpsertDelta(utils, {
          libraryId,
          book,
          libraryName: library?.name,
          bookCountDelta: 1,
        });
      }
      if (res.promotedBooks.length > 0) {
        enrichmentLiveStore.notifyServerStartedJob(libraryId);
      }

      const approvedSet = new Set(res.approvedIds);
      const promotedById = new Map<string, string>();
      res.approvedIds.forEach((stagedId, index) => {
        const promoted = res.promotedBooks[index];
        if (promoted?.id) {
          promotedById.set(stagedId, promoted.id);
        }
      });
      const nowIso = new Date().toISOString();

      commitStagedListTransform(
        prev =>
          prev.map(item => {
            if (!approvedSet.has(item.id)) {
              return item;
            }
            const override = overridesById?.[item.id];
            return {
              ...item,
              ...(override
                ? {
                    title: override.title || item.title,
                    author: override.author || item.author,
                    isbn: override.isbn ?? item.isbn,
                    publishedDate: override.publishedDate ?? item.publishedDate,
                    pageCount:
                      override.pageCount === null
                        ? undefined
                        : (override.pageCount ?? item.pageCount),
                    primaryGenre:
                      override.primaryGenre !== undefined
                        ? override.primaryGenre
                        : item.primaryGenre,
                    series:
                      override.series !== undefined
                        ? override.series
                        : item.series,
                    format: override.format ?? item.format,
                    targetReadingStatus:
                      override.targetReadingStatus ?? item.targetReadingStatus,
                    coverUrl: override.coverUrl || item.coverUrl,
                    sourceLabel:
                      override.sourceLabel === null
                        ? undefined
                        : (override.sourceLabel ?? item.sourceLabel),
                    synopsis:
                      override.synopsis !== undefined
                        ? override.synopsis
                        : item.synopsis,
                  }
                : {}),
              status: 'approved',
              resolvedAt: nowIso,
              updatedAt: nowIso,
              duplicateMatch: null,
              promotedBookId: promotedById.get(item.id) ?? item.promotedBookId,
            };
          }),
        res.pendingStagedCount,
      );

      setSelectedIds(prev => {
        const next = new Set(prev);
        for (const id of res.approvedIds) {
          next.delete(id);
        }
        return next;
      });
      setEditingItem(null);

      if (res.promotedBooks.length === 1) {
        toast.success(
          `Approved "${res.promotedBooks[0].title}" onto your shelf`,
        );
      } else {
        toast.success(
          `Approved ${res.approvedIds.length} books onto your shelf`,
        );
      }
    } catch (err) {
      console.error('Failed to approve staged books:', err);
      toast.error('Failed to approve staged books.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleRejectIds = async (ids: string[]) => {
    if (!libraryId || ids.length === 0) {
      return;
    }
    setIsMutating(true);
    try {
      const res = await trpcVanilla.stagedBooks.batchUpdate.mutate({
        libraryId,
        items: ids.map(stagedBookId => ({
          stagedBookId,
          status: 'rejected' as const,
        })),
      });

      const updatedById = new Map(res.stagedBooks.map(doc => [doc.id, doc]));
      const rejectedSet = new Set(
        res.stagedBooks
          .filter(doc => doc.status === 'rejected')
          .map(doc => doc.id),
      );
      if (rejectedSet.size === 0) {
        for (const id of ids) {
          rejectedSet.add(id);
        }
      }
      const nowIso = new Date().toISOString();

      commitStagedListTransform(
        prev =>
          prev.map(item => {
            const serverDoc = updatedById.get(item.id);
            if (serverDoc) {
              return serverDoc;
            }
            return rejectedSet.has(item.id)
              ? {
                  ...item,
                  status: 'rejected',
                  resolvedAt: nowIso,
                  updatedAt: nowIso,
                }
              : item;
          }),
        res.pendingStagedCount,
      );

      setSelectedIds(prev => {
        const next = new Set(prev);
        for (const id of rejectedSet) {
          next.delete(id);
        }
        return next;
      });

      toast.success(
        rejectedSet.size === 1
          ? 'Dismissed staged draft'
          : `Dismissed ${rejectedSet.size} staged drafts`,
      );
    } catch (err) {
      console.error('Failed to reject staged books:', err);
      toast.error('Failed to dismiss staged drafts.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleRestoreId = async (id: string) => {
    if (!libraryId) {
      return;
    }
    setIsMutating(true);
    try {
      const res = await trpcVanilla.stagedBooks.batchUpdate.mutate({
        libraryId,
        items: [{stagedBookId: id, status: 'pending'}],
      });

      const updatedDoc = res.stagedBooks.find(doc => doc.id === id);
      const nowIso = new Date().toISOString();

      commitStagedListTransform(
        prev =>
          prev.map(item => {
            if (item.id !== id) {
              return item;
            }
            if (updatedDoc) {
              return updatedDoc;
            }
            return {
              ...item,
              status: 'pending',
              resolvedAt: undefined,
              resolvedByUid: undefined,
              updatedAt: nowIso,
            };
          }),
        res.pendingStagedCount,
      );

      toast.success('Restored draft to review queue');
    } catch (err) {
      console.error('Failed to restore staged book:', err);
      toast.error('Failed to restore draft.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleClearResolved = async () => {
    if (!libraryId || resolvedCount === 0) {
      return;
    }
    setIsMutating(true);
    try {
      const res = await trpcVanilla.stagedBooks.purge.mutate({libraryId});
      commitStagedListTransform(
        prev => prev.filter(item => item.status === 'pending'),
        res.pendingStagedCount,
      );
      toast.success(
        `Cleared ${res.purgedCount} resolved ${res.purgedCount === 1 ? 'item' : 'items'}`,
      );
    } catch (err) {
      console.error('Failed to clear resolved staged books:', err);
      toast.error('Failed to clear resolved history.');
    } finally {
      setIsMutating(false);
    }
  };

  if (stagedQuery.isLoading && !stagedQuery.data) {
    return (
      <WorkbenchFormSkeleton
        variant="staging"
        isWarm={Boolean(library)}
        cachedLibrary={library}
        cachedBooks={books}
        currentUserId={user?.uid}
      />
    );
  }

  if (stagedQuery.isError && !stagedQuery.data) {
    return (
      <div className="layout-page-content flex items-center justify-center min-h-[60vh]">
        <div
          role="alert"
          className="py-12 px-6 bg-surface-container-low rounded-xl border border-error/30 text-center max-w-lg w-full"
        >
          <div className="flex items-center justify-center mx-auto mb-3 text-on-surface">
            <FallenBookendIllustration className="w-24 h-16" />
          </div>
          <h2 className="font-display text-xl font-semibold text-on-surface mb-2">
            Unable to Load Staging Queue
          </h2>
          <p className="font-sans text-sm text-on-surface-variant leading-relaxed mb-6">
            {stagedQuery.error?.message ||
              'We could not fetch staged drafts for this library right now.'}
          </p>
          <div className="flex items-center justify-center gap-3">
            <BackToLibrary libraryId={libraryId} />
            <Button
              type="button"
              onClick={() => void stagedQuery.refetch()}
              className="rounded-lg font-sans font-semibold whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-4 h-4 mr-1.5" />
              <span>Retry</span>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const filterTabs: Array<{
    id: StagingFilterTab;
    label: string;
    count: number;
  }> = [
    {id: 'pending', label: 'Needs Review', count: counts.pending},
    {id: 'duplicates', label: 'Possible Duplicates', count: counts.duplicates},
    {id: 'resolved', label: 'Recently Resolved', count: resolvedCount},
  ];

  return (
    <div className="layout-page-content space-y-6 pb-20">
      {/* Header */}
      <div className="layout-header flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div className="space-y-1">
          <BackToLibrary
            libraryId={libraryId}
            label={
              library?.name
                ? `Back to ${toTitleCase(library.name)}`
                : 'Back to Library'
            }
            className="mb-1.5"
          />
          <h1 className="layout-header-title">Staging Queue</h1>
          <p className="layout-header-subtitle max-w-2xl">
            Review suggested and draft books, inspect duplicate warnings, and
            approve editions onto your live shelves when they&apos;re ready.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {libraryId && (
            <Link
              to={`/library/${encodeURIComponent(libraryId)}/add?destination=staging`}
              onMouseEnter={() => preloadRouteChunk('addBook')}
              onFocus={() => preloadRouteChunk('addBook')}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-outline-variant/60 bg-surface text-xs font-sans font-semibold text-on-surface hover:bg-surface-container-low transition-colors whitespace-nowrap shrink-0"
              data-testid="staging-open-scan-tools-link"
            >
              <ScanBarcode className="w-3.5 h-3.5 text-primary" />
              <span>Scan, Photo &amp; CSV</span>
            </Link>
          )}

          <Button
            type="button"
            disabled={!isOnline}
            onClick={() => isOnline && setIsQuickStageOpen(true)}
            data-testid="open-quick-stage-btn"
            className="h-9 px-4 rounded-lg text-xs font-sans font-semibold whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5 mr-1.5 stroke-[2.5]" />
            <span>Stage Books</span>
          </Button>
        </div>
      </div>

      {!isOnline && (
        <InlineNoticeBanner variant="offline">
          You&apos;re offline. Approving, editing, or staging books requires an
          internet connection.
        </InlineNoticeBanner>
      )}

      {/* Coordinated Filter & Search Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-1 border-b border-outline-variant/50">
        <SegmentedControl<StagingFilterTab>
          ariaLabel="Staging queue filters"
          tabPrefix={STAGING_TAB_PREFIX}
          layoutId="staging-filter-tab-pill"
          value={activeTab}
          onChange={handleSetTab}
          className="self-start"
          options={filterTabs.map(tab => ({
            value: tab.id,
            label: tab.label,
            testId: `staging-tab-${tab.id}`,
            badge: (
              <span className="font-mono tabular-nums text-[11px] text-on-surface-variant">
                {tab.count}
              </span>
            ),
          }))}
        />

        <div className="flex items-center gap-2.5 w-full lg:w-auto">
          <SearchInput
            containerClassName="flex-1 lg:w-72"
            inputClassName="h-9 text-xs bg-surface"
            value={searchQuery}
            onValueChange={setSearchQuery}
            placeholder="Search title, author, ISBN, or note..."
            aria-label="Search staged books"
            data-testid="staging-search-input"
          />

          {activeTab === 'resolved' && resolvedCount > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!isOnline || isMutating}
              onClick={() => void handleClearResolved()}
              data-testid="clear-resolved-staging-btn"
              className="h-9 px-3 rounded-lg text-xs font-sans font-semibold whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5 mr-1.5" />
              <span>Clear History</span>
            </Button>
          )}
        </div>
      </div>

      {/* Batch Selection Header Row for Pending Views */}
      {activeTab !== 'resolved' && visiblePendingIds.length > 0 && (
        <div className="flex items-center justify-between gap-3 px-1 text-xs font-sans text-on-surface-variant">
          <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
            <Checkbox
              checked={allVisibleSelected}
              disabled={!isOnline || isMutating}
              onCheckedChange={checked =>
                handleToggleSelectAllVisible(checked === true)
              }
              aria-label="Select all visible staged books"
              data-testid="staging-select-all"
            />
            <span>
              Select all{' '}
              <span className="font-mono tabular-nums font-semibold text-on-surface">
                {visiblePendingIds.length}
              </span>{' '}
              {visiblePendingIds.length === 1 ? 'draft' : 'drafts'} shown
            </span>
          </label>

          {selectedIds.size > 0 && (
            <span className="font-mono tabular-nums text-on-surface font-medium">
              {selectedIds.size} selected
            </span>
          )}
        </div>
      )}

      {/* List or Empty State */}
      <div {...getTabPanelAriaProps(STAGING_TAB_PREFIX, activeTab)}>
        {filteredItems.length === 0 ? (
          <div
            data-testid="staging-empty-state"
            className="bg-surface-container-low rounded-xl border border-outline-variant/50 py-14 px-6 text-center max-w-2xl mx-auto"
          >
            <div className="flex items-center justify-center mx-auto mb-3 text-on-surface">
              {searchQuery.trim() ? (
                <MagnifyingBookmarkIllustration className="w-20 h-16" />
              ) : (
                <StagingTrayIllustration className="w-24 h-18" />
              )}
            </div>

            <h2 className="font-display text-lg sm:text-xl font-semibold text-on-surface mb-1.5">
              {searchQuery.trim()
                ? 'No matching drafts found'
                : activeTab === 'duplicates'
                  ? 'No duplicate warnings waiting'
                  : activeTab === 'resolved'
                    ? 'No recently resolved drafts'
                    : 'Your staging tray is clear'}
            </h2>

            <p className="font-sans text-sm text-on-surface-variant leading-relaxed max-w-md mx-auto mb-6">
              {searchQuery.trim()
                ? `No staged books matched "${searchQuery.trim()}". Try clearing your search filter.`
                : activeTab === 'duplicates'
                  ? 'None of your pending staged books overlap with titles already on your shelf.'
                  : activeTab === 'resolved'
                    ? 'Books you approve onto your shelf or dismiss from staging will appear here for quick reference.'
                    : 'Stage incoming purchases, gift ideas, or reading suggestions here to inspect cover art and check for duplicates before shelving.'}
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3">
              {searchQuery.trim() ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSearchQuery('')}
                  className="rounded-lg text-xs font-sans font-semibold whitespace-nowrap shrink-0"
                >
                  Clear Search
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => isOnline && setIsQuickStageOpen(true)}
                  data-testid="empty-state-stage-books-btn"
                  className="rounded-lg text-xs font-sans font-semibold whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 mr-1.5" />
                  <span>Stage Books</span>
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3" data-testid="staging-items-list">
            {filteredItems.map(item => (
              <StagedBookCard
                key={item.id}
                libraryId={libraryId || ''}
                item={item}
                isSelected={selectedIds.has(item.id)}
                isBusy={isMutating}
                isOnline={isOnline}
                onToggleSelect={handleToggleSelect}
                onEdit={draft => setEditingItem(draft)}
                onApprove={id => void handleApproveIds([id])}
                onReject={id => void handleRejectIds([id])}
                onRestore={id => void handleRestoreId(id)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Compact Sticky Batch Action Bar (strictly single-row, <= 15% mobile viewport height) */}
      {selectedIds.size > 0 && (
        <div
          data-testid="staging-batch-bar"
          className="sticky bottom-3 z-20 mx-auto max-w-3xl rounded-xl border border-outline-variant/70 bg-surface/95 backdrop-blur-md shadow-elevation-1 px-3.5 py-2.5 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-mono tabular-nums text-xs font-semibold text-on-surface whitespace-nowrap">
              {selectedIds.size} selected
            </span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              disabled={isMutating}
              className="text-xs font-sans font-medium text-on-surface-variant hover:text-on-surface underline-offset-2 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Clear
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!isOnline || isMutating}
              onClick={() => void handleRejectIds(Array.from(selectedIds))}
              data-testid="batch-reject-staged-btn"
              className="h-8 px-3 rounded-lg text-xs font-sans font-semibold text-on-surface-variant hover:text-error hover:border-error/40 whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5 mr-1" />
              <span>Reject ({selectedIds.size})</span>
            </Button>

            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={!isOnline || isMutating}
              onClick={() => void handleApproveIds(Array.from(selectedIds))}
              data-testid="batch-approve-staged-btn"
              className="h-8 px-3.5 rounded-lg text-xs font-sans font-semibold whitespace-nowrap shrink-0"
            >
              <Check className="w-3.5 h-3.5 mr-1.5" />
              <span>Approve ({selectedIds.size})</span>
            </Button>
          </div>
        </div>
      )}

      {/* Edit Staged Draft Modal */}
      <EditStagedBookDialog
        item={editingItem}
        isOpen={Boolean(editingItem)}
        isSaving={isMutating}
        onClose={() => setEditingItem(null)}
        onSaveDraft={handleSaveDraft}
        onSaveAndApprove={(stagedBookId, updates) =>
          handleApproveIds([stagedBookId], {[stagedBookId]: updates})
        }
      />

      {/* Quick Stage Modal */}
      {libraryId && (
        <QuickStageDialog
          isOpen={isQuickStageOpen}
          onClose={() => setIsQuickStageOpen(false)}
          libraryId={libraryId}
          libraryName={library?.name}
          existingBooks={existingBookDetails}
          onStageCandidates={handleStageCandidates}
        />
      )}
    </div>
  );
}
