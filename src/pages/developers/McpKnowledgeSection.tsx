import {useMemo} from 'react';
import {Check, Copy} from 'lucide-react';
import {Button} from '../../components/ui/button';
import {buildPublicApiCodeExamples} from '../../lib/publicApiGuide';

export interface McpKnowledgeSectionProps {
  origin: string;
  copiedKey: string | null;
  onCopy: (text: string, key: string, label: string) => void;
}

interface McpToolRow {
  name: string;
  scope: string;
  summary: string;
}

interface KnowledgeEndpointRow {
  method: string;
  path: string;
  scope: string;
  summary: string;
}

const MCP_TOOLS: McpToolRow[] = [
  {
    name: 'get_reader_profile',
    scope: 'reading:read',
    summary:
      'Compact (~2–4 KB) reader snapshot: summary counts, currently reading, recent manual finishes, favorites, taste signals, and themes.',
  },
  {
    name: 'search_personal_books',
    scope: 'libraries:read | reading:read',
    summary:
      'Accent-folded Unicode & ISBN search across owned libraries and/or reading history (scope: all | owned | read).',
  },
  {
    name: 'list_owned_libraries',
    scope: 'libraries:read | staging:read',
    summary:
      'Lists non-virtual libraries where the user is Owner or Editor (excludes viewer-only shelves and virtual lists).',
  },
  {
    name: 'list_owned_books',
    scope: 'libraries:read',
    summary:
      'Lists owned books in one library or across all editable libraries (libraryId: "-"), with BASIC/FULL view and filters.',
  },
  {
    name: 'get_book',
    scope: 'libraries:read',
    summary:
      'Fetches full metadata for one owned book (synopsis, authorBio, geo/temporal metadata, plus own review when reading:read is granted).',
  },
  {
    name: 'list_reading_history',
    scope: 'reading:read',
    summary:
      'Filterable reading states, star ratings, ownership flag, and personal reviews (finishedAfter/Before excludes bulk backlog reads).',
  },
  {
    name: 'get_reading_themes',
    scope: 'reading:read',
    summary:
      'Precomputed thematic reading clusters with theses and book lists (raw UMAP coordinates & embeddings stripped).',
  },
];

const MCP_RESOURCES = [
  {
    uri: 'bookish://me/reading-profile',
    scope: 'reading:read',
    description: 'Compact personal reader profile, taste signals, and themes.',
  },
  {
    uri: 'bookish://me/currently-reading',
    scope: 'reading:read',
    description: 'Books the user is actively reading right now.',
  },
  {
    uri: 'bookish://me/themes',
    scope: 'reading:read',
    description: 'Precomputed thematic clusters across reading history.',
  },
];

const KNOWLEDGE_REST_ENDPOINTS: KnowledgeEndpointRow[] = [
  {
    method: 'GET',
    path: '/api/v1/users/me/readingProfile',
    scope: 'reading:read',
    summary: 'Compact reader profile, taste signals & themes (AIP-131)',
  },
  {
    method: 'GET',
    path: '/api/v1/users/me/readingStates',
    scope: 'reading:read',
    summary:
      'Paginated reading history & reviews (status, minRating, hasReview, ownership, finishedAfter/Before, view=BASIC|FULL)',
  },
  {
    method: 'GET',
    path: '/api/v1/users/me/readingStates/{stateKey}',
    scope: 'reading:read',
    summary: 'Single reading state with full reviewText (default view=FULL)',
  },
  {
    method: 'GET',
    path: '/api/v1/users/me/constellation',
    scope: 'reading:read',
    summary: 'Precomputed thematic reading clusters (coordinate-free)',
  },
  {
    method: 'GET',
    path: '/api/v1/libraries/{libraryId}/books',
    scope: 'libraries:read',
    summary:
      'Owned books in one library or "-" across all editable libraries (view=BASIC|FULL, author, primaryGenre, series, isbn, format)',
  },
  {
    method: 'GET',
    path: '/api/v1/libraries/{libraryId}/books:search',
    scope: 'libraries:read | reading:read',
    summary:
      'Accent-folded Unicode & ISBN local search (supports "-", query, scope=all|owned|read)',
  },
  {
    method: 'GET',
    path: '/api/v1/libraries/{libraryId}/books/{bookId}',
    scope: 'libraries:read',
    summary: 'Single owned book with full synopsis, authorBio & metadata',
  },
];

