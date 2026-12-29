import {useState} from 'react';
import {Link} from 'react-router-dom';
import {Check, Mail, X} from 'lucide-react';
import {Button} from '../../components/ui/button';
import {trpc, trpcVanilla} from '../../lib/trpc';
import {purgeRevokedLibraryCache} from '../../lib/libraryCacheEviction';
import {toTitleCase} from '../../lib/utils';
import {toast} from 'sonner';

import type {Library} from '../../types';

export interface PendingLibraryInvitesBannerProps {
  enabled?: boolean;
  /**
   * Optional pre-fetched pending invitations piggybacked on `useLibraries()` (`library.list`),
   * avoiding a redundant standalone `library.list({scopes: ['pending_invites']})` network call.
   */
  invites?: Library[];
}

export function PendingLibraryInvitesBanner({
  enabled = true,
  invites: providedInvites,
}: PendingLibraryInvitesBannerProps) {
  const utils = trpc.useUtils();
  const [processingId, setProcessingId] = useState<string | null>(null);

  const shouldRunStandaloneQuery = enabled && providedInvites === undefined;
  const pendingQuery = trpc.libraries?.list?.useQuery
    ? trpc.libraries.list.useQuery(
        {scopes: ['pending_invites']},
        {
          enabled: shouldRunStandaloneQuery,
          staleTime: 30_000,
        },
      )
    : undefined;

  const invites = providedInvites ?? pendingQuery?.data?.libraries ?? [];
  if (!enabled || invites.length === 0) {
    return null;
  }

  const refreshWorkspaceAfterDecision = async () => {
    await Promise.all([
      shouldRunStandaloneQuery
        ? Promise.resolve(pendingQuery?.refetch?.())
        : Promise.resolve(),
      Promise.resolve(utils.libraries?.list?.invalidate?.()),
      Promise.resolve(
        utils.books?.list?.invalidate?.({
          libraryId: '-',
          filter: {status: 'unread'},
        }),
      ),
      Promise.resolve(utils.recommendations?.list?.invalidate?.()),
      Promise.resolve(utils.readingStates?.list?.invalidate?.()),
    ]);
  };

  const handleAccept = async (libraryId: string, libraryName: string) => {
    setProcessingId(libraryId);
    try {
      await trpcVanilla.collaborators.acceptInvite.mutate({libraryId});
      void utils.libraries?.get?.invalidate?.({libraryId});
      await refreshWorkspaceAfterDecision();
      toast.success(`Added "${toTitleCase(libraryName)}" to your libraries`);
    } catch (err) {
      console.error('Failed to accept library invite:', err);
      toast.error('Unable to accept library invitation');
    } finally {
      setProcessingId(null);
    }
  };

  const handleDecline = async (libraryId: string, libraryName: string) => {
    setProcessingId(libraryId);
    try {
      await trpcVanilla.collaborators.delete.mutate({libraryId, email: 'me'});
      purgeRevokedLibraryCache(libraryId, utils);
      await refreshWorkspaceAfterDecision();
      toast.info(`Declined invitation to "${toTitleCase(libraryName)}"`);
    } catch (err) {
      console.error('Failed to decline library invite:', err);
      toast.error('Unable to decline library invitation');
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <section
      aria-label="Pending library invitations"
      data-testid="pending-library-invites-banner"
      className="rounded-2xl bg-surface-container-low border border-primary/25 p-4 sm:p-5 shadow-elevation-1 space-y-3"
    >
      <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-primary font-semibold">
        <Mail className="w-3.5 h-3.5 shrink-0" />
        <span>
          {invites.length === 1
            ? 'Library Invitation'
            : `${invites.length} Library Invitations`}
        </span>
      </div>

      <div className="space-y-2.5">
        {invites.map(inv => {
          const isBusy = processingId === inv.id;
          const inviterName =
            inv.invitedBy || inv.ownerName || 'A fellow reader';
          const roleLabel = inv.callerRole === 'editor' ? 'Editor' : 'Viewer';
          const volumeCount = inv.bookCount ?? 0;

          return (
            <div
              key={inv.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-surface border border-outline-variant/50"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <Link
                    to={`/library/${encodeURIComponent(inv.id)}`}
                    className="font-display text-base sm:text-lg font-semibold text-on-surface hover:text-primary transition-colors truncate"
                  >
                    {toTitleCase(inv.name)}
                  </Link>
                  <span className="text-[11px] font-sans font-semibold px-2 py-0.5 rounded-md bg-primary/10 text-primary">
                    {roleLabel}
                  </span>
                </div>
                <p className="text-xs font-sans text-on-surface-variant mt-0.5">
                  Invited by{' '}
                  <strong className="text-on-surface">{inviterName}</strong>
                  {' · '}
                  <span className="font-mono tabular-nums">
                    {volumeCount} {volumeCount === 1 ? 'volume' : 'volumes'}
                  </span>
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => void handleAccept(inv.id, inv.name)}
                  className="h-9 px-3.5 rounded-lg text-xs font-semibold gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{isBusy ? 'Joining…' : 'Accept'}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => void handleDecline(inv.id, inv.name)}
                  className="h-9 px-3 rounded-lg text-xs font-medium gap-1 text-on-surface-variant hover:text-error"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Decline</span>
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
