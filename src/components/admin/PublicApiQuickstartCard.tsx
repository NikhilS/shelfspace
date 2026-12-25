import {useMemo, useState} from 'react';
import {Link} from 'react-router-dom';
import {BookOpen, Check, Copy, Download, FileJson} from 'lucide-react';
import {toast} from 'sonner';
import {Button, buttonVariants} from '@/components/ui/button';
import {cn} from '@/lib/utils';
import {useAuth} from '../../stores/authStore';
import {trpc} from '../../lib/trpc';
import {
  getTabAriaProps,
  getTabPanelAriaProps,
  handleTablistKeyDown,
} from '../../lib/tablistA11y';

type SnippetTab = 'client_credentials' | 'authorization_code' | 'endpoints';

const QUICKSTART_TABS: ReadonlyArray<{id: SnippetTab; label: string}> = [
  {id: 'client_credentials', label: 'Client Credentials (curl)'},
  {id: 'authorization_code', label: 'Auth Code + PKCE (curl)'},
  {id: 'endpoints', label: 'Endpoints & Limits'},
];
const QUICKSTART_TAB_IDS: readonly SnippetTab[] = QUICKSTART_TABS.map(
  tab => tab.id,
);
const QUICKSTART_TAB_PREFIX = 'quickstart-flow';

