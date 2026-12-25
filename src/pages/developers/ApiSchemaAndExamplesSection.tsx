import {useMemo, useState} from 'react';
import {motion} from 'motion/react';
import {Check, Copy} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {buildPublicApiCodeExamples} from '../../lib/publicApiGuide';
import {
  getTabAriaProps,
  getTabPanelAriaProps,
  handleTablistKeyDown,
} from '../../lib/tablistA11y';

type ExampleLanguage = 'curl' | 'typescript' | 'python';

const WORKER_LANG_TABS: ReadonlyArray<{id: ExampleLanguage; label: string}> = [
  {id: 'typescript', label: 'TypeScript / Node.js'},
  {id: 'python', label: 'Python 3'},
  {id: 'curl', label: 'curl'},
];
const WORKER_LANG_TAB_IDS: readonly ExampleLanguage[] = WORKER_LANG_TABS.map(
  tab => tab.id,
);
const WORKER_LANG_TAB_PREFIX = 'public-api-guide-lang';

export interface ApiSchemaAndExamplesSectionProps {
  origin: string;
  copiedKey: string | null;
  onCopy: (text: string, key: string, label: string) => void;
}

interface SchemaFieldRow {
  field: string;
  type: string;
  requirement: string;
  description: string;
}

const BATCH_FIELDS: SchemaFieldRow[] = [
  {
    field: 'books',
    type: 'StageBookDraftItem[1..50]',
    requirement: 'Required',
    description:
      '1 to 50 draft books to stage. Each item must supply at least isbn or title.',
  },
  {
    field: 'sourceLabel',
    type: 'string (<= 300)',
    requirement: 'Optional',
    description:
      'Human-readable provenance shown on every draft card (for example "Bookshop.org Order #84920").',
  },
  {
    field: 'autoEnrich',
    type: 'boolean',
    requirement: 'Default true',
    description:
      'Fetches catalog details, high-resolution cover art, genre, and live-shelf duplicate checks automatically.',
  },
];

const BOOK_ITEM_FIELDS: SchemaFieldRow[] = [
  {
    field: 'isbn',
    type: 'string (<= 64)',
    requirement: 'isbn or title',
    description:
      'ISBN-10 or ISBN-13 (hyphens allowed). When present, book(ish) resolves title, author, and cover art automatically.',
  },
  {
    field: 'title',
    type: 'string (<= 500)',
    requirement: 'isbn or title',
    description:
      'Edition title. Required only when an ebook or audiobook receipt does not include an ISBN.',
  },
  {
    field: 'author',
    type: 'string (<= 500)',
    requirement: 'Optional',
    description:
      'Author byline. Filled from catalog lookup when omitted; falls back to "Unknown Author" if unresolved.',
  },
  {
    field: 'sourceExternalId',
    type: 'string (1..256)',
    requirement: 'Recommended',
    description:
      'Per-library idempotency key (no "/" or null bytes, e.g. "bookshop:84920:item-1"). Repeat calls return the existing draft and increment deduplicatedCount.',
  },
  {
    field: 'format',
    type: '"physical" | "digital"',
    requirement: 'Optional',
    description: 'Physical edition or digital ebook/audiobook.',
  },
  {
    field: 'targetReadingStatus',
    type: '"unset" | "want_to_read" | "reading" | "finished" | "abandoned"',
    requirement: 'Optional',
    description:
      'Reading Room shelf applied automatically once you approve the draft in the Staging Queue.',
  },
  {
    field:
      'publishedDate · pageCount · primaryGenre · series · coverUrl · synopsis',
    type: 'optional fields',
    requirement: 'Optional',
    description:
      'Pre-known edition details. Note: do not pass libraryId or source in JSON (strict additionalProperties: false).',
  },
];

