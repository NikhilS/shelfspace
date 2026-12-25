import {useMemo, useState} from 'react';
import {Link} from 'react-router-dom';
import {motion} from 'motion/react';
import {ArrowRight, Check, Copy, ExternalLink, FileText} from 'lucide-react';
import {toast} from 'sonner';
import {Button, buttonVariants} from '@/components/ui/button';
import {cn} from '@/lib/utils';
import {useAuth} from '../stores/authStore';
import {useAppPermissions} from '../hooks/useAppPermissions';
import {SkipToContentLink} from '../components/layout/SkipToContentLink';
import {
  buildAgentHandoffPrompt,
  buildPublicApiCodeExamples,
  buildPublicApiMarkdownGuide,
  normalizeGuideBaseUrl,
} from '../lib/publicApiGuide';
import {ApiSchemaAndExamplesSection} from './developers/ApiSchemaAndExamplesSection';
import {
  getTabAriaProps,
  getTabPanelAriaProps,
  handleTablistKeyDown,
} from '../lib/tablistA11y';

type OauthFlowTab = 'client_credentials' | 'authorization_code';

const OAUTH_FLOW_TABS: ReadonlyArray<{id: OauthFlowTab; label: string}> = [
  {id: 'client_credentials', label: 'Client Credentials'},
  {id: 'authorization_code', label: 'Auth Code + PKCE'},
];
const OAUTH_FLOW_TAB_IDS: readonly OauthFlowTab[] = OAUTH_FLOW_TABS.map(
  tab => tab.id,
);
const OAUTH_FLOW_TAB_PREFIX = 'public-api-oauth-flow';