export function PublicApiQuickstartCard() {
  const {user} = useAuth();
  const {data: oauthData} = trpc.oauth.listClients.useQuery();
  const {data: librariesData} = trpc.library.list.useQuery();

  const clients = oauthData?.clients ?? [];
  const editableLibraries = useMemo(() => {
    const allLibs = librariesData?.libraries ?? [];
    const userEmail = (user?.email || '').trim().toLowerCase();
    return allLibs.filter(lib => {
      if (lib.id.startsWith('virtual_')) {
        return false;
      }
      if (user?.uid && lib.ownerId === user.uid) {
        return true;
      }
      const role = userEmail ? lib.access?.[userEmail] : undefined;
      return role === 'owner' || role === 'editor';
    });
  }, [librariesData?.libraries, user?.email, user?.uid]);

  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [selectedLibraryId, setSelectedLibraryId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<SnippetTab>('client_credentials');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isDownloadingSpec, setIsDownloadingSpec] = useState(false);

  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://bookish.example.com';

  const effectiveClient =
    clients.find(c => c.id === selectedClientId) ?? clients[0] ?? null;
  const clientIdPlaceholder = effectiveClient?.id ?? '<YOUR_CLIENT_ID>';
  const callbackPlaceholder =
    effectiveClient?.redirectUris[0] ??
    'https://hooks.example.com/oauth/callback';

  const effectiveLibrary =
    editableLibraries.find(l => l.id === selectedLibraryId) ??
    editableLibraries[0] ??
    null;
  const libraryIdPlaceholder = effectiveLibrary?.id ?? '<LIBRARY_ID>';

  const openApiUrl = `${origin}/api/v1/openapi.json`;
  const discoveryUrl = `${origin}/.well-known/oauth-authorization-server`;

  const clientCredentialsTokenCurl = `curl -X POST "${origin}/api/oauth/token" \\
  -u "${clientIdPlaceholder}:<YOUR_CLIENT_SECRET>" \\
  -H "Content-Type: application/x-www-form-urlencoded" \\
  -d "grant_type=client_credentials&scope=staging%3Awrite"`;

  const listLibrariesCurl = `curl "${origin}/api/v1/libraries" \\
  -H "Authorization: Bearer <ACCESS_TOKEN>"`;

  const stageBooksCurl = `curl -X POST "${origin}/api/v1/libraries/${libraryIdPlaceholder}/staged-books" \\
  -H "Authorization: Bearer <ACCESS_TOKEN>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "sourceLabel": "Bookshop.org Order #84920",
    "autoEnrich": true,
    "books": [
      {
        "isbn": "978-1-63557-563-7",
        "format": "physical",
        "targetReadingStatus": "want_to_read",
        "sourceExternalId": "bookshop:order-84920:item-1"
      }
    ]
  }'`;

  const authCodeAuthorizeUrl = `${origin}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(
    clientIdPlaceholder,
  )}&redirect_uri=${encodeURIComponent(
    callbackPlaceholder,
  )}&scope=staging%3Awrite&state=xyz987&code_challenge=<PKCE_S256_CHALLENGE>&code_challenge_method=S256`;

  const authCodeExchangeCurl = `curl -X POST "${origin}/api/oauth/token" \\
  -u "${clientIdPlaceholder}:<YOUR_CLIENT_SECRET>" \\
  -H "Content-Type: application/x-www-form-urlencoded" \\
  -d "grant_type=authorization_code" \\
  -d "code=<AUTH_CODE>" \\
  -d "redirect_uri=${encodeURIComponent(callbackPlaceholder)}" \\
  -d "code_verifier=<PKCE_CODE_VERIFIER>"`;

  const copySnippet = async (text: string, key: string, label: string) => {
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
  };

  const handleDownloadOpenApi = async () => {
    setIsDownloadingSpec(true);
    try {
      const res = await fetch('/api/v1/openapi.json');
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const specText = await res.text();
      const blob = new Blob([specText], {type: 'application/json'});
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = 'bookish-staging-openapi-3.1.json';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
      toast.success('Downloaded OpenAPI 3.1 specification');
    } catch {
      toast.error('Unable to download OpenAPI specification');
    } finally {
      setIsDownloadingSpec(false);
    }
  };

  return (
    <section className="bg-surface-container-lowest rounded-2xl p-6 sm:p-8 border border-outline-variant/30 architectural-shadow space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-outline-variant/30">
        <div>
          <h2 className="section-heading">API Quickstart &amp; OpenAPI 3.1</h2>
          <p className="text-xs text-on-surface-variant mt-1 max-w-xl leading-relaxed">
            Pick an application and target library below to generate
            ready-to-run <code className="font-mono">curl</code> commands, or
            import the live OpenAPI 3.1 specification directly into your
            workflow tool.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            to="/developers"
            className={cn(
              buttonVariants({variant: 'outline'}),
              'h-9 px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0',
            )}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Public API Guide</span>
          </Link>
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              void copySnippet(openApiUrl, 'openapi-url', 'OpenAPI 3.1 URL')
            }
            className="h-9 px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {copiedKey === 'openapi-url' ? (
              <Check className="w-3.5 h-3.5 text-tertiary" />
            ) : (
              <FileJson className="w-3.5 h-3.5" />
            )}
            <span>Copy OpenAPI URL</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={isDownloadingSpec}
            onClick={() => void handleDownloadOpenApi()}
            className="h-9 px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {isDownloadingSpec ? 'Downloading…' : 'Download openapi.json'}
            </span>
          </Button>
        </div>
      </div>

      {/* Selectors + Segmented Flow Tabs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label
            htmlFor="quickstart-client-select"
            className="block text-xs font-semibold text-on-surface"
          >
            OAuth Client
          </label>
          <select
            id="quickstart-client-select"
            value={effectiveClient?.id ?? ''}
            onChange={e => setSelectedClientId(e.target.value)}
            className="w-full h-10 rounded-lg border border-outline-variant/60 bg-surface px-3 text-xs font-sans text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30"
          >
            {clients.length === 0 ? (
              <option value="">Register a client above to pre-fill ID</option>
            ) : (
              clients.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.id})
                </option>
              ))
            )}
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="quickstart-library-select"
            className="block text-xs font-semibold text-on-surface"
          >
            Target Library (Owner / Editor)
          </label>
          <select
            id="quickstart-library-select"
            value={effectiveLibrary?.id ?? ''}
            onChange={e => setSelectedLibraryId(e.target.value)}
            className="w-full h-10 rounded-lg border border-outline-variant/60 bg-surface px-3 text-xs font-sans text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30"
          >
            {editableLibraries.length === 0 ? (
              <option value="">No editable libraries found</option>
            ) : (
              editableLibraries.map(lib => (
                <option key={lib.id} value={lib.id}>
                  {lib.name} ({lib.id})
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="API quickstart flow examples"
        className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-surface-container border border-outline-variant/40"
      >
        {QUICKSTART_TABS.map(tab => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              {...getTabAriaProps(QUICKSTART_TAB_PREFIX, tab.id, active)}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={e =>
                handleTablistKeyDown(
                  e,
                  QUICKSTART_TAB_IDS,
                  activeTab,
                  setActiveTab,
                  {prefix: QUICKSTART_TAB_PREFIX},
                )
              }
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div {...getTabPanelAriaProps(QUICKSTART_TAB_PREFIX, activeTab)}>
        {activeTab === 'client_credentials' && (
          <div className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-on-surface">
                  01. Request a 1-hour Bearer Access Token
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void copySnippet(
                      clientCredentialsTokenCurl,
                      'cc-token',
                      'token curl command',
                    )
                  }
                  className="h-7 px-2.5 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'cc-token' ? (
                    <Check className="w-3.5 h-3.5 text-tertiary" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy</span>
                </Button>
              </div>
              <pre
                tabIndex={0}
                className="rounded-xl bg-surface-container p-4 text-xs font-mono text-on-surface overflow-x-auto leading-relaxed border border-outline-variant/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                <code>{clientCredentialsTokenCurl}</code>
              </pre>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-on-surface">
                  02. List Editable Destination Libraries (Optional Discovery)
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void copySnippet(
                      listLibrariesCurl,
                      'list-libs-curl',
                      'list libraries curl command',
                    )
                  }
                  className="h-7 px-2.5 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'list-libs-curl' ? (
                    <Check className="w-3.5 h-3.5 text-tertiary" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy</span>
                </Button>
              </div>
              <pre
                tabIndex={0}
                className="rounded-xl bg-surface-container p-4 text-xs font-mono text-on-surface overflow-x-auto leading-relaxed border border-outline-variant/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                <code>{listLibrariesCurl}</code>
              </pre>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-on-surface">
                  03. Stage Purchased Books Idempotently
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void copySnippet(
                      stageBooksCurl,
                      'stage-curl',
                      'staging curl command',
                    )
                  }
                  className="h-7 px-2.5 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'stage-curl' ? (
                    <Check className="w-3.5 h-3.5 text-tertiary" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy</span>
                </Button>
              </div>
              <pre
                tabIndex={0}
                className="rounded-xl bg-surface-container p-4 text-xs font-mono text-on-surface overflow-x-auto leading-relaxed border border-outline-variant/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                <code>{stageBooksCurl}</code>
              </pre>
            </div>
          </div>
        )}

        {activeTab === 'authorization_code' && (
          <div className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-on-surface">
                  01. Direct Browser to PKCE S256 Consent Screen
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void copySnippet(
                      authCodeAuthorizeUrl,
                      'ac-url',
                      'authorization URL',
                    )
                  }
                  className="h-7 px-2.5 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'ac-url' ? (
                    <Check className="w-3.5 h-3.5 text-tertiary" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy</span>
                </Button>
              </div>
              <pre
                tabIndex={0}
                className="rounded-xl bg-surface-container p-4 text-xs font-mono text-on-surface overflow-x-auto leading-relaxed border border-outline-variant/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                <code>{authCodeAuthorizeUrl}</code>
              </pre>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-on-surface">
                  02. Exchange Single-Use Code + Verifier for Access &amp;
                  Refresh Tokens
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void copySnippet(
                      authCodeExchangeCurl,
                      'ac-exchange',
                      'code exchange curl command',
                    )
                  }
                  className="h-7 px-2.5 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'ac-exchange' ? (
                    <Check className="w-3.5 h-3.5 text-tertiary" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy</span>
                </Button>
              </div>
              <pre
                tabIndex={0}
                className="rounded-xl bg-surface-container p-4 text-xs font-mono text-on-surface overflow-x-auto leading-relaxed border border-outline-variant/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                <code>{authCodeExchangeCurl}</code>
              </pre>
            </div>
          </div>
        )}

        {activeTab === 'endpoints' && (
          <div className="divide-y divide-outline-variant/30 text-xs">
            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="font-semibold text-on-surface">
                List Editable Libraries
              </span>
              <code className="font-mono text-on-surface-variant">
                GET {origin}/api/v1/libraries
              </code>
            </div>
            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="font-semibold text-on-surface">
                Stage Draft Books
              </span>
              <code className="font-mono text-on-surface-variant">
                POST {origin}
                /api/v1/libraries/&#123;libraryId&#125;/staged-books
              </code>
            </div>
            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="font-semibold text-on-surface">
                OAuth 2.0 Token &amp; Revocation
              </span>
              <code className="font-mono text-on-surface-variant">
                POST {origin}/api/oauth/token · POST {origin}/api/oauth/revoke
              </code>
            </div>
            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="font-semibold text-on-surface">
                RFC 8414 Discovery Metadata
              </span>
              <code className="font-mono text-on-surface-variant">
                GET {discoveryUrl}
              </code>
            </div>
            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="font-semibold text-on-surface">
                Operational Limits
              </span>
              <span className="font-mono tabular-nums text-on-surface-variant">
                60 requests/min per client · 50 books/request · 1h access TTL ·
                90d rotating refresh TTL
              </span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