const STATUS_ROWS = [
  {
    code: '200',
    meaning: 'OK',
    detail:
      'GET /api/v1/libraries returns { libraries: [{ id, name, role, pendingStagedCount }] } for libraries where you are Owner or Editor.',
  },
  {
    code: '201',
    meaning: 'Created',
    detail:
      'POST .../staged-books returns { staged, deduplicatedCount, pendingStagedCount }. Idempotent hits still return 201 with deduplicatedCount incremented.',
  },
  {
    code: '400',
    meaning: 'Bad Request',
    detail:
      'Missing both isbn and title, unrecognized JSON property, empty books array, or virtual library target.',
  },
  {
    code: '401',
    meaning: 'Unauthorized',
    detail:
      'Missing, expired (1h TTL), or revoked bk_at_... OAuth Bearer token. Includes WWW-Authenticate header.',
  },
  {
    code: '403',
    meaning: 'Forbidden',
    detail:
      'Token lacks staging:write scope or token owner is not an Owner or Editor of {libraryId}.',
  },
  {
    code: '404',
    meaning: 'Not Found',
    detail:
      'Target library does not exist, or caller invoked a non-staging /api/v1/* path.',
  },
  {
    code: '429',
    meaning: 'Too Many Requests',
    detail:
      'Exceeded 60 requests/min per OAuth client (or 30/min on /api/oauth/token). Honor Retry-After seconds.',
  },
];

const SAMPLE_RESPONSE_JSON = `{
  "staged": [
    {
      "id": "stg_01j8k2m4v9x3p7r",
      "title": "Piranesi",
      "author": "Susanna Clarke",
      "isbn": "9781635575637",
      "cleanIsbn": "9781635575637",
      "format": "physical",
      "targetReadingStatus": "want_to_read",
      "status": "pending",
      "source": "api",
      "sourceLabel": "Bookshop.org Order #84920",
      "sourceExternalId": "bookshop:order-84920:item-1",
      "enrichmentStatus": "enriched",
      "duplicateMatch": null,
      "createdAt": "2026-12-18T12:00:00.000Z",
      "updatedAt": "2026-12-18T12:00:00.000Z"
    }
  ],
  "deduplicatedCount": 0,
  "pendingStagedCount": 1
}`;

