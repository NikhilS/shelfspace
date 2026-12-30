import {Suspense, lazy, useState} from 'react';
import {Loader2} from 'lucide-react';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {useOfflineOutboxStore} from '../../stores/offlineOutboxStore';

const LazyOfflineSyncDialog = lazy(() =>
  import('./OfflineSyncDialog').then(m => ({default: m.OfflineSyncDialog})),
);

export function ConnectivityBanner() {
  const isOnline = useOnlineStatus();
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  const pendingCount = useOfflineOutboxStore(state => state.pendingCount);
  const failedCount = useOfflineOutboxStore(state => state.failedItems.length);
  const isSyncing = useOfflineOutboxStore(state => state.isSyncing);
  const conflictCount = useOfflineOutboxStore(
    state => state.reviewConflicts.length,
  );
  const hasPendingShareTarget = useOfflineOutboxStore(
    state => state.hasPendingShareTarget,
  );

  const attentionCount = failedCount + conflictCount;

  const hasAnyIndicator =
    !isOnline ||
    pendingCount > 0 ||
    isSyncing ||
    attentionCount > 0 ||
    hasPendingShareTarget;

  if (!hasAnyIndicator) {
    return null;
  }

  const isInteractive =
    pendingCount > 0 ||
    isSyncing ||
    attentionCount > 0 ||
    hasPendingShareTarget;

  let label: React.ReactNode;
  let dotClassName: string;
  let titleText = 'Offline — reading from local archive';

  if (attentionCount > 0) {
    dotClassName = failedCount > 0 ? 'bg-error' : 'bg-warning';
    titleText = 'Some offline changes need your attention';
    label = (
      <>
        <span>Sync needs attention</span>
        <span className="font-mono tabular-nums text-[11px] font-semibold text-on-surface">
          ({attentionCount})
        </span>
      </>
    );
  } else if (isOnline && (isSyncing || pendingCount > 0)) {
    dotClassName = 'bg-primary';
    titleText = 'Syncing queued offline changes';
    label = (
      <span className="font-mono tabular-nums">
        Syncing{pendingCount > 0 ? ` ${pendingCount}…` : '…'}
      </span>
    );
  } else if (!isOnline) {
    dotClassName = 'bg-error';
    if (pendingCount > 0) {
      titleText = `${pendingCount} offline ${pendingCount === 1 ? 'change' : 'changes'} queued for sync`;
      label = (
        <>
          <span>Offline</span>
          <span className="text-outline-variant" aria-hidden="true">
            ·
          </span>
          <span className="font-mono tabular-nums text-on-surface">
            {pendingCount} queued
          </span>
        </>
      );
    } else if (hasPendingShareTarget) {
      titleText = 'Offline — 1 shared item saved locally';
      label = (
        <>
          <span>Offline</span>
          <span className="text-outline-variant" aria-hidden="true">
            ·
          </span>
          <span className="font-mono tabular-nums text-on-surface">
            1 share saved
          </span>
        </>
      );
    } else {
      label = <span>Offline</span>;
    }
  } else {
    dotClassName = 'bg-tertiary';
    titleText = 'Shared item ready to open';
    label = <span>Saved share ready</span>;
  }

  return (
    <>
      {isInteractive ? (
        <button
          type="button"
          onClick={() => setIsDialogOpen(true)}
          className="inline-flex items-center gap-1.5 select-none shrink-0 rounded-lg px-2 py-1 -mx-1 hover:bg-surface-container transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          role="status"
          aria-live="polite"
          title={titleText}
          data-testid="connectivity-banner"
        >
          {isOnline &&
          (isSyncing || pendingCount > 0) &&
          attentionCount === 0 ? (
            <Loader2
              className="h-3 w-3 text-primary animate-spin shrink-0"
              aria-hidden="true"
            />
          ) : (
            <span
              className={`h-2 w-2 rounded-full ${dotClassName} shrink-0`}
              aria-hidden="true"
            />
          )}
          <span className="inline-flex items-center gap-1 text-xs font-sans font-medium text-on-surface-variant leading-none">
            {label}
          </span>
        </button>
      ) : (
        <div
          className="inline-flex items-center gap-1.5 select-none shrink-0"
          role="status"
          aria-live="polite"
          title={titleText}
          data-testid="connectivity-banner"
        >
          <span
            className="h-2 w-2 rounded-full bg-error shrink-0"
            aria-hidden="true"
          />
          <span className="text-xs font-sans font-medium text-on-surface-variant leading-none">
            Offline
          </span>
        </div>
      )}

      {isDialogOpen && (
        <Suspense fallback={null}>
          <LazyOfflineSyncDialog
            open={isDialogOpen}
            onOpenChange={setIsDialogOpen}
            isOnline={isOnline}
          />
        </Suspense>
      )}
    </>
  );
}
