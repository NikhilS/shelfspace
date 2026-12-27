import {CheckCircle2, Loader2, Lock} from 'lucide-react';
import {formatEnrichmentProviderName} from '../../constants/enrichmentDescriptors';
import {useBookEnrichmentState} from '../../hooks/useBookEnrichmentState';
import {formatStageKindsHeadline} from '../../lib/enrichmentProgress';
import {cn} from '../../lib/utils';
import type {
  BookLiveEnrichmentState,
  EnrichmentLiveStore,
} from '../../stores/enrichmentLiveStore';

export interface BookEnrichmentIndicatorProps {
  readonly libraryId: string | undefined | null;
  readonly bookId: string | undefined | null;
  readonly variant?: 'cover-pill' | 'table-cell' | 'inline-lock';
  readonly stateOverride?: BookLiveEnrichmentState;
  readonly store?: EnrichmentLiveStore;
  readonly className?: string;
}

/**
 * Live `O(1)` per-book enrichment & concurrency-lock indicator shared across
 * `BookCard` (`cover-pill`), `CompactBookRow`, Shelf Care (`table-cell`),
 * and `BookDetailsView` (`inline-lock`).
 */
export function BookEnrichmentIndicator({
  libraryId,
  bookId,
  variant = 'cover-pill',
  stateOverride,
  store,
  className,
}: BookEnrichmentIndicatorProps) {
  const subscribedState = useBookEnrichmentState(libraryId, bookId, {store});
  const state = stateOverride ?? subscribedState;

  if (variant === 'cover-pill') {
    if (!state.locked) {
      return null;
    }
    const label =
      state.stage === 'queued'
        ? 'Queued'
        : state.activeKinds.length === 1
          ? `Enriching ${formatStageKindsHeadline(state.activeKinds)}`
          : 'Enriching…';

    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={`${label} for this book`}
        data-testid="book-enrichment-cover-pill"
        className={cn(
          'pointer-events-none inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-surface/92 backdrop-blur-md border border-primary/30 text-on-surface shadow-xs text-[11px] font-sans font-medium leading-none max-w-full',
          className,
        )}
      >
        <Loader2
          className="w-3 h-3 text-primary animate-spin shrink-0"
          aria-hidden="true"
        />
        <span className="truncate">{label}</span>
      </div>
    );
  }

  if (variant === 'inline-lock') {
    if (!state.locked) {
      return null;
    }
    const activeSummary =
      state.activeKinds.length > 0
        ? formatStageKindsHeadline(state.activeKinds)
        : 'Book details';
    return (
      <span
        role="status"
        aria-live="polite"
        data-testid="book-enrichment-inline-lock"
        className={cn(
          'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-primary/10 border border-primary/25 text-primary text-xs font-sans font-medium',
          className,
        )}
      >
        <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span>Updating {activeSummary}…</span>
      </span>
    );
  }

  // variant === 'table-cell'
  if (state.stage === 'idle' && !state.locked) {
    return <span className="text-xs text-outline">—</span>;
  }

  const winningList = state.winningProviders
    ? Array.from(new Set(Object.values(state.winningProviders)))
    : [];
  const providerTag =
    winningList.length > 0
      ? formatEnrichmentProviderName(winningList[0])
      : null;

  if (state.locked || state.stage === 'queued' || state.stage === 'running') {
    const activeText =
      state.stage === 'queued'
        ? 'Waiting'
        : state.activeKinds.length > 0
          ? formatStageKindsHeadline(state.activeKinds.slice(0, 1))
          : 'Updating';
    return (
      <span
        data-testid="book-enrichment-table-status"
        className={cn(
          'inline-flex items-center gap-1.5 text-xs font-medium text-primary',
          className,
        )}
      >
        <Loader2 className="w-3 h-3 animate-spin shrink-0" aria-hidden="true" />
        <span className="truncate">{activeText}</span>
      </span>
    );
  }

  if (state.stage === 'completed') {
    return (
      <span
        data-testid="book-enrichment-table-status"
        className={cn(
          'inline-flex items-center gap-1.5 text-xs font-medium text-success',
          className,
        )}
      >
        <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span>Updated</span>
        {providerTag && (
          <>
            <span aria-hidden="true" className="text-outline">
              ·
            </span>
            <span className="text-on-surface-variant font-normal truncate">
              {providerTag}
            </span>
          </>
        )}
      </span>
    );
  }

  if (state.stage === 'failed') {
    return (
      <span
        data-testid="book-enrichment-table-status"
        title={state.error || 'Could not update — select book to retry'}
        className={cn(
          'inline-flex items-center gap-1.5 text-xs font-medium text-error',
          className,
        )}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-error shrink-0" />
        <span>Couldn&apos;t update</span>
      </span>
    );
  }

  return (
    <span
      data-testid="book-enrichment-table-status"
      title="Checked — no new details found or does not apply"
      className={cn(
        'inline-flex items-center gap-1.5 text-xs text-on-surface-variant',
        className,
      )}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-outline/50 shrink-0" />
      <span>No match</span>
    </span>
  );
}
