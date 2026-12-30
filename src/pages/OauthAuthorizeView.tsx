import type React from 'react';
import {useMemo, useState} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {ArrowRight, Check, Lock} from 'lucide-react';
import {toast} from 'sonner';
import {Button, buttonVariants} from '../components/ui/button';
import {OauthSealIllustration} from '../components/ui/gate-spot-illustrations';
import {cn} from '../lib/utils';
import {BookLoader} from '../components/ui/loader';
import {SkipToContentLink} from '../components/layout/SkipToContentLink';
import {useAppPermissions} from '../hooks/useAppPermissions';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {trpc} from '../lib/trpc';
import {
  areAllScopesReadOnlyKnowledge,
  getOauthAuthorizeContextInputSchema,
  parseOauthScopeString,
} from '../schemas/oauth';
import {useAuth} from '../stores/authStore';

export interface OauthAuthorizeViewProps {
  onExternalRedirect?: (targetUrl: string) => void;
}

function defaultExternalRedirect(targetUrl: string): void {
  window.location.assign(targetUrl);
}

export function OauthAuthorizeView({
  onExternalRedirect = defaultExternalRedirect,
}: OauthAuthorizeViewProps) {
  const [searchParams] = useSearchParams();
  const {user, isAuthReady, signIn, logOut} = useAuth();
  const {isAdmin, isAppAllowed, isLoadingPermissions} = useAppPermissions();
  const isOnline = useOnlineStatus();
  const [isRedirecting, setIsRedirecting] = useState(false);

  const parsedParams = useMemo(() => {
    const rawScope = searchParams.get('scope');
    const raw = {
      clientId: searchParams.get('client_id') ?? '',
      redirectUri: searchParams.get('redirect_uri') ?? '',
      responseType: searchParams.get('response_type') ?? '',
      ...(rawScope !== null ? {scope: rawScope} : {}),
      state: searchParams.get('state') ?? undefined,
      codeChallenge: searchParams.get('code_challenge') ?? '',
      codeChallengeMethod: searchParams.get('code_challenge_method') ?? '',
    };
    return getOauthAuthorizeContextInputSchema.safeParse(raw);
  }, [searchParams]);

  const explicitScopeRequiresAdmin = useMemo(() => {
    if (!parsedParams.success || !parsedParams.data.scope) {
      return false;
    }
    try {
      const requested = parseOauthScopeString(parsedParams.data.scope);
      return !areAllScopesReadOnlyKnowledge(requested);
    } catch {
      return false;
    }
  }, [parsedParams]);

  const canQueryAuthorizeContext = Boolean(
    isAuthReady &&
    user &&
    !isLoadingPermissions &&
    isAppAllowed &&
    (!explicitScopeRequiresAdmin || isAdmin) &&
    parsedParams.success,
  );

  const validInput = parsedParams.success
    ? parsedParams.data
    : {
        clientId: 'placeholder_disabled',
        redirectUri: 'https://example.com/callback',
        responseType: 'code' as const,
        scope: 'staging:write',
        codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
        codeChallengeMethod: 'S256' as const,
      };

  const contextQuery = trpc.oauthClients.getAuthorizeContext.useQuery(
    validInput,
    {
      enabled: canQueryAuthorizeContext,
      retry: false,
    },
  );

  const approveMutation = trpc.oauthClients.approveAuthorization.useMutation();

  const handleApprove = async () => {
    if (!parsedParams.success) {
      return;
    }
    try {
      const result = await approveMutation.mutateAsync(parsedParams.data);
      setIsRedirecting(true);
      onExternalRedirect(result.redirectTo);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Unable to authorize application right now.',
      );
    }
  };

  const handleCancelVerifiedRequest = () => {
    if (!contextQuery.data) {
      return;
    }
    const callback = new URL(contextQuery.data.redirectUri);
    callback.searchParams.set('error', 'access_denied');
    callback.searchParams.set(
      'error_description',
      contextQuery.data.isReadOnly
        ? 'The user declined the authorization request.'
        : 'The administrator declined the authorization request.',
    );
    if (contextQuery.data.state) {
      callback.searchParams.set('state', contextQuery.data.state);
    }
    setIsRedirecting(true);
    onExternalRedirect(callback.toString());
  };

  const renderShell = (content: React.ReactNode) => (
    <div className="min-h-screen bg-background text-on-background flex flex-col">
      <SkipToContentLink />
      <header className="w-full border-b border-outline-variant/50 bg-background/95">
        <div className="max-w-3xl mx-auto h-16 px-6 flex items-center justify-between gap-6">
          <Link
            to="/"
            className="font-brand italic text-2xl font-bold tracking-tight text-primary leading-none whitespace-nowrap shrink-0"
          >
            book(ish)
          </Link>
          <span className="font-sans text-xs text-on-surface-variant whitespace-nowrap shrink-0">
            OAuth 2.0 Authorization
          </span>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 flex items-center justify-center px-6 py-12 focus:outline-none"
      >
        <div className="w-full max-w-lg bg-surface-container-lowest rounded-2xl p-7 sm:p-9 border border-outline-variant/40 architectural-shadow">
          {content}
        </div>
      </main>
    </div>
  );

  // 1. Validate OAuth 2.0 + PKCE S256 parameters upfront; NEVER redirect to an unverified redirect_uri!
  if (!parsedParams.success) {
    const firstIssue =
      parsedParams.error.issues[0]?.message ||
      'Missing or invalid OAuth 2.0 authorization parameters.';
    return renderShell(
      <div className="space-y-5">
        <OauthSealIllustration variant="warning" />
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-bold text-on-surface tracking-tight [text-wrap:balance]">
            Invalid Authorization Request
          </h1>
          <p className="font-sans text-sm text-on-surface-variant leading-relaxed">
            This OAuth 2.0 link is missing required PKCE S256 parameters or uses
            an invalid callback URI. For your security, book(ish) will not
            redirect back to the requesting site.
          </p>
          <p className="font-mono text-xs text-error pt-1">{firstIssue}</p>
        </div>
        <div className="pt-2">
          <Link
            to="/"
            className={cn(
              buttonVariants({variant: 'outline'}),
              'rounded-lg text-xs font-semibold whitespace-nowrap shrink-0',
            )}
          >
            Return to Reading Room
          </Link>
        </div>
      </div>,
    );
  }

  // 2. Loading Auth or Permissions
  if (!isAuthReady || (user && isLoadingPermissions)) {
    return renderShell(
      <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
        <BookLoader size="md" />
        <p className="font-sans text-xs text-on-surface-variant">
          Verifying your account…
        </p>
      </div>,
    );
  }

  // 3. Unauthenticated -> Sign in right on /oauth/authorize so query parameters remain intact
  if (!user) {
    return renderShell(
      <div className="space-y-6">
        <OauthSealIllustration variant="authorize" />
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-bold text-on-surface tracking-tight [text-wrap:balance]">
            Sign in to review API access
          </h1>
          <p className="font-sans text-sm text-on-surface-variant leading-relaxed">
            {explicitScopeRequiresAdmin
              ? 'An external application is requesting permission to stage draft books in your libraries. Sign in with your administrator Google account to inspect and approve this request.'
              : 'An external application or AI assistant is requesting access to your book(ish) account. Sign in with Google to review its exact permissions before approving.'}
          </p>
        </div>
        <div className="flex items-center gap-3 pt-1">
          <Button
            type="button"
            onClick={signIn}
            disabled={!isOnline}
            className="h-10 px-5 rounded-lg text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <span>Sign In with Google</span>
            <ArrowRight className="w-4 h-4" />
          </Button>
        </div>
      </div>,
    );
  }

  // 4. Signed in, but either not allowlisted or lacking admin rights for staging scopes
  if (!isAppAllowed || (explicitScopeRequiresAdmin && !isAdmin)) {
    return renderShell(
      <div className="space-y-5">
        <OauthSealIllustration variant="warning" />
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-bold text-on-surface tracking-tight [text-wrap:balance]">
            {!isAppAllowed
              ? 'Account Not Authorized'
              : 'Administrator Account Required'}
          </h1>
          <p className="font-sans text-sm text-on-surface-variant leading-relaxed">
            {!isAppAllowed
              ? 'Your Google account is not on the book(ish) allowlist. '
              : 'Only book(ish) platform administrators can authorize external staging workflows. '}
            You are currently signed in as{' '}
            <span className="font-mono text-on-surface">{user.email}</span>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={logOut}
            className="rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
          >
            Switch Account
          </Button>
          <Link
            to="/"
            className={cn(
              buttonVariants({variant: 'ghost'}),
              'rounded-lg text-xs whitespace-nowrap shrink-0',
            )}
          >
            Return to Reading Room
          </Link>
        </div>
      </div>,
    );
  }

  // 5. Loading or failed server client/redirect_uri verification
  if (contextQuery.isLoading) {
    return renderShell(
      <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
        <BookLoader size="md" />
        <p className="font-sans text-xs text-on-surface-variant">
          Checking registered application details…
        </p>
      </div>,
    );
  }

  if (contextQuery.error || !contextQuery.data) {
    return renderShell(
      <div className="space-y-5">
        <OauthSealIllustration variant="warning" />
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-bold text-on-surface tracking-tight [text-wrap:balance]">
            Cannot Verify OAuth Application
          </h1>
          <p className="font-sans text-sm text-on-surface-variant leading-relaxed">
            {contextQuery.error?.message ||
              'The requesting client or redirect URI does not match an active OAuth application.'}
          </p>
        </div>
        <div className="pt-2">
          <Link
            to="/admin?tab=api"
            className={cn(
              buttonVariants({variant: 'outline'}),
              'rounded-lg text-xs font-semibold whitespace-nowrap shrink-0',
            )}
          >
            Open OAuth Applications
          </Link>
        </div>
      </div>,
    );
  }

  const {client, requestedScopes, isReadOnly, redirectUri} = contextQuery.data;
  const callbackHost = (() => {
    try {
      return new URL(redirectUri).host;
    } catch {
      return redirectUri;
    }
  })();

  return renderShell(
    <div className="space-y-6">
      <div className="space-y-2 pb-5 border-b border-outline-variant/30">
        <OauthSealIllustration variant="authorize" className="mb-2" />
        <div className="text-xs font-sans text-on-surface-variant flex flex-wrap items-center gap-1.5">
          <span className="font-mono">{client.id}</span>
          <span aria-hidden="true">·</span>
          <span>Callback {callbackHost}</span>
        </div>
        <h1 className="font-display text-2xl font-bold text-on-surface tracking-tight [text-wrap:balance]">
          Authorize {client.name}?
        </h1>
        {client.description && (
          <p className="font-sans text-xs text-on-surface-variant leading-relaxed">
            {client.description}
          </p>
        )}
      </div>

      <div className="space-y-4">
        <div className="space-y-2">
          <h2 className="font-sans text-xs font-semibold text-on-surface">
            What this application will be allowed to do
          </h2>
          <ul className="space-y-2">
            {requestedScopes.map(scopeItem => (
              <li
                key={scopeItem.scope}
                className="flex items-start gap-2.5 text-xs font-sans text-on-surface"
              >
                <Check className="w-4 h-4 text-tertiary shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold">{scopeItem.title}</span>{' '}
                  <span className="text-on-surface-variant">
                    — {scopeItem.description}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="pt-3 border-t border-outline-variant/30 space-y-1.5">
          <div className="flex items-start gap-2.5 text-xs font-sans text-on-surface-variant">
            <Lock className="w-4 h-4 text-on-surface-variant shrink-0 mt-0.5" />
            <span>
              {isReadOnly
                ? 'Read-only access — cannot add, edit, or delete books, libraries, reading statuses, or reviews.'
                : 'Cannot modify live bookshelves, delete books, approve staged drafts, or read your personal reading notes.'}
            </span>
          </div>
          <p className="text-[11px] font-sans text-on-surface-variant pl-6">
            Signed in as <span className="font-mono">{user.email}</span>. You
            can revoke access anytime from{' '}
            {isReadOnly
              ? 'your Profile menu → Connected Agents & Apps.'
              : 'Admin Dashboard → Public API & OAuth.'}
          </p>
        </div>
      </div>

      <div className="pt-4 border-t border-outline-variant/30 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
        <Button
          type="button"
          variant="outline"
          disabled={approveMutation.isPending || isRedirecting}
          onClick={handleCancelVerifiedRequest}
          className="h-10 px-4 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
        >
          Decline
        </Button>
        <Button
          type="button"
          disabled={!isOnline || approveMutation.isPending || isRedirecting}
          onClick={() => void handleApprove()}
          className="h-10 px-5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
        >
          {approveMutation.isPending || isRedirecting
            ? 'Authorizing…'
            : 'Authorize Application'}
        </Button>
      </div>
    </div>,
  );
}
