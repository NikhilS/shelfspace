import type React from 'react';
import {useState} from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldOff,
  Trash2,
} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import {Input} from '../ui/input';
import {Textarea} from '../ui/textarea';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {trpc} from '../../lib/trpc';
import {
  isSafeOauthRedirectUri,
  OAUTH_SCOPE_REGISTRY,
  OAUTH_SCOPES,
  type OauthClientSummary,
  type OauthGrantType,
  type OauthScope,
} from '../../schemas/oauth';

interface RevealedClientCredentials {
  heading: string;
  clientName: string;
  clientId: string;
  clientSecret: string;
}

function formatGrantSummary(grantTypes: OauthGrantType[]): string {
  const hasCc = grantTypes.includes('client_credentials');
  const hasAc = grantTypes.includes('authorization_code');
  if (hasCc && hasAc) {
    return 'Client Credentials + Auth Code (PKCE)';
  }
  if (hasAc) {
    return 'Auth Code (PKCE)';
  }
  return 'Client Credentials';
}

function formatShortDate(iso: string | undefined): string {
  if (!iso) {
    return 'Never used';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Never used';
  }
  return `Used ${date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })}`;
}

export function OauthClientManagerCard() {
  const isOnline = useOnlineStatus();
  const utils = trpc.useUtils();

  const {data, isLoading} = trpc.oauthClients.list.useQuery();
  const clients: OauthClientSummary[] = data?.clients ?? [];

  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [enableClientCredentials, setEnableClientCredentials] = useState(true);
  const [enableAuthCode, setEnableAuthCode] = useState(false);
  const [selectedScopes, setSelectedScopes] = useState<OauthScope[]>([
    'staging:read',
    'staging:write',
  ]);
  const [redirectUrisText, setRedirectUrisText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [revealedCredentials, setRevealedCredentials] =
    useState<RevealedClientCredentials | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [confirmRotateId, setConfirmRotateId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const createMutation = trpc.oauthClients.create.useMutation({
    onSuccess: () => {
      void utils.oauthClients.list.invalidate();
    },
  });
  const rotateMutation = trpc.oauthClients.rotateSecret.useMutation({
    onSuccess: () => {
      void utils.oauthClients.list.invalidate();
    },
  });
  const revokeTokensMutation = trpc.oauthClients.revokeTokens.useMutation({
    onSuccess: () => {
      void utils.oauthClients.list.invalidate();
    },
  });
  const deleteMutation = trpc.oauthClients.delete.useMutation({
    onSuccess: () => {
      void utils.oauthClients.list.invalidate();
    },
  });

  const copyText = async (value: string, key: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      toast.success(`Copied ${label}`);
      window.setTimeout(() => {
        setCopiedField(current => (current === key ? null : current));
      }, 1800);
    } catch {
      toast.error(`Unable to copy ${label}`);
    }
  };

  const resetRegisterForm = () => {
    setName('');
    setDescription('');
    setEnableClientCredentials(true);
    setEnableAuthCode(false);
    setSelectedScopes(['staging:read', 'staging:write']);
    setRedirectUrisText('');
    setFormError(null);
  };

  const toggleScope = (scope: OauthScope) => {
    setSelectedScopes(prev =>
      prev.includes(scope) ? prev.filter(s => s !== scope) : [...prev, scope],
    );
  };

  const handleOpenRegister = () => {
    resetRegisterForm();
    setIsRegisterOpen(true);
  };

  const handleCreateClient = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Enter a clear name for this application.');
      return;
    }

    const grantTypes: OauthGrantType[] = [];
    if (enableClientCredentials) {
      grantTypes.push('client_credentials');
    }
    if (enableAuthCode) {
      grantTypes.push('authorization_code');
    }
    if (grantTypes.length === 0) {
      setFormError('Select at least one OAuth 2.0 grant flow.');
      return;
    }

    const redirectUris = enableAuthCode
      ? redirectUrisText
          .split(/\r?\n/)
          .map(line => line.trim())
          .filter(Boolean)
      : [];

    if (enableAuthCode && redirectUris.length === 0) {
      setFormError(
        'Enter at least one HTTPS (or localhost) Redirect URI for Authorization Code flow.',
      );
      return;
    }

    const invalidUri = redirectUris.find(uri => !isSafeOauthRedirectUri(uri));
    if (invalidUri) {
      setFormError(
        `Invalid Redirect URI "${invalidUri}". Use HTTPS (or http://localhost) without # fragments.`,
      );
      return;
    }

    if (selectedScopes.length === 0) {
      setFormError('Select at least one OAuth scope.');
      return;
    }

    try {
      const created = await createMutation.mutateAsync({
        name: trimmedName,
        ...(description.trim() ? {description: description.trim()} : {}),
        grantTypes,
        redirectUris,
        scopes: selectedScopes,
      });

      setIsRegisterOpen(false);
      resetRegisterForm();
      setRevealedCredentials({
        heading: 'OAuth Client Registered',
        clientName: created.client.name,
        clientId: created.client.id,
        clientSecret: created.clientSecret,
      });
      toast.success(`Registered "${created.client.name}"`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to register OAuth client';
      setFormError(message);
    }
  };

  const handleRotateSecret = async (client: OauthClientSummary) => {
    try {
      const rotated = await rotateMutation.mutateAsync({clientId: client.id});
      setConfirmRotateId(null);
      setRevealedCredentials({
        heading: 'New Client Secret Generated',
        clientName: rotated.client.name,
        clientId: rotated.client.id,
        clientSecret: rotated.clientSecret,
      });
      toast.success(`Rotated client secret for "${client.name}"`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Unable to rotate client secret',
      );
    }
  };

  const handleRevokeTokens = async (client: OauthClientSummary) => {
    try {
      const result = await revokeTokensMutation.mutateAsync({
        clientId: client.id,
      });
      toast.success(
        result.revokedCount > 0
          ? `Revoked ${result.revokedCount} active token${result.revokedCount === 1 ? '' : 's'} for "${client.name}"`
          : `No active tokens to revoke for "${client.name}"`,
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Unable to revoke tokens',
      );
    }
  };

  const handleDeleteClient = async (client: OauthClientSummary) => {
    try {
      await deleteMutation.mutateAsync({clientId: client.id});
      setConfirmDeleteId(null);
      toast.success(`Deleted "${client.name}" and revoked its credentials`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Unable to delete OAuth client',
      );
    }
  };

  return (
    <>
      <section className="bg-surface-container-lowest rounded-2xl p-6 sm:p-8 border border-outline-variant/30 architectural-shadow">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-outline-variant/30">
          <div>
            <h2 className="section-heading">OAuth 2.0 Applications</h2>
            <p className="text-xs text-on-surface-variant mt-1 max-w-xl leading-relaxed">
              Register confidential OAuth 2.1 credentials for external
              automations or AI agents. Choose read-only Personal Knowledge Base
              scopes (<code className="font-mono">libraries:read</code>,{' '}
              <code className="font-mono">reading:read</code>) or draft-only
              Staging Queue scopes (
              <code className="font-mono">staging:read</code>,{' '}
              <code className="font-mono">staging:write</code>)—external tokens
              can never alter live shelves directly.
            </p>
          </div>
          <Button
            type="button"
            onClick={handleOpenRegister}
            disabled={!isOnline}
            className="h-10 px-4 rounded-lg text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Register OAuth Client</span>
          </Button>
        </div>

        {isLoading ? (
          <div className="divide-y divide-outline-variant/30 pt-2">
            {[1, 2].map(idx => (
              <div key={idx} className="py-5 animate-pulse space-y-2.5">
                <div className="h-4 w-48 bg-surface-variant/50 rounded" />
                <div className="h-3 w-80 bg-surface-variant/40 rounded" />
              </div>
            ))}
          </div>
        ) : clients.length === 0 ? (
          <div className="py-12 text-center flex flex-col items-center">
            <div className="w-11 h-11 rounded-xl bg-surface-container border border-outline-variant/40 flex items-center justify-center text-tertiary mb-3">
              <KeyRound className="w-5 h-5" />
            </div>
            <h3 className="font-display text-base font-semibold text-on-surface">
              No OAuth applications registered yet
            </h3>
            <p className="font-sans text-xs text-on-surface-variant max-w-md mt-1.5 leading-relaxed">
              Create an OAuth 2.0 client to connect an automated book-order
              scanner or 3-legged workflow tool to your libraries’ Staging
              Queues.
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={!isOnline}
              onClick={handleOpenRegister}
              className="mt-5 h-9 px-4 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Register First Client
            </Button>
          </div>
        ) : (
          <div className="divide-y divide-outline-variant/30">
            {clients.map(client => {
              const isConfirmingRotate = confirmRotateId === client.id;
              const isConfirmingDelete = confirmDeleteId === client.id;
              const copyKey = `id:${client.id}`;

              return (
                <div
                  key={client.id}
                  data-testid={`oauth-client-row-${client.id}`}
                  className="py-5 first:pt-6 last:pb-1 flex flex-col lg:flex-row lg:items-start justify-between gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-baseline gap-2.5 flex-wrap">
                      <h3 className="font-display text-base font-semibold text-on-surface tracking-tight">
                        {client.name}
                      </h3>
                      {client.description && (
                        <>
                          <span
                            className="text-outline-variant text-xs"
                            aria-hidden="true"
                          >
                            ·
                          </span>
                          <span className="font-sans text-xs text-on-surface-variant">
                            {client.description}
                          </span>
                        </>
                      )}
                    </div>

                    {/* Zero-Pill Unboxed Metadata Row */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-on-surface-variant font-sans">
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(client.id, copyKey, 'Client ID')
                        }
                        className="inline-flex items-center gap-1.5 font-mono text-on-surface hover:text-tertiary transition-colors cursor-pointer"
                        title="Copy Client ID"
                      >
                        <span>{client.id}</span>
                        {copiedField === copyKey ? (
                          <Check className="w-3 h-3 text-tertiary" />
                        ) : (
                          <Copy className="w-3 h-3 opacity-60" />
                        )}
                      </button>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        Secret {client.secretPrefix}…
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatGrantSummary(client.grantTypes)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {client.activeTokenCount} active{' '}
                        {client.activeTokenCount === 1 ? 'token' : 'tokens'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {formatShortDate(client.lastUsedAt)}
                      </span>
                    </div>

                    {client.redirectUris.length > 0 && (
                      <div className="text-[11px] text-on-surface-variant font-mono truncate">
                        Callback · {client.redirectUris.join(' · ')}
                      </div>
                    )}
                  </div>

                  {/* Rectilinear Single-Line Controls */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {isConfirmingRotate ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          disabled={!isOnline || rotateMutation.isPending}
                          onClick={() => void handleRotateSecret(client)}
                          className="h-8 px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
                        >
                          Confirm Rotate
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfirmRotateId(null)}
                          className="h-8 px-2.5 rounded-lg text-xs whitespace-nowrap shrink-0"
                        >
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!isOnline}
                        onClick={() => {
                          setConfirmDeleteId(null);
                          setConfirmRotateId(client.id);
                        }}
                        className="h-8 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Rotate Secret</span>
                      </Button>
                    )}

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={
                        !isOnline ||
                        client.activeTokenCount === 0 ||
                        revokeTokensMutation.isPending
                      }
                      onClick={() => void handleRevokeTokens(client)}
                      className="h-8 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <ShieldOff className="w-3.5 h-3.5" />
                      <span>Revoke Tokens</span>
                    </Button>

                    {isConfirmingDelete ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          disabled={!isOnline || deleteMutation.isPending}
                          onClick={() => void handleDeleteClient(client)}
                          className="h-8 px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
                        >
                          Confirm Delete
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfirmDeleteId(null)}
                          className="h-8 px-2.5 rounded-lg text-xs whitespace-nowrap shrink-0"
                        >
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={!isOnline}
                        onClick={() => {
                          setConfirmRotateId(null);
                          setConfirmDeleteId(client.id);
                        }}
                        className="h-8 px-2.5 rounded-lg text-xs text-on-surface-variant hover:text-error hover:bg-error-container/50 flex items-center gap-1 whitespace-nowrap shrink-0"
                        title={`Delete ${client.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Register OAuth Client Dialog */}
      <Dialog open={isRegisterOpen} onOpenChange={setIsRegisterOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Register OAuth 2.0 Client</DialogTitle>
            <DialogDescription>
              Create scoped credentials that allow an external workflow to
              submit draft books into libraries you own or edit.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateClient} className="space-y-4 pt-1">
            <div className="space-y-1.5">
              <label
                htmlFor="oauth-client-name"
                className="block text-xs font-semibold text-on-surface"
              >
                Application Name
              </label>
              <Input
                id="oauth-client-name"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Email Purchase Scanner"
                maxLength={120}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="oauth-client-description"
                className="block text-xs font-semibold text-on-surface"
              >
                Description{' '}
                <span className="font-normal text-on-surface-variant">
                  (optional)
                </span>
              </label>
              <Input
                id="oauth-client-description"
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="Pushes Bookshop.org & Kindle email receipts to Staging"
                maxLength={500}
              />
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-semibold text-on-surface">
                Allowed OAuth 2.0 Grant Flows
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setEnableClientCredentials(prev => !prev)}
                  className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                    enableClientCredentials
                      ? 'border-primary bg-primary/5 text-on-surface'
                      : 'border-outline-variant/50 bg-surface text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  <div className="text-xs font-semibold whitespace-nowrap">
                    Client Credentials
                  </div>
                  <p className="text-[11px] text-on-surface-variant mt-0.5 leading-snug">
                    Best for headless scripts, cron jobs, and serverless email
                    workers.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setEnableAuthCode(prev => !prev)}
                  className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                    enableAuthCode
                      ? 'border-primary bg-primary/5 text-on-surface'
                      : 'border-outline-variant/50 bg-surface text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  <div className="text-xs font-semibold whitespace-nowrap">
                    Authorization Code + PKCE
                  </div>
                  <p className="text-[11px] text-on-surface-variant mt-0.5 leading-snug">
                    Best for Zapier, Make, n8n, or interactive 3-legged
                    connectors.
                  </p>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-semibold text-on-surface">
                Allowed OAuth 2.0 Scopes
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {OAUTH_SCOPES.map(scope => {
                  const descriptor = OAUTH_SCOPE_REGISTRY[scope];
                  const active = selectedScopes.includes(scope);
                  return (
                    <button
                      key={scope}
                      type="button"
                      onClick={() => toggleScope(scope)}
                      className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                        active
                          ? 'border-primary bg-primary/5 text-on-surface'
                          : 'border-outline-variant/50 bg-surface text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      <div className="text-xs font-mono font-semibold">
                        {scope}
                      </div>
                      <p className="text-[11px] text-on-surface-variant mt-0.5 leading-snug">
                        {descriptor.title}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {enableAuthCode && (
              <div className="space-y-1.5">
                <label
                  htmlFor="oauth-redirect-uris"
                  className="block text-xs font-semibold text-on-surface"
                >
                  Allowed Redirect URIs{' '}
                  <span className="font-normal text-on-surface-variant">
                    (one per line)
                  </span>
                </label>
                <Textarea
                  id="oauth-redirect-uris"
                  rows={3}
                  value={redirectUrisText}
                  onChange={e => setRedirectUrisText(e.target.value)}
                  placeholder="https://hooks.example.com/oauth/callback"
                  className="rounded-lg border-outline-variant/60 bg-surface text-xs font-mono"
                />
              </div>
            )}

            {formError && (
              <p role="alert" className="text-xs text-error font-medium">
                {formError}
              </p>
            )}

            <DialogFooter className="pt-2 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsRegisterOpen(false)}
                className="rounded-lg text-xs whitespace-nowrap shrink-0"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!isOnline || createMutation.isPending}
                className="rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
              >
                {createMutation.isPending
                  ? 'Registering…'
                  : 'Create Credentials'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* One-Time Client Secret Reveal Dialog — clears secret from memory immediately on close */}
      <Dialog
        open={Boolean(revealedCredentials)}
        onOpenChange={open => {
          if (!open) {
            setRevealedCredentials(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{revealedCredentials?.heading}</DialogTitle>
            <DialogDescription>
              Save this client secret in your workflow’s secret store now. For
              security, book(ish) stores only a salted cryptographic hash and
              will not display this secret again.
            </DialogDescription>
          </DialogHeader>

          {revealedCredentials && (
            <div className="space-y-4 pt-1">
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-on-surface">
                  Client ID
                </span>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-outline-variant/60 bg-surface-container px-3 py-2.5">
                  <code className="font-mono text-xs text-on-surface break-all">
                    {revealedCredentials.clientId}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void copyText(
                        revealedCredentials.clientId,
                        'modal-id',
                        'Client ID',
                      )
                    }
                    className="h-8 px-2.5 rounded-md text-xs whitespace-nowrap shrink-0 flex items-center gap-1.5"
                  >
                    {copiedField === 'modal-id' ? (
                      <Check className="w-3.5 h-3.5 text-tertiary" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>Copy ID</span>
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-on-surface">
                  Client Secret (shown once)
                </span>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-outline-variant/60 bg-surface-container px-3 py-2.5">
                  <code
                    data-testid="one-time-client-secret"
                    className="font-mono text-xs text-on-surface break-all"
                  >
                    {revealedCredentials.clientSecret}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      void copyText(
                        revealedCredentials.clientSecret,
                        'modal-secret',
                        'Client Secret',
                      )
                    }
                    className="h-8 px-2.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5"
                  >
                    {copiedField === 'modal-secret' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>Copy Secret</span>
                  </Button>
                </div>
              </div>
            </div>
          )}

          <DialogFooter className="pt-2">
            <Button
              type="button"
              onClick={() => setRevealedCredentials(null)}
              className="rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
            >
              I’ve Saved This Secret
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
