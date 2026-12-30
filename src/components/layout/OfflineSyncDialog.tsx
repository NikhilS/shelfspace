import {useState} from 'react';
import {Link, useInRouterContext} from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  Copy,
  RefreshCw,
  Share2,
  Trash2,
} from 'lucide-react';
import {toast} from 'sonner';
import {
  offlineOutboxCoordinator,
  type OfflineOutboxEntry,
  type ReviewConflictNotice,
} from '../../lib/offline-outbox';
import {useOfflineOutboxStore} from '../../stores/offlineOutboxStore';
import {Button} from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';

function describeOutboxEntry(entry: OfflineOutboxEntry): {
  title: string;
  subtitle: string;
} {
  const title = entry.intent.bookTitle?.trim() || 'Book update';
  if (entry.intent.kind === 'book_review') {
    return {
      title,
      subtitle: `Review (${entry.intent.rating}/5)`,
    };
  }
  if (entry.intent.swipeSkipOnly && entry.intent.status === undefined) {
    return {
      title,
      subtitle: 'Shelf triage skip',
    };
  }
  const statusLabel = (entry.intent.status ?? 'unset').replace(/_/g, ' ');
  return {
    title,
    subtitle:
      entry.intent.rating !== undefined
        ? `Status: ${statusLabel} · ${entry.intent.rating}/5`
        : `Status: ${statusLabel}`,
  };
}

export interface OfflineSyncDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isOnline: boolean;
}