export function ApiSchemaAndExamplesSection({
  origin,
  copiedKey,
  onCopy,
}: ApiSchemaAndExamplesSectionProps) {
  const [activeLang, setActiveLang] = useState<ExampleLanguage>('typescript');
  const examples = useMemo(() => buildPublicApiCodeExamples(origin), [origin]);

  const activeSnippet = useMemo(() => {
    if (activeLang === 'curl') {
      return `# 1. Mint a 1-hour Bearer token\n${examples.clientCredentialsTokenCurl}\n\n# 2. Discover editable destination libraries\n${examples.listLibrariesCurl}\n\n# 3. Stage purchased books idempotently\n${examples.stageBooksCurl}`;
    }
    if (activeLang === 'python') {
      return examples.pythonWorker;
    }
    return examples.typescriptWorker;
  }, [activeLang, examples]);

  return (
    <>
      {/* SECTION 3: REQUEST & RESPONSE SCHEMA LEDGER */}
      <section
        id="schema"
        className="w-full max-w-[1160px] mx-auto px-6 sm:px-10 py-14 sm:py-18 border-t border-outline-variant/60 scroll-mt-20"
      >
        <div className="max-w-2xl">
          <span className="metadata-eyebrow text-tertiary">
            Contract &amp; Idempotency
          </span>
          <h2 className="font-serif text-2xl sm:text-3xl font-bold text-on-surface tracking-tight mt-2 [text-wrap:balance]">
            Two-endpoint JSON contract
          </h2>
          <p className="font-sans text-sm sm:text-base text-on-surface-variant leading-relaxed mt-2.5">
            Discover editable destination shelves via{' '}
            <code className="font-mono text-xs sm:text-sm text-on-surface">
              GET /api/v1/libraries
            </code>{' '}
            and submit draft books via{' '}
            <code className="font-mono text-xs sm:text-sm text-on-surface">
              POST /api/v1/libraries/&#123;libraryId&#125;/staged-books
            </code>
            —validated by the same Zod v4 schemas that generate{' '}
            <a
              href="/api/v1/openapi.json"
              className="text-on-surface underline underline-offset-4 hover:text-tertiary transition-colors font-mono text-xs sm:text-sm"
            >
              /api/v1/openapi.json
            </a>
            .
          </p>
        </div>

        {/* Endpoint 1: GET /api/v1/libraries */}
        <div className="mt-8 bento-card rounded-2xl overflow-hidden">
          <div className="px-5 sm:px-6 py-4 border-b border-outline-variant/60 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs font-sans text-on-surface-variant">
              <span className="font-mono font-semibold text-on-surface">
                GET /api/v1/libraries
              </span>
              <span aria-hidden="true">·</span>
              <span>Authorization: Bearer bk_at_…</span>
              <span aria-hidden="true">·</span>
              <span>Scope: staging:write</span>
            </div>
            <span className="font-mono tabular-nums text-xs text-on-surface-variant">
              200 OK · Owner &amp; Editor libraries only
            </span>
          </div>
          <div className="px-5 sm:px-6 py-4 text-xs sm:text-[13px] font-sans text-on-surface-variant leading-relaxed flex flex-col md:flex-row md:items-center justify-between gap-4">
            <p className="max-w-xl">
              Returns slim, PII-free summaries of every non-virtual library
              where the token owner is an{' '}
              <code className="font-mono text-on-surface">owner</code> or{' '}
              <code className="font-mono text-on-surface">editor</code>.
              Read-only viewer shelves and collaborator emails are never
              exposed.
            </p>
            <code className="font-mono tabular-nums text-xs text-on-surface whitespace-nowrap">
              &#123; libraries: [&#123; id, name, role, pendingStagedCount
              &#125;] &#125;
            </code>
          </div>
        </div>

        {/* Endpoint 2: POST /api/v1/libraries/{libraryId}/staged-books */}
        <div className="mt-6 bento-card rounded-2xl overflow-hidden">
          <div className="px-5 sm:px-6 py-4 border-b border-outline-variant/60 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs font-sans text-on-surface-variant">
              <span className="font-mono font-semibold text-on-surface">
                POST /api/v1/libraries/&#123;libraryId&#125;/staged-books
              </span>
              <span aria-hidden="true">·</span>
              <span>Authorization: Bearer bk_at_…</span>
              <span aria-hidden="true">·</span>
              <span>Scope: staging:write</span>
            </div>
            <span className="font-mono tabular-nums text-xs text-on-surface-variant">
              Content-Type: application/json
            </span>
          </div>

          <div
            tabIndex={0}
            className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50"
          >
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-outline-variant/60 text-xs font-sans font-semibold text-on-surface-variant">
                  <th className="py-3 px-5 sm:px-6">Field</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Rule</th>
                  <th className="py-3 px-5 sm:px-6">Behavior</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/40 text-xs sm:text-[13px] font-sans">
                {BATCH_FIELDS.map(row => (
                  <tr key={row.field} className="align-top">
                    <td className="py-3.5 px-5 sm:px-6 font-mono font-semibold text-on-surface whitespace-nowrap">
                      {row.field}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-on-surface-variant whitespace-nowrap">
                      {row.type}
                    </td>
                    <td className="py-3.5 px-4 text-on-surface font-medium whitespace-nowrap">
                      {row.requirement}
                    </td>
                    <td className="py-3.5 px-5 sm:px-6 text-on-surface-variant leading-relaxed">
                      {row.description}
                    </td>
                  </tr>
                ))}
                {BOOK_ITEM_FIELDS.map(row => (
                  <tr key={row.field} className="align-top">
                    <td className="py-3.5 px-5 sm:px-6 font-mono text-on-surface">
                      books[].{row.field}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-on-surface-variant">
                      {row.type}
                    </td>
                    <td className="py-3.5 px-4 text-on-surface font-medium whitespace-nowrap">
                      {row.requirement}
                    </td>
                    <td className="py-3.5 px-5 sm:px-6 text-on-surface-variant leading-relaxed">
                      {row.description}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Status Codes & Rate Limits */}
        <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-7 bento-card rounded-2xl overflow-hidden">
            <div className="px-5 sm:px-6 py-3.5 border-b border-outline-variant/60 flex items-center justify-between gap-2">
              <h3 className="font-sans text-xs font-semibold text-on-surface">
                HTTP Status Codes &amp; Rate Limits
              </h3>
              <span className="font-mono tabular-nums text-xs text-on-surface-variant">
                60 req/min · 50 books/batch
              </span>
            </div>
            <div className="divide-y divide-outline-variant/40">
              {STATUS_ROWS.map(row => (
                <div
                  key={row.code}
                  className="px-5 sm:px-6 py-3 flex items-baseline gap-4 text-xs sm:text-[13px]"
                >
                  <span className="font-mono tabular-nums font-semibold text-on-surface w-10 shrink-0">
                    {row.code}
                  </span>
                  <span className="font-sans font-semibold text-on-surface w-32 shrink-0">
                    {row.meaning}
                  </span>
                  <p className="font-sans text-on-surface-variant leading-relaxed">
                    {row.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 bento-card rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-outline-variant/60 flex items-center justify-between gap-2">
              <span className="font-sans text-xs font-semibold text-on-surface">
                201 Created Response
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  onCopy(
                    SAMPLE_RESPONSE_JSON,
                    'sample-201-response',
                    'sample 201 response',
                  )
                }
                className="h-7 px-2.5 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {copiedKey === 'sample-201-response' ? (
                  <Check className="w-3.5 h-3.5 text-tertiary" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>Copy</span>
              </Button>
            </div>
            <pre
              tabIndex={0}
              className="p-5 text-xs font-mono tabular-nums text-on-surface overflow-x-auto leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50"
            >
              <code>{SAMPLE_RESPONSE_JSON}</code>
            </pre>
          </div>
        </div>
      </section>

      {/* SECTION 4: COMPLETE WORKER IMPLEMENTATIONS */}
      <section
        id="examples"
        className="w-full max-w-[1160px] mx-auto px-6 sm:px-10 py-14 sm:py-18 border-t border-outline-variant/60 scroll-mt-20"
      >
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div className="max-w-2xl">
            <span className="metadata-eyebrow text-tertiary">
              Reference Workers
            </span>
            <h2 className="font-serif text-2xl sm:text-3xl font-bold text-on-surface tracking-tight mt-2 [text-wrap:balance]">
              Drop-in email &amp; webhook worker code
            </h2>
            <p className="font-sans text-sm sm:text-base text-on-surface-variant leading-relaxed mt-2">
              Zero SDK required—every example uses native standard-library HTTP
              calls, <code className="font-mono text-xs">staging:write</code>{' '}
              Client Credentials, and deterministic{' '}
              <code className="font-mono text-xs">sourceExternalId</code> keys.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Worker code language"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-surface-container border border-outline-variant/50 self-start shrink-0"
          >
            {WORKER_LANG_TABS.map(tab => {
              const active = activeLang === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  {...getTabAriaProps(WORKER_LANG_TAB_PREFIX, tab.id, active)}
                  onClick={() => setActiveLang(tab.id)}
                  onKeyDown={e =>
                    handleTablistKeyDown(
                      e,
                      WORKER_LANG_TAB_IDS,
                      activeLang,
                      setActiveLang,
                      {prefix: WORKER_LANG_TAB_PREFIX},
                    )
                  }
                  className={`relative px-3.5 py-1.5 rounded-md text-xs font-sans font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-on-surface'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="public-api-guide-lang-pill"
                      transition={{type: 'spring', stiffness: 500, damping: 38}}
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
          {...getTabPanelAriaProps(WORKER_LANG_TAB_PREFIX, activeLang)}
          className="mt-6 bento-card rounded-2xl overflow-hidden"
        >
          <div className="px-5 sm:px-6 py-3.5 border-b border-outline-variant/60 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-sans text-on-surface-variant">
              <span className="font-semibold text-on-surface">
                {activeLang === 'typescript'
                  ? 'stageOrderInBookish.ts'
                  : activeLang === 'python'
                    ? 'stage_order_books.py'
                    : 'stage-order.sh'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">
                BOOKISH_CLIENT_ID · BOOKISH_CLIENT_SECRET · BOOKISH_LIBRARY_ID
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                onCopy(
                  activeSnippet,
                  `worker-${activeLang}`,
                  `${activeLang} example`,
                )
              }
              className="h-8 px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {copiedKey === `worker-${activeLang}` ? (
                <Check className="w-3.5 h-3.5 text-tertiary" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>Copy Code</span>
            </Button>
          </div>
          <pre
            tabIndex={0}
            className="p-5 sm:p-6 text-xs font-mono text-on-surface overflow-x-auto leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50"
          >
            <code>{activeSnippet}</code>
          </pre>
        </div>
      </section>
    </>
  );
}
