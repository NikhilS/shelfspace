import {useMemo} from 'react';
import {useParams, useSearchParams} from 'react-router-dom';
import {m} from 'motion/react';
import {
  LibraryBig,
  Layers,
  RotateCcw,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import {InlineNoticeBanner} from '../components/ui/inline-notice-banner';
import {SegmentedControl} from '../components/ui/segmented-control';
import {ErrorBoundary} from '../components/layout/ErrorBoundary';
import {useShelfCare} from './shelf-care/useShelfCare';
import {DuplicateSection} from './shelf-care/DuplicateSection';
import {ManualEnrichmentSection} from './shelf-care/ManualEnrichmentSection';
import {ResetMetadataSection} from './shelf-care/ResetMetadataSection';
import {PageLoading} from '../components/layout/PageLoading';
import {BackToLibrary} from '../components/layout/BackToLibrary';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {isBookMissingCoreEnrichment} from '../constants/enrichmentDescriptors';
import {getTabPanelAriaProps} from '../lib/tablistA11y';

export type ShelfCareTab = 'enrichment' | 'duplicates' | 'maintenance';

const SHELF_CARE_TAB_PREFIX = 'shelf-care';

export function ShelfCareView() {
  const {id: libraryId} = useParams<{id: string}>();
  const [searchParams, setSearchParams] = useSearchParams();
  const isOnline = useOnlineStatus();
  const {
    loading,
    isCheckingDuplicates,
    isAuditingCovers,
    books,
    duplicates,
    duplicateGroupsWithMeta,
    processingIds,
    handleDelete,
    handleAllowDuplicateGroup,
    handleMergeDuplicates,
  } = useShelfCare(libraryId);

  const rawTab = searchParams.get('tab');
  const activeTab: ShelfCareTab =
    rawTab === 'duplicates' || rawTab === 'enrichment'
      ? rawTab
      : rawTab === 'maintenance' || rawTab === 'reset'
        ? 'maintenance'
        : 'enrichment';

  const setActiveTab = (tab: ShelfCareTab) => {
    setSearchParams(
      prev => {
        const next = new URLSearchParams(prev);
        next.set('tab', tab);
        return next;
      },
      {replace: true},
    );
  };

  const incompleteCount = useMemo(() => {
    if (!books) {
      return 0;
    }
    return books.filter(isBookMissingCoreEnrichment).length;
  }, [books]);

  if (loading) {
    return (
      <PageLoading
        title="Opening Shelf Care..."
        subtitle="Preparing your collection workspace."
      />
    );
  }

  return (
    <div className="layout-page-content pb-[max(6.5rem,calc(5.5rem+env(safe-area-inset-bottom,0px)))] lg:pb-8">
      <div className="layout-header mb-4 sm:mb-6">
        <div>
          <BackToLibrary libraryId={libraryId} className="mb-1.5 sm:mb-2" />
          <h1 className="layout-header-title text-balance">Shelf Care</h1>
          <p className="layout-header-subtitle text-pretty">
            Keep your shelves in great shape—fill in missing book details,
            combine duplicate copies, or reset details to start fresh.
          </p>
        </div>
      </div>

      {!isOnline && (
        <InlineNoticeBanner
          variant="offline"
          testId="shelf-care-offline-notice"
          className="mb-4 sm:mb-6"
        >
          You&apos;re offline. Finding duplicates, filling in book details, and
          resetting details require an internet connection.
        </InlineNoticeBanner>
      )}

      {/* 3-Tab Curator Workspace Bar (fits 360px+ mobile viewports cleanly) */}
      <div className="mb-4 sm:mb-6 border-b border-outline-variant/30 pb-2.5 sm:pb-3">
        <SegmentedControl<ShelfCareTab>
          ariaLabel="Shelf Care Workspace Tabs"
          tabPrefix={SHELF_CARE_TAB_PREFIX}
          layoutId="shelf-care-tab-pill"
          size="md"
          className="w-full sm:w-auto"
          itemClassName="flex-1 sm:flex-initial px-2 sm:px-3.5"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            {
              value: 'enrichment',
              label: 'Missing Details',
              icon: (
                <LibraryBig className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 hidden xs:inline-block sm:inline-block" />
              ),
              testId: 'shelf-care-tab-enrichment',
              badge: (
                <span className="inline-flex items-center px-1.5 sm:px-2 py-0.5 rounded-md text-[11px] sm:text-xs font-mono tabular-nums bg-surface-container-high text-on-surface-variant">
                  {incompleteCount > 0 ? (
                    <>
                      <span>{incompleteCount}</span>
                      <span className="sr-only sm:not-sr-only">
                        {' '}
                        incomplete
                      </span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2
                        className="w-3 h-3 text-success sm:hidden"
                        aria-hidden="true"
                      />
                      <span className="sr-only sm:not-sr-only">Complete</span>
                    </>
                  )}
                </span>
              ),
            },
            {
              value: 'duplicates',
              label: 'Duplicates',
              icon: (
                <Layers className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 hidden sm:inline-block" />
              ),
              testId: 'shelf-care-tab-duplicates',
              badge: isCheckingDuplicates ? (
                <span
                  className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md text-[11px] sm:text-xs font-mono bg-primary/10 text-primary"
                  data-testid="tab-duplicates-scanning"
                >
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span className="sr-only sm:not-sr-only">Scanning</span>
                </span>
              ) : (
                <span
                  className={`inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md text-[11px] sm:text-xs font-mono tabular-nums ${
                    duplicates.length > 0
                      ? 'bg-warning/15 text-warning'
                      : 'bg-success/15 text-success'
                  }`}
                >
                  {duplicates.length === 0 && (
                    <CheckCircle2 className="w-3 h-3" />
                  )}
                  <span>{duplicates.length}</span>
                  <span className="sr-only sm:not-sr-only">
                    {' '}
                    {duplicates.length === 1 ? 'group' : 'groups'}
                  </span>
                </span>
              ),
            },
            {
              value: 'maintenance',
              label: (
                <>
                  <span>Reset</span>
                  <span className="sr-only sm:not-sr-only">&nbsp;Details</span>
                </>
              ),
              icon: (
                <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 hidden sm:inline-block" />
              ),
              testId: 'shelf-care-tab-maintenance',
            },
          ]}
        />
      </div>

      <ErrorBoundary name="Shelf Care View Workspace">
        <m.div
          key={activeTab}
          {...getTabPanelAriaProps(SHELF_CARE_TAB_PREFIX, activeTab)}
          initial={{opacity: 0, y: 6}}
          animate={{opacity: 1, y: 0}}
          transition={{duration: 0.2, ease: 'easeOut'}}
        >
          {activeTab === 'enrichment' && libraryId && (
            <ManualEnrichmentSection
              books={books || []}
              libraryId={libraryId}
              isAuditingCovers={isAuditingCovers}
            />
          )}

          {activeTab === 'duplicates' && (
            <DuplicateSection
              libraryId={libraryId}
              duplicates={duplicates}
              duplicateGroupsWithMeta={duplicateGroupsWithMeta}
              processingIds={processingIds}
              isCheckingDuplicates={isCheckingDuplicates}
              handleAllowDuplicateGroup={handleAllowDuplicateGroup}
              handleDelete={handleDelete}
              handleMergeDuplicates={handleMergeDuplicates}
            />
          )}

          {activeTab === 'maintenance' && libraryId && (
            <ResetMetadataSection libraryId={libraryId} books={books || []} />
          )}
        </m.div>
      </ErrorBoundary>
    </div>
  );
}