export function McpKnowledgeSection({
  origin,
  copiedKey,
  onCopy,
}: McpKnowledgeSectionProps) {
  const examples = useMemo(() => buildPublicApiCodeExamples(origin), [origin]);
  const mcpUrl = `${origin}/mcp`;

  return (
    <section
      id="mcp"
      className="w-full max-w-[1160px] mx-auto px-6 sm:px-10 py-14 sm:py-18 border-t border-outline-variant/60 scroll-mt-20"
    >
      <div className="max-w-3xl">
        <span className="metadata-eyebrow text-tertiary">
          Personal Knowledge Base &amp; Remote MCP
        </span>
        <h2 className="font-display text-2xl sm:text-3xl font-bold text-on-surface tracking-tight mt-2 [text-wrap:balance]">
          Connect AI assistants directly over Streamable HTTP MCP
        </h2>
        <p className="font-sans text-sm sm:text-base text-on-surface-variant leading-relaxed mt-2.5">
          Give Claude, Cursor, Antigravity, or custom agents strictly read-only
          access to your owned books (
          <code className="font-mono text-xs text-on-surface">
            libraries:read
          </code>
          ) and personal reading history, ratings, reviews, and taste profile (
          <code className="font-mono text-xs text-on-surface">
            reading:read
          </code>
          ). Any allowlisted reader can connect with zero manual client setup
          via{' '}
          <strong className="font-semibold text-on-surface">
            OAuth 2.1 + S256 PKCE + RFC 7591 Dynamic Client Registration
          </strong>
          , and revoke sessions anytime in{' '}
          <strong className="font-semibold text-on-surface">
            Profile → Connected Agents &amp; Apps
          </strong>
          .
        </p>
      </div>

      {/* MCP Endpoint & Client Config */}
      <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 bento-card rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-outline-variant/60 flex items-center justify-between gap-2">
            <span className="font-sans text-xs font-semibold text-on-surface">
              MCP Client Configuration
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                onCopy(
                  examples.mcpServerConfigJson,
                  'mcp-client-config',
                  'MCP client config JSON',
                )
              }
              className="h-7 px-2.5 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {copiedKey === 'mcp-client-config' ? (
                <Check className="w-3.5 h-3.5 text-tertiary" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>Copy JSON</span>
            </Button>
          </div>
          <pre
            tabIndex={0}
            className="p-4 sm:p-5 text-xs font-mono text-on-surface overflow-x-auto leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50"
          >
            <code>{examples.mcpServerConfigJson}</code>
          </pre>
          <div className="px-5 py-3.5 border-t border-outline-variant/40 space-y-1.5 text-xs font-sans text-on-surface-variant">
            <div className="flex items-center justify-between gap-2">
              <span>Endpoint (Stateless POST)</span>
              <code className="font-mono text-[11px] text-on-surface truncate">
                {mcpUrl}
              </code>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Protected Resource (RFC 9728)</span>
              <a
                href="/.well-known/oauth-protected-resource"
                target="_blank"
                rel="noreferrer"
                className="font-mono text-[11px] text-on-surface underline underline-offset-4 hover:text-tertiary truncate"
              >
                /.well-known/oauth-protected-resource
              </a>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Public PKCE Registration (RFC 7591)</span>
              <code className="font-mono text-[11px] text-on-surface truncate">
                POST /api/oauth/register
              </code>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 bento-card rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-outline-variant/60 flex items-center justify-between gap-2">
            <span className="font-sans text-xs font-semibold text-on-surface">
              7 Read-Only MCP Tools &amp; 3 MCP Resources
            </span>
            <span className="font-mono text-xs text-on-surface-variant">
              readOnlyHint: true
            </span>
          </div>
          <div
            tabIndex={0}
            className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50"
          >
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-outline-variant/60 text-xs font-sans font-semibold text-on-surface-variant">
                  <th className="py-2.5 px-5">Tool</th>
                  <th className="py-2.5 px-3">Scope</th>
                  <th className="py-2.5 px-5">Purpose</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/40 text-xs font-sans">
                {MCP_TOOLS.map(tool => (
                  <tr key={tool.name} className="align-top">
                    <td className="py-2.5 px-5 font-mono font-semibold text-on-surface whitespace-nowrap">
                      {tool.name}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-on-surface-variant whitespace-nowrap">
                      {tool.scope}
                    </td>
                    <td className="py-2.5 px-5 text-on-surface-variant leading-relaxed">
                      {tool.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-5 py-3.5 border-t border-outline-variant/60 bg-surface-container-low/50">
            <div className="text-[11px] font-sans font-semibold text-on-surface mb-1.5">
              MCP Resources (application/json)
            </div>
            <ul className="space-y-1 text-xs font-sans text-on-surface-variant">
              {MCP_RESOURCES.map(res => (
                <li
                  key={res.uri}
                  className="flex flex-wrap items-baseline gap-x-2"
                >
                  <code className="font-mono text-[11px] font-semibold text-on-surface">
                    {res.uri}
                  </code>
                  <span>— {res.description}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* Personal Knowledge Base REST Endpoints Table */}
      <div className="mt-6 bento-card rounded-2xl overflow-hidden">
        <div className="px-5 sm:px-6 py-3.5 border-b border-outline-variant/60 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-sans text-xs font-semibold text-on-surface">
            Companion Google AIP REST v1 Knowledge Base Endpoints
          </h3>
          <span className="font-mono text-xs text-on-surface-variant">
            Shared service with POST /mcp · Zero PII · AIP-157 &amp; AIP-159
          </span>
        </div>
        <div
          tabIndex={0}
          className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50"
        >
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-outline-variant/60 text-xs font-sans font-semibold text-on-surface-variant">
                <th className="py-2.5 px-5 sm:px-6">Endpoint</th>
                <th className="py-2.5 px-4">Required Scope</th>
                <th className="py-2.5 px-5 sm:px-6">Returns &amp; Filters</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/40 text-xs font-sans">
              {KNOWLEDGE_REST_ENDPOINTS.map(ep => (
                <tr key={ep.path} className="align-top">
                  <td className="py-3 px-5 sm:px-6 font-mono font-semibold text-on-surface whitespace-nowrap">
                    {ep.method} {ep.path}
                  </td>
                  <td className="py-3 px-4 font-mono text-[11px] text-on-surface-variant whitespace-nowrap">
                    {ep.scope}
                  </td>
                  <td className="py-3 px-5 sm:px-6 text-on-surface-variant leading-relaxed">
                    {ep.summary}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