export function ApiGettingStartedView() {
  const {user, signIn} = useAuth();
  const {isAdmin} = useAppPermissions();

  const [oauthFlowTab, setOauthFlowTab] =
    useState<OauthFlowTab>('client_credentials');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin = useMemo(() => {
    if (typeof window !== 'undefined' && window.location.origin) {
      return normalizeGuideBaseUrl(window.location.origin);
    }
    return 'https://bookish.example.com';
  }, []);

  const agentPrompt = useMemo(() => buildAgentHandoffPrompt(origin), [origin]);
  const markdownGuide = useMemo(
    () => buildPublicApiMarkdownGuide(origin),
    [origin],
  );
  const examples = useMemo(() => buildPublicApiCodeExamples(origin), [origin]);

  const copyText = (text: string, key: string, label: string) => {
    void (async () => {
      try {
        await navigator.clipboard.writeText(text);
        setCopiedKey(key);
        toast.success(`Copied ${label}`);
        window.setTimeout(() => {
          setCopiedKey(current => (current === key ? null : current));
        }, 1800);
      } catch {
        toast.error(`Unable to copy ${label}`);
      }
    })();
  };

  const machineEndpoints = [
    {
      key: 'guide-md',
      label: 'Plain-Markdown API Guide',
      note: 'Zero-JS Markdown for Claude Code, Cursor, Codex & WebFetch',
      href: '/api/v1/guide.md',
      fullUrl: `${origin}/api/v1/guide.md`,
    },
    {
      key: 'llms-txt',
      label: 'Standard /llms.txt Index',
      note: 'Identical self-contained Markdown walkthrough & examples',
      href: '/llms.txt',
      fullUrl: `${origin}/llms.txt`,
    },
    {
      key: 'openapi-json',
      label: 'OpenAPI 3.1.0 Contract',
      note: 'Generated directly from shared server Zod v4 schemas',
      href: '/api/v1/openapi.json',
      fullUrl: `${origin}/api/v1/openapi.json`,
    },
    {
      key: 'oauth-discovery',
      label: 'RFC 8414 OAuth Discovery',
      note: 'Issuer, token, revocation, PKCE S256 & staging:write metadata',
      href: '/.well-known/oauth-authorization-server',
      fullUrl: `${origin}/.well-known/oauth-authorization-server`,
    },
  ];

  return (
    <div className="bg-background text-on-background font-sans antialiased selection:bg-primary/20 selection:text-primary min-h-screen flex flex-col overflow-x-hidden">
      <SkipToContentLink />
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 w-full z-30 bg-background/92 backdrop-blur-xl border-b border-outline-variant/60">
        <div className="flex items-center justify-between gap-8 h-16 px-4 sm:px-6 lg:px-8 w-full max-w-[1280px] mx-auto">
          <Link
            to={user ? '/' : '/login'}
            className="font-brand italic text-2xl sm:text-[28px] font-bold tracking-tight text-primary leading-none whitespace-nowrap shrink-0"
          >
            book(ish)
          </Link>

          <nav
            aria-label="API guide sections"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-on-surface-variant"
          >
            <a
              href="#for-agents"
              className="hover:text-on-surface hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              For Agents
            </a>
            <a
              href="#walkthrough"
              className="hover:text-on-surface hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Walkthrough
            </a>
            <a
              href="#schema"
              className="hover:text-on-surface hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Request Schema
            </a>
            <a
              href="#examples"
              className="hover:text-on-surface hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Code Examples
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            {user && isAdmin ? (
              <Link
                to="/admin?tab=api"
                className={cn(
                  buttonVariants({variant: 'editorial'}),
                  'bg-primary text-on-primary hover:bg-primary/90 font-sans text-xs sm:text-sm font-semibold px-4 sm:px-5 rounded-lg shadow-elevation-1 whitespace-nowrap shrink-0',
                )}
              >
                <span>Manage OAuth Clients</span>
                <ArrowRight className="w-4 h-4 ml-1.5" />
              </Link>
            ) : user ? (
              <Link
                to="/"
                className={cn(
                  buttonVariants({variant: 'editorial'}),
                  'bg-primary text-on-primary hover:bg-primary/90 font-sans text-xs sm:text-sm font-semibold px-4 sm:px-5 rounded-lg shadow-elevation-1 whitespace-nowrap shrink-0',
                )}
              >
                <span>Open Reading Room</span>
                <ArrowRight className="w-4 h-4 ml-1.5" />
              </Link>
            ) : (
              <Button
                type="button"
                onClick={signIn}
                variant="editorial"
                className="bg-primary text-on-primary hover:bg-primary/90 font-sans text-xs sm:text-sm font-semibold px-4 sm:px-5 rounded-lg shadow-elevation-1 whitespace-nowrap shrink-0"
              >
                <span>Sign In</span>
                <ArrowRight className="w-4 h-4 ml-1.5" />
              </Button>
            )}
          </div>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="flex-grow w-full focus:outline-none"
      >
        {/* SECTION 1: HERO + AGENT HANDOFF STUDIO */}
        <section
          id="for-agents"
          className="w-full max-w-[1160px] mx-auto px-6 sm:px-10 pt-12 sm:pt-16 pb-14 sm:pb-18 scroll-mt-20"
        >
          <div className="max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-xs font-sans font-medium text-on-surface-variant">
              <span className="text-tertiary font-semibold">
                Public Staging API
              </span>
              <span aria-hidden="true">·</span>
              <span>OAuth 2.0</span>
              <span aria-hidden="true">·</span>
              <span>OpenAPI 3.1.0</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">staging:write</span>
            </div>

            <h1 className="font-serif text-3xl sm:text-5xl lg:text-[50px] font-bold text-on-surface leading-[1.1] tracking-tight mt-3 [text-wrap:balance]">
              Getting started with the{' '}
              <span className="text-tertiary">book(ish) Staging API.</span>
            </h1>

            <p className="font-sans text-base sm:text-lg text-on-surface-variant leading-relaxed mt-4 max-w-2xl">
              Connect an email receipt scanner, script, or automation workflow
              to discover your editable libraries and stage newly purchased
              books for review. External OAuth tokens are strictly scoped to
              listing destination library names and staging draft books—so
              automated scripts never touch your live shelves directly.
            </p>
          </div>

          {/* Agent Handoff Studio Card */}
          <div
            data-testid="agent-handoff-card"
            className="mt-9 bento-card rounded-2xl overflow-hidden shadow-elevation-1"
          >
            <div className="p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-5 border-b border-outline-variant/60">
              <div className="max-w-2xl">
                <span className="metadata-eyebrow text-tertiary">
                  Built for Coding Agents
                </span>
                <h2 className="font-serif text-xl sm:text-2xl font-bold text-on-surface tracking-tight mt-1">
                  Point your agent at this page—or copy a ready-to-run prompt
                </h2>
                <p className="font-sans text-sm text-on-surface-variant leading-relaxed mt-1.5">
                  Non-JS agents fetching{' '}
                  <code className="font-mono text-xs text-on-surface">
                    {origin}/developers?format=md
                  </code>{' '}
                  (or sending{' '}
                  <code className="font-mono text-xs text-on-surface">
                    Accept: text/markdown
                  </code>
                  ) receive the entire specification as clean Markdown with your
                  instance URL pre-filled.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <Button
                  type="button"
                  variant="editorial"
                  onClick={() =>
                    copyText(agentPrompt, 'agent-prompt', 'agent prompt')
                  }
                  className="bg-primary text-on-primary hover:bg-primary/90 h-10 px-4 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-2 whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'agent-prompt' ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  <span>Copy Agent Prompt</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    copyText(
                      markdownGuide,
                      'full-markdown-spec',
                      'full Markdown API guide',
                    )
                  }
                  className="h-10 px-4 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-2 whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'full-markdown-spec' ? (
                    <Check className="w-4 h-4 text-tertiary" />
                  ) : (
                    <FileText className="w-4 h-4" />
                  )}
                  <span>Copy Full Markdown Spec</span>
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-outline-variant/60">
              {/* Left: Copyable Agent Prompt */}
              <div className="lg:col-span-7 p-6 sm:p-7">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-xs font-sans font-semibold text-on-surface">
                    Ready-to-paste prompt for Claude Code, Cursor, Codex, or
                    Gemini
                  </span>
                  <span className="font-mono tabular-nums text-xs text-on-surface-variant">
                    4 env vars
                  </span>
                </div>
                <pre
                  tabIndex={0}
                  className="text-xs font-mono text-on-surface-variant whitespace-pre-wrap leading-relaxed overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded-md"
                >
                  <code>{agentPrompt}</code>
                </pre>
              </div>

              {/* Right: Machine-Readable Discovery URLs */}
              <div className="lg:col-span-5 divide-y divide-outline-variant/40">
                {machineEndpoints.map(ep => (
                  <div
                    key={ep.key}
                    className="px-6 py-4 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <a
                          href={ep.href}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs font-sans font-semibold text-on-surface hover:text-tertiary transition-colors inline-flex items-center gap-1"
                        >
                          <span>{ep.label}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      </div>
                      <p className="text-xs text-on-surface-variant mt-0.5">
                        {ep.note}
                      </p>
                      <code className="block font-mono text-[11px] text-on-surface mt-1.5 truncate">
                        {ep.fullUrl}
                      </code>
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Copy ${ep.label} URL`}
                      onClick={() => copyText(ep.fullUrl, ep.key, ep.label)}
                      className="h-8 px-2.5 rounded-md text-xs shrink-0"
                    >
                      {copiedKey === ep.key ? (
                        <Check className="w-3.5 h-3.5 text-tertiary" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: 4-STEP WALKTHROUGH */}
        <section
          id="walkthrough"
          className="w-full max-w-[1160px] mx-auto px-6 sm:px-10 py-14 sm:py-18 border-t border-outline-variant/60 scroll-mt-20"
        >
          <div className="max-w-2xl">
            <span className="metadata-eyebrow text-tertiary">
              Step-by-Step Walkthrough
            </span>
            <h2 className="font-serif text-2xl sm:text-3xl font-bold text-on-surface tracking-tight mt-2 [text-wrap:balance]">
              Four steps from purchase email to your Staging Queue
            </h2>
            <p className="font-sans text-sm sm:text-base text-on-surface-variant leading-relaxed mt-2.5">
              Every API-staged book flows through the exact enrichment, cover
              resolution, and duplicate detection pipeline as books staged from
              the book(ish) web interface.
            </p>
          </div>

          <div className="mt-10 divide-y divide-outline-variant/60 border-y border-outline-variant/60">
            {/* STEP 01 */}
            <div className="py-8 sm:py-10 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10">
              <div className="lg:col-span-5">
                <h3 className="font-serif text-lg sm:text-xl font-bold text-on-surface tracking-tight">
                  01. Register OAuth credentials
                </h3>
                <p className="font-sans text-sm text-on-surface-variant leading-relaxed mt-2">
                  Platform administrators register OAuth 2.0 applications in{' '}
                  <strong className="font-semibold text-on-surface">
                    Admin Dashboard → Public API &amp; OAuth
                  </strong>
                  . Save your one-time client secret—you can optionally pin a{' '}
                  <code className="font-mono text-xs">BOOKISH_LIBRARY_ID</code>{' '}
                  or let your agent discover libraries by name in Step 03.
                </p>
              </div>
              <div className="lg:col-span-7">
                <pre
                  tabIndex={0}
                  className="rounded-xl bg-surface-container p-4 sm:p-5 text-xs font-mono text-on-surface overflow-x-auto leading-relaxed border border-outline-variant/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                >
                  <code>{`export BOOKISH_BASE_URL="${origin}"
export BOOKISH_CLIENT_ID="bk_client_..."
export BOOKISH_CLIENT_SECRET="bk_cs_..."   # Keep server-side; never commit
# Optional — omit to discover libraries dynamically via GET /api/v1/libraries:
export BOOKISH_LIBRARY_NAME="Home Library"`}</code>
                </pre>
              </div>
            </div>

            {/* STEP 02 */}
            <div className="py-8 sm:py-10 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10">
              <div className="lg:col-span-5">
                <h3 className="font-serif text-lg sm:text-xl font-bold text-on-surface tracking-tight">
                  02. Authenticate via OAuth 2.0
                </h3>
                <p className="font-sans text-sm text-on-surface-variant leading-relaxed mt-2">
                  Use{' '}
                  <strong className="font-semibold text-on-surface">
                    Client Credentials
                  </strong>{' '}
                  for headless scripts, cron jobs, and email scanners, or{' '}
                  <strong className="font-semibold text-on-surface">
                    Authorization Code with S256 PKCE
                  </strong>{' '}
                  for 3-legged workflow tools that need rotating 90-day refresh
                  tokens.
                </p>

                <div
                  role="tablist"
                  aria-label="OAuth 2.0 grant flow"
                  className="mt-4 inline-flex items-center gap-1 p-1 rounded-lg bg-surface-container border border-outline-variant/50"
                >
                  {OAUTH_FLOW_TABS.map(tab => {
                    const active = oauthFlowTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        {...getTabAriaProps(
                          OAUTH_FLOW_TAB_PREFIX,
                          tab.id,
                          active,
                        )}
                        onClick={() => setOauthFlowTab(tab.id)}
                        onKeyDown={e =>
                          handleTablistKeyDown(
                            e,
                            OAUTH_FLOW_TAB_IDS,
                            oauthFlowTab,
                            setOauthFlowTab,
                            {prefix: OAUTH_FLOW_TAB_PREFIX},
                          )
                        }
                        className={`relative px-3 py-1.5 rounded-md text-xs font-sans font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'text-on-surface'
                            : 'text-on-surface-variant hover:text-on-surface'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="public-api-oauth-flow-pill"
                            transition={{
                              type: 'spring',
                              stiffness: 500,
                              damping: 38,
                            }}
                            className="absolute inset-0 rounded-md bg-surface-container-lowest shadow-xs"
                            aria-hidden="true"
                          />
                        )}
                        <span className="relative z-10">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                {...getTabPanelAriaProps(OAUTH_FLOW_TAB_PREFIX, oauthFlowTab)}
                className="lg:col-span-7"
              >
                {oauthFlowTab === 'client_credentials' ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-on-surface-variant">
                      <span>
                        POST /api/oauth/token · 1-hour Bearer token (bk_at_…)
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          copyText(
                            examples.clientCredentialsTokenCurl,
                            'step2-cc-curl',
                            'OAuth token curl command',
                          )
                        }
                        className="h-7 px-2.5 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        {copiedKey === 'step2-cc-curl' ? (
                          <Check className="w-3.5 h-3.5 text-tertiary" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>Copy</span>
                      </Button>
                    </div>
                    <pre
                      tabIndex={0}
                      className="rounded-xl bg-surface-container p-4 sm:p-5 text-xs font-mono text-on-surface overflow-x-auto leading-relaxed border border-outline-variant/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                    >
                      <code>{examples.clientCredentialsTokenCurl}</code>
                    </pre>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2 text-xs text-on-surface-variant">
                      <span>
                        1. Authorize at /oauth/authorize (S256 PKCE) · 2.
                        Exchange single-use code
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          copyText(
                            `# Browser consent URL:\n${examples.authCodeAuthorizeUrl}\n\n# Token exchange:\n${examples.authCodeExchangeCurl}`,
                            'step2-pkce-curl',
                            'PKCE flow commands',
                          )
                        }
                        className="h-7 px-2.5 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        {copiedKey === 'step2-pkce-curl' ? (
                          <Check className="w-3.5 h-3.5 text-tertiary" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>Copy</span>
                      </Button>
                    </div>
                    <pre
                      tabIndex={0}
                      className="rounded-xl bg-surface-container p-4 sm:p-5 text-xs font-mono text-on-surface overflow-x-auto leading-relaxed border border-outline-variant/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                    >
                      <code>{`# 1. Direct browser to S256 PKCE consent screen\n${examples.authCodeAuthorizeUrl}\n\n# 2. Exchange 5-minute code for 1h access + 90d rotating refresh token\n${examples.authCodeExchangeCurl}`}</code>
                    </pre>
                  </div>
                )}
              </div>
            </div>

            {/* STEP 03 */}
            <div className="py-8 sm:py-10 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10">
              <div className="lg:col-span-5">
                <h3 className="font-serif text-lg sm:text-xl font-bold text-on-surface tracking-tight">
                  03. Discover editable libraries &amp; stage books idempotently
                </h3>
                <p className="font-sans text-sm text-on-surface-variant leading-relaxed mt-2">
                  Call{' '}
                  <code className="font-mono text-xs text-on-surface">
                    GET /api/v1/libraries
                  </code>{' '}
                  to look up the destination{' '}
                  <code className="font-mono text-xs">libraryId</code> by human
                  name (only libraries where you are Owner or Editor are
                  returned). Then post an{' '}
                  <code className="font-mono text-xs">isbn</code> or{' '}
                  <code className="font-mono text-xs">title</code> +{' '}
                  <code className="font-mono text-xs">author</code> with a
                  deterministic{' '}
                  <code className="font-mono text-xs">sourceExternalId</code>{' '}
                  per receipt line item.
                </p>
              </div>
              <div className="lg:col-span-7 space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs text-on-surface-variant">
                    <span>
                      GET /api/v1/libraries · Resolve destination libraryId by
                      name
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        copyText(
                          examples.listLibrariesCurl,
                          'step3-list-libs-curl',
                          'list libraries curl command',
                        )
                      }
                      className="h-7 px-2.5 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      {copiedKey === 'step3-list-libs-curl' ? (
                        <Check className="w-3.5 h-3.5 text-tertiary" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>Copy</span>
                    </Button>
                  </div>
                  <pre
                    tabIndex={0}
                    className="rounded-xl bg-surface-container p-4 text-xs font-mono text-on-surface overflow-x-auto leading-relaxed border border-outline-variant/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                  >
                    <code>{examples.listLibrariesCurl}</code>
                  </pre>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs text-on-surface-variant">
                    <span>
                      POST /api/v1/libraries/&#123;libraryId&#125;/staged-books
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        copyText(
                          examples.stageBooksCurl,
                          'step3-stage-curl',
                          'staging curl command',
                        )
                      }
                      className="h-7 px-2.5 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      {copiedKey === 'step3-stage-curl' ? (
                        <Check className="w-3.5 h-3.5 text-tertiary" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>Copy</span>
                    </Button>
                  </div>
                  <pre
                    tabIndex={0}
                    className="rounded-xl bg-surface-container p-4 sm:p-5 text-xs font-mono text-on-surface overflow-x-auto leading-relaxed border border-outline-variant/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                  >
                    <code>{examples.stageBooksCurl}</code>
                  </pre>
                </div>
              </div>
            </div>

            {/* STEP 04 */}
            <div className="py-8 sm:py-10 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10">
              <div className="lg:col-span-5">
                <h3 className="font-serif text-lg sm:text-xl font-bold text-on-surface tracking-tight">
                  04. Review &amp; approve in your Staging Queue
                </h3>
                <p className="font-sans text-sm text-on-surface-variant leading-relaxed mt-2">
                  Drafts appear in{' '}
                  <code className="font-mono text-xs">
                    /library/&#123;libraryId&#125;/staging
                  </code>{' '}
                  with your{' '}
                  <code className="font-mono text-xs">sourceLabel</code>, cover
                  art, and live duplicate checks. Approve in one click to place
                  the book on your shelf (and optionally mark it{' '}
                  <em>Want to Read</em>), or dismiss receipts you bought as
                  gifts.
                </p>
              </div>
              <div className="lg:col-span-7 flex items-center">
                <div className="w-full rounded-xl bg-surface-container-low border border-outline-variant/60 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-on-surface-variant">
                      <span className="font-semibold text-on-surface">
                        Piranesi
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Susanna Clarke</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        9781635575637
                      </span>
                    </div>
                    <p className="text-xs text-on-surface-variant mt-1">
                      Staged via API · Bookshop.org Order #84920 · Enriched with
                      cover &amp; duplicate check
                    </p>
                  </div>

                  {user && isAdmin ? (
                    <Link
                      to="/admin?tab=api"
                      className={cn(
                        buttonVariants({variant: 'outline', size: 'sm'}),
                        'rounded-lg text-xs font-semibold whitespace-nowrap shrink-0',
                      )}
                    >
                      Open API Studio
                    </Link>
                  ) : (
                    <span className="font-mono text-xs text-tertiary whitespace-nowrap shrink-0">
                      Human approval required
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTIONS 3 & 4: SCHEMA LEDGER + WORKER EXAMPLES */}
        <ApiSchemaAndExamplesSection
          origin={origin}
          copiedKey={copiedKey}
          onCopy={copyText}
        />
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="py-8 border-t border-outline-variant/60 bg-surface-container-low/50">
        <div className="max-w-[1280px] mx-auto px-6 sm:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs font-sans text-on-surface-variant">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
            <Link
              to={user ? '/' : '/login'}
              className="font-brand italic text-lg font-bold text-primary leading-none"
            >
              book(ish)
            </Link>
            <span aria-hidden="true">·</span>
            <a
              href="/llms.txt"
              className="hover:text-on-surface underline-offset-4 hover:underline transition-colors"
            >
              llms.txt
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="/api/v1/guide.md"
              className="hover:text-on-surface underline-offset-4 hover:underline transition-colors"
            >
              Markdown Spec
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="/api/v1/openapi.json"
              className="hover:text-on-surface underline-offset-4 hover:underline transition-colors"
            >
              OpenAPI 3.1
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="/.well-known/oauth-authorization-server"
              className="hover:text-on-surface underline-offset-4 hover:underline transition-colors"
            >
              OAuth Discovery
            </a>
          </div>
          <span className="font-mono tabular-nums">
            © {new Date().getFullYear()} book(ish)
          </span>
        </div>
      </footer>
    </div>
  );
}