export function OfflineSyncDialog({
  open,
  onOpenChange,
  isOnline,
}: OfflineSyncDialogProps) {
  const inRouter = useInRouterContext();
  const [copiedNoticeId, setCopiedNoticeId] = useState<string | null>(null);

  const entries = useOfflineOutboxStore(state => state.entries);
  const failedItems = useOfflineOutboxStore(state => state.failedItems);
  const isSyncing = useOfflineOutboxStore(state => state.isSyncing);
  const reviewConflicts = useOfflineOutboxStore(state => state.reviewConflicts);
  const hasPendingShareTarget = useOfflineOutboxStore(
    state => state.hasPendingShareTarget,
  );
  const dismissReviewConflict = useOfflineOutboxStore(
    state => state.dismissReviewConflict,
  );

  const pendingEntries = entries.filter(
    entry => entry.status === 'pending' || entry.status === 'syncing',
  );

  const handleCopyDraft = async (notice: ReviewConflictNotice) => {
    try {
      await navigator.clipboard.writeText(notice.draftText);
      setCopiedNoticeId(notice.id);
      toast.success('Offline review draft copied to clipboard');
      window.setTimeout(() => {
        setCopiedNoticeId(curr => (curr === notice.id ? null : curr));
      }, 2000);
    } catch {
      toast.error('Could not access clipboard');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-lg max-h-[85dvh] overflow-y-auto"
        data-testid="offline-sync-dialog"
      >
        <DialogHeader>
          <DialogTitle>Offline Sync &amp; Saved Changes</DialogTitle>
          <DialogDescription>
            {isOnline
              ? 'Review queued updates, retry failed syncs, or resolve review conflicts.'
              : 'You are currently offline. Your personal reading updates and reviews are saved safely on this device and will sync automatically when you reconnect.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 pt-1">
          {reviewConflicts.length > 0 && (
            <section
              aria-label="Review draft conflicts"
              data-testid="review-conflicts-section"
              className="space-y-3"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle
                  className="w-4 h-4 text-warning shrink-0"
                  aria-hidden="true"
                />
                <h3 className="metadata-eyebrow text-on-surface">
                  Preserved Offline Review Drafts ({reviewConflicts.length})
                </h3>
              </div>

              {reviewConflicts.map(notice => (
                <div
                  key={notice.id}
                  data-testid={`review-conflict-${notice.bookId}`}
                  className="rounded-xl border border-warning/40 bg-surface-container-low p-3.5 space-y-2.5"
                >
                  <div className="space-y-0.5">
                    <p className="font-display text-sm font-semibold text-on-surface">
                      {notice.bookTitle}
                    </p>
                    <p className="font-sans text-xs text-on-surface-variant leading-relaxed">
                      {notice.reason === 'book_deleted'
                        ? 'This book was removed from the library while you were offline. Your draft was preserved so you can copy it.'
                        : 'A newer review was saved from another device. Your offline draft was preserved below.'}
                    </p>
                  </div>

                  <div className="rounded-lg border border-outline-variant/60 bg-surface p-3 space-y-1">
                    <span className="font-mono tabular-nums text-[11px] text-on-surface-variant">
                      Offline draft · {notice.draftRating}/5 stars
                    </span>
                    <p className="font-sans text-xs text-on-surface whitespace-pre-wrap leading-relaxed">
                      {notice.draftText}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid={`copy-draft-btn-${notice.bookId}`}
                      onClick={() => void handleCopyDraft(notice)}
                      className="rounded-lg text-xs font-semibold gap-1.5"
                    >
                      {copiedNoticeId === notice.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-success" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy Draft</span>
                        </>
                      )}
                    </Button>

                    {notice.reason === 'superseded_by_newer_review' && (
                      <Button
                        type="button"
                        size="sm"
                        data-testid={`overwrite-draft-btn-${notice.bookId}`}
                        disabled={!isOnline}
                        onClick={() =>
                          void offlineOutboxCoordinator.forceOverwriteReviewConflict(
                            notice.id,
                          )
                        }
                        className="rounded-lg text-xs font-semibold"
                      >
                        Keep My Offline Version
                      </Button>
                    )}

                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => dismissReviewConflict(notice.id)}
                      className="rounded-lg text-xs text-on-surface-variant"
                    >
                      Dismiss
                    </Button>
                  </div>
                </div>
              ))}
            </section>
          )}

          {failedItems.length > 0 && (
            <section
              aria-label="Failed sync items"
              data-testid="failed-sync-section"
              className="space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="metadata-eyebrow text-error">
                  Failed to Sync ({failedItems.length})
                </h3>
                {failedItems.length > 1 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!isOnline}
                    onClick={() =>
                      void offlineOutboxCoordinator.retryAllFailed()
                    }
                    className="h-7 px-2.5 rounded-lg text-xs font-semibold gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Retry All</span>
                  </Button>
                )}
              </div>

              <div className="space-y-2">
                {failedItems.map(entry => {
                  const desc = describeOutboxEntry(entry);
                  return (
                    <div
                      key={entry.id}
                      data-testid={`failed-entry-${entry.id}`}
                      className="rounded-xl border border-error/30 bg-surface-container-low p-3 flex flex-col gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-display text-sm font-semibold text-on-surface truncate">
                          {desc.title}
                        </p>
                        <p className="font-mono text-[11px] text-on-surface-variant">
                          {desc.subtitle}
                        </p>
                        {entry.lastError && (
                          <p className="font-sans text-xs text-error mt-1">
                            {entry.lastError}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!isOnline}
                          onClick={() =>
                            void offlineOutboxCoordinator.retryFailedEntry(
                              entry.id,
                            )
                          }
                          className="h-8 rounded-lg text-xs font-semibold gap-1.5"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Retry</span>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            void offlineOutboxCoordinator.discardEntry(entry.id)
                          }
                          className="h-8 rounded-lg text-xs text-on-surface-variant hover:text-error gap-1.5"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Discard</span>
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {pendingEntries.length > 0 && (
            <section
              aria-label="Queued offline changes"
              data-testid="pending-sync-section"
              className="space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="metadata-eyebrow">
                  Queued Changes ({pendingEntries.length})
                </h3>
                {isOnline && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isSyncing}
                    onClick={() =>
                      void offlineOutboxCoordinator.flush(undefined, {
                        ignoreBackoff: true,
                      })
                    }
                    className="h-7 px-2.5 rounded-lg text-xs font-semibold gap-1"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`}
                    />
                    <span>{isSyncing ? 'Syncing…' : 'Sync Now'}</span>
                  </Button>
                )}
              </div>

              <ul className="divide-y divide-outline-variant/50 rounded-xl border border-outline-variant/60 bg-surface-container-low/60 px-3">
                {pendingEntries.map(entry => {
                  const desc = describeOutboxEntry(entry);
                  return (
                    <li
                      key={entry.id}
                      className="py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="font-display text-xs font-semibold text-on-surface truncate">
                          {desc.title}
                        </p>
                        <p className="font-mono text-[11px] text-on-surface-variant">
                          {desc.subtitle}
                        </p>
                      </div>
                      <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant shrink-0">
                        {entry.status === 'syncing' ? 'Syncing' : 'Queued'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {hasPendingShareTarget && (
            <section
              aria-label="Saved shared item"
              className="rounded-xl border border-outline-variant/60 bg-surface-container-low p-3.5 flex items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <Share2
                  className="w-4 h-4 text-primary mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="font-display text-xs font-semibold text-on-surface">
                    Shared book or photo saved on device
                  </p>
                  <p className="font-sans text-xs text-on-surface-variant mt-0.5">
                    {isOnline
                      ? 'Ready to finish adding to your shelf.'
                      : 'Reconnect to open and add it to your shelf.'}
                  </p>
                </div>
              </div>
              {isOnline &&
                (inRouter ? (
                  <Link
                    to="/share-target"
                    onClick={() => onOpenChange(false)}
                    className="inline-flex items-center justify-center h-8 px-3 rounded-lg bg-primary text-on-primary hover:bg-primary/90 font-sans text-xs font-semibold shrink-0 transition-colors"
                  >
                    Open
                  </Link>
                ) : (
                  <a
                    href="/share-target"
                    onClick={() => onOpenChange(false)}
                    className="inline-flex items-center justify-center h-8 px-3 rounded-lg bg-primary text-on-primary hover:bg-primary/90 font-sans text-xs font-semibold shrink-0 transition-colors"
                  >
                    Open
                  </a>
                ))}
            </section>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
