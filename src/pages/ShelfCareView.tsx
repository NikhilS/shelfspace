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
    <div className="layout-page-content pb-24 lg:pb-8">
      <div className="layout-header mb-6">
        <div>
          <BackToLibrary libraryId={libraryId} className="mb-2" />
          <h1 className="layout-header-title">Shelf Care</h1>
          <p className="layout-header-subtitle">
            Keep your shelves in great shape—fill in missing book details, merge
            duplicate copies, or reset details to start fresh.
          </p>
        </div>
      </div>

      {!isOnline && (
        <InlineNoticeBanner
          variant="offline"
          testId="shelf-care-offline-notice"
          className="mb-6"
        >
          You&apos;re offline. Finding duplicates, filling in book details, and
          resetting details require an internet connection.
        </InlineNoticeBanner>
      )}

      {/* 3-Tab Curator Workspace Bar */}
      <div className="mb-6 border-b border-outline-variant/30 pb-3">
        <SegmentedControl<ShelfCareTab>
          ariaLabel="Shelf Care Workspace Tabs"
          tabPrefix={SHELF_CARE_TAB_PREFIX}
          layoutId="shelf-care-tab-pill"
          size="md"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            {
              value: 'enrichment',
              label: 'Missing Details',
              icon: <LibraryBig className="w-4 h-4 shrink-0" />,
              testId: 'shelf-care-tab-enrichment',
              badge: (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-mono bg-surface-container-high text-on-surface-variant">
                  {incompleteCount > 0
                    ? `${incompleteCount} incomplete`
                    : 'Complete'}
                </span>
              ),
            },
            {
              value: 'duplicates',
              label: 'Duplicates',
              icon: <Layers className="w-4 h-4 shrink-0" />,
              testId: 'shelf-care-tab-duplicates',
              badge: isCheckingDuplicates ? (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-mono bg-primary/10 text-primary"
                  data-testid="tab-duplicates-scanning"
                >
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Scanning
                </span>
              ) : (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-mono ${
                    duplicates.length > 0
                      ? 'bg-warning/15 text-warning'
                      : 'bg-success/15 text-success'
                  }`}
                >
                  {duplicates.length === 0 && (
                    <CheckCircle2 className="w-3 h-3" />
                  )}
                  {duplicates.length}{' '}
                  {duplicates.length === 1 ? 'group' : 'groups'}
                </span>
              ),
            },
            {
              value: 'maintenance',
              label: 'Reset Details',
              icon: <RotateCcw className="w-4 h-4 shrink-0" />,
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
