import {ShieldOff, Sparkles} from 'lucide-react';
import {toast} from 'sonner';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {trpc} from '../../lib/trpc';
import {OAUTH_SCOPE_REGISTRY} from '../../schemas/oauth';
import {Button} from '../ui/button';

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Recently';
  }
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function ConnectedAppsSection() {
  const isOnline = useOnlineStatus();
  const utils = trpc.useUtils();

  const {data, isLoading} = trpc.oauthClients.listConnectedApps.useQuery(
    undefined,
    {
      enabled: isOnline,
      staleTime: 15_000,
    },
  );

  const revokeMutation = trpc.oauthClients.revokeConnectedApp.useMutation({
    onSuccess: () => {
      void utils.oauthClients.listConnectedApps.invalidate();
    },
  });

  const grants = data?.grants ?? [];

  const handleRevoke = async (grantId: string, clientName: string) => {
    try {
      await revokeMutation.mutateAsync({grantId});
      toast.success(`Revoked access for "${clientName}"`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Unable to revoke app access',
      );
    }
  };

  if (!isOnline) {
    return (
      <p className="text-xs font-sans text-on-surface-variant px-2 py-2">
        Connect to the internet to inspect or revoke connected agents.
      </p>
    );
  }

  if (isLoading) {
    return (
      <div className="space-y-2 px-1 py-2">
        <div className="h-10 rounded-lg bg-surface-container-low animate-pulse" />
      </div>
    );
  }

  if (grants.length === 0) {
    return (
      <div
        data-testid="profile-connected-apps-empty"
        className="rounded-lg bg-surface-container-low/70 border border-outline-variant/40 px-3 py-2.5 text-xs font-sans text-on-surface-variant leading-relaxed"
      >
        <div className="flex items-center gap-2 text-on-surface font-medium mb-0.5">
          <Sparkles className="w-3.5 h-3.5 text-tertiary shrink-0" />
          <span>No connected agents yet</span>
        </div>
        <p>
          Connect an AI assistant via <span className="font-mono">/mcp</span>{' '}
          with read-only access to your shelves and reading history.
        </p>
      </div>
    );
  }

  return (
    <div data-testid="profile-connected-apps-list" className="space-y-2 pt-1">
      {grants.map(grant => {
        const scopeLabels = grant.scopes
          .map(scope => OAUTH_SCOPE_REGISTRY[scope]?.scope ?? scope)
          .join(' · ');
        return (
          <div
            key={grant.grantId}
            data-testid={`connected-app-row-${grant.grantId}`}
            className="flex items-start justify-between gap-3 rounded-lg bg-surface-container-low/80 border border-outline-variant/40 px-3 py-2.5"
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="text-xs font-sans font-semibold text-on-surface truncate">
                {grant.clientName}
              </div>
              <div className="text-[11px] font-mono text-on-surface-variant truncate">
                {scopeLabels}
              </div>
              <div className="text-[11px] font-sans text-on-surface-variant tabular-nums">
                Connected {formatShortDate(grant.createdAt)}
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!isOnline || revokeMutation.isPending}
              data-testid={`revoke-connected-app-${grant.grantId}`}
              onClick={() => void handleRevoke(grant.grantId, grant.clientName)}
              className="h-8 px-2.5 rounded-lg text-xs font-semibold text-error hover:text-error hover:bg-error/10 border-outline-variant/50 flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <ShieldOff className="w-3.5 h-3.5" />
              <span>Revoke</span>
            </Button>
          </div>
        );
      })}
    </div>
  );
}
