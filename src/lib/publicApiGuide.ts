export interface PublicApiCodeExamples {
  clientCredentialsTokenCurl: string;
  listLibrariesCurl: string;
  stageBooksCurl: string;
  authCodeAuthorizeUrl: string;
  authCodeExchangeCurl: string;
  refreshTokenCurl: string;
  typescriptWorker: string;
  pythonWorker: string;
}

export function normalizeGuideBaseUrl(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, '');
  return trimmed || 'https://bookish.example.com';
}

export function buildPublicApiCodeExamples(
  rawBaseUrl: string,
): PublicApiCodeExamples {
  const baseUrl = normalizeGuideBaseUrl(rawBaseUrl);

  const clientCredentialsTokenCurl = `curl -X POST "${baseUrl}/api/oauth/token" \\
  -u "$BOOKISH_CLIENT_ID:$BOOKISH_CLIENT_SECRET" \\
  -H "Content-Type: application/x-www-form-urlencoded" \\
  -d "grant_type=client_credentials&scope=staging%3Awrite"`;

  const listLibrariesCurl = `curl "${baseUrl}/api/v1/libraries" \\
  -H "Authorization: Bearer $BOOKISH_ACCESS_TOKEN"`;

  const stageBooksCurl = `curl -X POST "${baseUrl}/api/v1/libraries/$BOOKISH_LIBRARY_ID/stagedBooks:batchCreate" \\
  -H "Authorization: Bearer $BOOKISH_ACCESS_TOKEN" \\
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
      },
      {
        "title": "The Spear Cuts Through Water",
        "author": "Simon Jimenez",
        "format": "digital",
        "sourceExternalId": "bookshop:order-84920:item-2"
      }
    ]
  }'`;

  const authCodeAuthorizeUrl = `${baseUrl}/oauth/authorize?response_type=code&client_id=<CLIENT_ID>&redirect_uri=https%3A%2F%2Fhooks.example.com%2Foauth%2Fcallback&scope=staging%3Awrite&state=<RANDOM_CSRF_STATE>&code_challenge=<BASE64URL_SHA256_VERIFIER>&code_challenge_method=S256`;

  const authCodeExchangeCurl = `curl -X POST "${baseUrl}/api/oauth/token" \\
  -u "$BOOKISH_CLIENT_ID:$BOOKISH_CLIENT_SECRET" \\
  -H "Content-Type: application/x-www-form-urlencoded" \\
  -d "grant_type=authorization_code" \\
  -d "code=$AUTH_CODE" \\
  -d "redirect_uri=https://hooks.example.com/oauth/callback" \\
  -d "code_verifier=$PKCE_CODE_VERIFIER"`;

  const refreshTokenCurl = `curl -X POST "${baseUrl}/api/oauth/token" \\
  -u "$BOOKISH_CLIENT_ID:$BOOKISH_CLIENT_SECRET" \\
  -H "Content-Type: application/x-www-form-urlencoded" \\
  -d "grant_type=refresh_token" \\
  -d "refresh_token=$BOOKISH_REFRESH_TOKEN"`;

  const typescriptWorker = `interface PurchasedBookInput {
  isbn?: string;
  title?: string;
  author?: string;
  format?: 'physical' | 'digital';
  lineItemId: string;
}

interface StageableLibrary {
  name: string;
  id: string;
  displayName: string;
  role: 'owner' | 'editor';
  pendingStagedCount: number;
}

export async function stageOrderInBookish(
  orderId: string,
  retailer: string,
  items: PurchasedBookInput[],
) {
  const baseUrl = process.env.BOOKISH_BASE_URL ?? '${baseUrl}';
  const basic = Buffer.from(
    \`\${process.env.BOOKISH_CLIENT_ID}:\${process.env.BOOKISH_CLIENT_SECRET}\`,
  ).toString('base64');

  // 1. Exchange client credentials for a 1-hour Bearer token
  const tokenRes = await fetch(\`\${baseUrl}/api/oauth/token\`, {
    method: 'POST',
    headers: {
      Authorization: \`Basic \${basic}\`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      scope: 'staging:write',
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(\`OAuth token failed (\${tokenRes.status})\`);
  }
  const {access_token} = (await tokenRes.json()) as {access_token: string};

  // 2. Resolve target libraryId (use BOOKISH_LIBRARY_ID, or discover via GET /api/v1/libraries)
  let libraryId = process.env.BOOKISH_LIBRARY_ID?.trim();
  if (!libraryId) {
    const libsRes = await fetch(\`\${baseUrl}/api/v1/libraries\`, {
      headers: {Authorization: \`Bearer \${access_token}\`},
    });
    if (!libsRes.ok) {
      throw new Error(\`List libraries failed (\${libsRes.status})\`);
    }
    const {libraries} = (await libsRes.json()) as {
      libraries: StageableLibrary[];
    };
    const desiredName = process.env.BOOKISH_LIBRARY_NAME?.trim().toLowerCase();
    const matched = desiredName
      ? libraries.find(lib => lib.displayName.toLowerCase() === desiredName)
      : libraries[0];
    if (!matched) {
      throw new Error('No matching editable book(ish) library found.');
    }
    libraryId = matched.id;
  }

  // 3. Stage books idempotently using sourceExternalId (AIP-233 :batchCreate)
  const stageRes = await fetch(
    \`\${baseUrl}/api/v1/libraries/\${libraryId}/stagedBooks:batchCreate\`,
    {
      method: 'POST',
      headers: {
        Authorization: \`Bearer \${access_token}\`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sourceLabel: \`\${retailer} Order #\${orderId}\`,
        autoEnrich: true,
        books: items.map(item => ({
          ...(item.isbn ? {isbn: item.isbn} : {}),
          ...(item.title ? {title: item.title} : {}),
          ...(item.author ? {author: item.author} : {}),
          format: item.format ?? 'physical',
          targetReadingStatus: 'want_to_read',
          sourceExternalId: \`\${retailer.toLowerCase()}:\${orderId}:\${item.lineItemId}\`,
        })),
      }),
    },
  );
  if (!stageRes.ok) {
    throw new Error(\`Stage failed (\${stageRes.status}): \${await stageRes.text()}\`);
  }
  return await stageRes.json();
}`;

  const pythonWorker = `import base64
import json
import os
import urllib.parse
import urllib.request

BASE_URL = os.environ.get("BOOKISH_BASE_URL", "${baseUrl}")
CLIENT_ID = os.environ["BOOKISH_CLIENT_ID"]
CLIENT_SECRET = os.environ["BOOKISH_CLIENT_SECRET"]

def resolve_library_id(access_token: str) -> str:
    configured_id = os.environ.get("BOOKISH_LIBRARY_ID", "").strip()
    if configured_id:
        return configured_id

    req = urllib.request.Request(
        f"{BASE_URL}/api/v1/libraries",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        libraries = json.loads(resp.read().decode())["libraries"]

    desired_name = os.environ.get("BOOKISH_LIBRARY_NAME", "").strip().lower()
    if desired_name:
        for lib in libraries:
            if lib["displayName"].lower() == desired_name:
                return lib["id"]
    if not libraries:
        raise RuntimeError("No editable book(ish) libraries available.")
    return libraries[0]["id"]

def stage_order_books(order_id: str, retailer: str, books: list[dict]) -> dict:
    # 1. Mint a 1-hour OAuth 2.0 Bearer access token
    basic = base64.b64encode(f"{CLIENT_ID}:{CLIENT_SECRET}".encode()).decode()
    token_req = urllib.request.Request(
        f"{BASE_URL}/api/oauth/token",
        data=urllib.parse.urlencode({
            "grant_type": "client_credentials",
            "scope": "staging:write",
        }).encode(),
        headers={
            "Authorization": f"Basic {basic}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        method="POST",
    )
    with urllib.request.urlopen(token_req, timeout=15) as resp:
        access_token = json.loads(resp.read().decode())["access_token"]

    # 2. Discover target libraryId (or read BOOKISH_LIBRARY_ID) & stage purchased books
    library_id = resolve_library_id(access_token)
    payload = {
        "sourceLabel": f"{retailer} Order #{order_id}",
        "autoEnrich": True,
        "books": books,
    }
    stage_req = urllib.request.Request(
        f"{BASE_URL}/api/v1/libraries/{library_id}/stagedBooks:batchCreate",
        data=json.dumps(payload).encode(),
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(stage_req, timeout=30) as resp:
        return json.loads(resp.read().decode())`;

  return {
    clientCredentialsTokenCurl,
    listLibrariesCurl,
    stageBooksCurl,
    authCodeAuthorizeUrl,
    authCodeExchangeCurl,
    refreshTokenCurl,
    typescriptWorker,
    pythonWorker,
  };
}

/**
 * Ready-to-paste prompt for users handing this integration off to an AI coding agent
 * (Claude Code, Cursor, Codex, Gemini CLI, Apps Script assistant, etc.).
 */
export function buildAgentHandoffPrompt(rawBaseUrl: string): string {
  const baseUrl = normalizeGuideBaseUrl(rawBaseUrl);
  return `Build an integration that pushes newly purchased or discovered books into my book(ish) library Staging Queue.

Read these machine-readable specs first:
1. Full Markdown API Guide: ${baseUrl}/api/v1/guide.md (also served at ${baseUrl}/llms.txt)
2. OpenAPI 3.1.0 Contract: ${baseUrl}/api/v1/openapi.json
3. RFC 8414 OAuth Discovery: ${baseUrl}/.well-known/oauth-authorization-server

Integration requirements:
- Read BOOKISH_BASE_URL (default "${baseUrl}"), BOOKISH_CLIENT_ID, and BOOKISH_CLIENT_SECRET from environment variables (plus optional BOOKISH_LIBRARY_ID or BOOKISH_LIBRARY_NAME).
- Authenticate via OAuth 2.0 Client Credentials against POST ${baseUrl}/api/oauth/token with scope "staging:write" (tokens last 3600s; cache and refresh before expiry).
- Discover editable destination libraries via GET ${baseUrl}/api/v1/libraries (returns {name: "libraries/{id}", id, displayName, role, pendingStagedCount} for non-virtual libraries where the user is Owner or Editor). Match BOOKISH_LIBRARY_ID or BOOKISH_LIBRARY_NAME when provided, auto-select when only one editable library exists, or let the user pick by library displayName when multiple exist.
- Submit books to POST ${baseUrl}/api/v1/libraries/{libraryId}/stagedBooks:batchCreate (1–50 books per batch, or POST .../stagedBooks for a single book).
- Provide "isbn" whenever available (book(ish) auto-enriches title, author, cover art, genre, and duplicate checks), or "title" + "author" when an ebook receipt has no ISBN.
- Always set a deterministic "sourceExternalId" per receipt line item (for example "<retailer>:<orderId>:<itemIndex>") so re-scanning the same email is 100% idempotent, and set a human-readable "sourceLabel" (for example "Bookshop.org Order #84920").
- Respect HTTP 429 rate limits (60 requests/min per OAuth client) using the Retry-After response header.`;
}

/**
 * Canonical plain-Markdown API guide served at `/llms.txt`, `/api/v1/guide.md`,
 * and `/developers?format=md` (and copyable in one click from the `/developers` UI).
 */
export function buildPublicApiMarkdownGuide(rawBaseUrl: string): string {
  const baseUrl = normalizeGuideBaseUrl(rawBaseUrl);
  const examples = buildPublicApiCodeExamples(baseUrl);

  return `# book(ish) Public Staging API — Getting Started Guide (Human & Agent Reference)

Base URL: \`${baseUrl}\`
OpenAPI 3.1.0 Specification: \`${baseUrl}/api/v1/openapi.json\`
OAuth 2.0 RFC 8414 Discovery: \`${baseUrl}/.well-known/oauth-authorization-server\`
Markdown Guide / llms.txt: \`${baseUrl}/api/v1/guide.md\` · \`${baseUrl}/llms.txt\`

## 1. Purpose & Scoped Safety Boundary

The **book(ish) Public Staging API** lets automated workflows—such as an email purchase confirmation scanner, webhook worker, or 3-legged automation tool—discover your editable libraries and submit draft books into a library's **Staging Queue** for human review.

- **Google AIP–Compliant Scoped Endpoints** (OAuth 2.0 scopes \`staging:read\` and \`staging:write\` — \`staging:write\` implies \`staging:read\`):
  1. \`GET /api/v1/libraries\` — List slim AIP-122 summaries (\`name\`, \`id\`, \`displayName\`, \`role\`, \`pendingStagedCount\`) of non-virtual libraries where you are an **Owner** or **Editor**.
  2. \`GET /api/v1/libraries/{libraryId}\` — Get a single editable library summary.
  3. \`GET /api/v1/libraries/{libraryId}/stagedBooks\` — List staged book drafts (\`status\`, \`pageSize\`, \`pageToken\`).
  4. \`POST /api/v1/libraries/{libraryId}/stagedBooks\` — Stage a single draft book (\`201 Created\`).
  5. \`POST /api/v1/libraries/{libraryId}/stagedBooks:batchCreate\` — Batch stage 1–50 draft books into the target library (\`201 Created\`).
- **Safety Guarantee**: External OAuth tokens (\`bk_at_...\`) can **only** list editable destination library names and stage draft books. They cannot read book collections, modify live bookshelves, delete books, approve drafts, or read personal reading notes.

---

## 2. Prerequisites (Values Required from the User)

Ask the user for these configuration variables (created in **book(ish) → Admin Dashboard → Public API & OAuth**):

1. \`BOOKISH_BASE_URL\`: \`${baseUrl}\`
2. \`BOOKISH_CLIENT_ID\`: Public client identifier (\`bk_client_...\`)
3. \`BOOKISH_CLIENT_SECRET\`: One-time client secret (\`bk_cs_...\`) — keep server-side only, never hardcode in browser bundles or git
4. Optional \`BOOKISH_LIBRARY_ID\` or \`BOOKISH_LIBRARY_NAME\`: If omitted, call \`GET ${baseUrl}/api/v1/libraries\` to discover available libraries by name!

*(If building a 3-legged connector using Authorization Code + PKCE instead of headless Client Credentials, also register your HTTPS or \`http://localhost\` callback URL on the OAuth client.)*

---

## 3. Step 1 — Authenticate via OAuth 2.0

### Flow A: Headless Scripts & Email Workers (\`client_credentials\` — Recommended)

Exchange \`client_id\` and \`client_secret\` (via HTTP Basic Auth or \`application/x-www-form-urlencoded\` body; never send credentials in both places simultaneously per RFC 6749 §2.3.1):

\`\`\`bash
${examples.clientCredentialsTokenCurl}
\`\`\`

Response (\`200 OK\`, \`Cache-Control: no-store\`):

\`\`\`json
{
  "access_token": "bk_at_...",
  "token_type": "Bearer",
  "expires_in": 3600,
  "scope": "staging:write"
}
\`\`\`

Cache \`access_token\` in memory and mint a new token shortly before \`expires_in\` (3600 seconds).

### Flow B: 3-Legged Connectors (\`authorization_code\` with Mandatory \`S256\` PKCE)

1. Generate a high-entropy 43–128 char \`code_verifier\` and compute \`code_challenge = BASE64URL(SHA256(code_verifier))\`.
2. Direct the administrator's browser to:
   \`${examples.authCodeAuthorizeUrl}\`
3. After approval, book(ish) redirects to \`redirect_uri?code=bk_code_...&state=...\`. Codes expire in **5 minutes** and are **single-use**.
4. Exchange the code for a 1-hour \`access_token\` and a 90-day rotating \`refresh_token\`:

\`\`\`bash
${examples.authCodeExchangeCurl}
\`\`\`

5. Rotate tokens unattended via \`grant_type=refresh_token\` (each refresh issues a new \`refresh_token\`; replaying an already-consumed refresh token revokes the grant session):

\`\`\`bash
${examples.refreshTokenCurl}
\`\`\`

---

## 4. Step 2 — Discover Editable Destination Libraries

\`GET ${baseUrl}/api/v1/libraries\`

Headers:
- \`Authorization: Bearer <access_token>\`

\`\`\`bash
${examples.listLibrariesCurl}
\`\`\`

Response (\`200 OK\`):

\`\`\`json
{
  "libraries": [
    {
      "name": "libraries/lib_home_shelf",
      "id": "lib_home_shelf",
      "displayName": "Home Library",
      "role": "owner",
      "pendingStagedCount": 1
    },
    {
      "name": "libraries/lib_book_club",
      "id": "lib_book_club",
      "displayName": "Book Club Shelf",
      "role": "editor",
      "pendingStagedCount": 0
    }
  ]
}
\`\`\`

*(Libraries where the user is only a read-only \`viewer\` are automatically excluded.)*

---

## 5. Step 3 — Stage Draft Books (AIP-233 BatchCreate)

\`POST ${baseUrl}/api/v1/libraries/{libraryId}/stagedBooks:batchCreate\`

Headers:
- \`Authorization: Bearer <access_token>\`
- \`Content-Type: application/json\`

### Request Body Schema (\`additionalProperties: false\`)

- \`books\` *(required, array of 1–50 items)*: Each item requires **at least \`isbn\` OR \`title\`**:
  - \`isbn\` *(string, max 64, optional)*: ISBN-10 or ISBN-13 (hyphens allowed). When \`autoEnrich\` is \`true\`, book(ish) resolves title, author, cover art, page count, publication date, genre, and duplicate warnings automatically.
  - \`title\` *(string, max 500, optional)*: Required if \`isbn\` is omitted (e.g. digital receipts without an ISBN).
  - \`author\` *(string, max 500, optional)*: Defaults to catalog author or \`"Unknown Author"\` if unavailable.
  - \`format\` *(\`"physical" | "digital"\`, optional)*: Edition format.
  - \`targetReadingStatus\` *(\`"unset" | "want_to_read" | "reading" | "finished" | "abandoned"\`, optional)*: Reading shelf status applied automatically once the user approves the staged draft.
  - \`sourceExternalId\` *(string, 1–256 chars, no \`/\` or null bytes, optional — **strongly recommended**)*: Per-library idempotency key (e.g. \`"bookshop:order-84920:item-1"\`). Re-submitting an existing key returns the existing staged item and increments \`deduplicatedCount\` instead of creating a duplicate.
  - \`sourceLabel\` *(string, max 300, optional)*: Item-level provenance override.
  - Optional pre-known metadata: \`publishedDate\`, \`pageCount\` (1–50000), \`primaryGenre\`, \`series\`, \`coverUrl\` (HTTPS URL), \`synopsis\`.
- \`sourceLabel\` *(string, max 300, optional)*: Batch provenance label shown in the Staging Queue UI (e.g. \`"Bookshop.org Order #84920"\`).
- \`autoEnrich\` *(boolean, optional, default \`true\`)*: Enriches catalog details, cover art, and flags duplicates against both the live shelf and pending Staging Queue.

> **Important**: Do **not** include \`libraryId\` or \`source\` in the JSON body; the schema is strict (\`additionalProperties: false\`), \`libraryId\` comes from the URL path, and \`source: "api"\` is set automatically on the server.

### Example Request

\`\`\`bash
${examples.stageBooksCurl}
\`\`\`

### Example \`201 Created\` Response

\`\`\`json
{
  "staged": [
    {
      "id": "stg_...",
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
      "stagedByUid": "...",
      "createdAt": "2026-12-18T12:00:00.000Z",
      "updatedAt": "2026-12-18T12:00:00.000Z"
    }
  ],
  "deduplicatedCount": 0,
  "pendingStagedCount": 1
}
\`\`\`

---

## 6. Reference Worker Implementations

### TypeScript / Node.js (\`fetch\`)

\`\`\`typescript
${examples.typescriptWorker}
\`\`\`

### Python 3 (Standard Library \`urllib\`)

\`\`\`python
${examples.pythonWorker}
\`\`\`

---

## 7. Personal Knowledge Base & Remote MCP Server (Read-Only for Agents)

AI agents (Claude, Cursor, Antigravity, custom LLM assistants) can connect directly to a user's personal book knowledge base — both **owned books** (in non-virtual libraries where the user is an Owner or Editor) and **reading history, ratings, personal reviews, taste signals, and thematic clusters** — via either the **Stateless Remote MCP endpoint** or the **Google AIP REST v1 endpoints**.

### Remote MCP Endpoint (Streamable HTTP)

- **Endpoint**: \`POST ${baseUrl}/mcp\`
- **OAuth Protected Resource Metadata (RFC 9728)**: \`GET ${baseUrl}/.well-known/oauth-protected-resource\`
- **Dynamic Client Registration (RFC 7591, public PKCE-only)**: \`POST ${baseUrl}/api/oauth/register\`
- **Read-Only Scopes**: \`libraries:read\` (owned libraries & books) and \`reading:read\` (reading states, ratings, personal reviews, taste profile, and thematic clusters)
- **Read-Only MCP Tools**: \`get_reader_profile\`, \`search_personal_books\`, \`list_owned_libraries\`, \`list_owned_books\`, \`get_book\`, \`list_reading_history\`, \`get_reading_themes\`
- **MCP Resources**: \`bookish://me/reading-profile\`, \`bookish://me/currently-reading\`, \`bookish://me/themes\`

### Personal Knowledge Base REST Endpoints (AIP-121..159)

- \`GET ${baseUrl}/api/v1/users/me/readingProfile\` (\`reading:read\`) — compact (~2–4 KB) reader profile, currently reading, recent finishes, all-time favorites, taste signals, and themes.
- \`GET ${baseUrl}/api/v1/users/me/readingStates\` (\`reading:read\`) — filterable reading history across owned and unowned books (\`status\`, \`minRating\`, \`hasReview\`, \`ownership\`, \`finishedAfter\`, \`finishedBefore\`, \`view=BASIC|FULL\`, \`orderBy\`).
- \`GET ${baseUrl}/api/v1/users/me/readingStates/{stateKey}\` (\`reading:read\`) — single reading state with full review text.
- \`GET ${baseUrl}/api/v1/users/me/constellation\` (\`reading:read\`) — precomputed thematic reading clusters.
- \`GET ${baseUrl}/api/v1/libraries/{libraryId}/books\` (\`libraries:read\`, supports AIP-159 wildcard \`-\` across all editable libraries, \`view=BASIC|FULL\`).
- \`GET ${baseUrl}/api/v1/libraries/{libraryId}/books:search\` (\`libraries:read\` and/or \`reading:read\`, supports \`-\`, \`scope=all|owned|read\`).
- \`GET ${baseUrl}/api/v1/libraries/{libraryId}/books/{bookId}\` (\`libraries:read\`, default \`view=FULL\`).

---

## 8. Rate Limits & Error Reference

- **Rate Limits**: \`60 requests/minute\` per OAuth client across \`/api/v1/*\` endpoints (emitting \`X-RateLimit-Limit\`, \`X-RateLimit-Remaining\`, and \`Retry-After\` on \`429\`) and \`30 requests/minute\` on \`/api/oauth/token\`.
- **Status Codes**:
  - \`200 OK\`: Editable libraries listed (\`GET /api/v1/libraries\`).
  - \`201 Created\`: Draft books staged (or matched idempotently via \`sourceExternalId\`).
  - \`400 Bad Request\`: Missing \`isbn\`/\`title\`, unrecognized JSON property, malformed PKCE verifier, or virtual library ID.
  - \`401 Unauthorized\`: Missing, expired, or revoked \`bk_at_...\` OAuth Bearer token (\`WWW-Authenticate: Bearer ...\`).
  - \`403 Forbidden\`: Missing \`staging:write\` scope or token owner is not an Owner/Editor of \`{libraryId}\`.
  - \`404 Not Found\`: Target library does not exist (or any non-staging \`/api/v1/*\` route).
  - \`429 Too Many Requests\`: Sliding-window rate limit exceeded; back off for \`Retry-After\` seconds.
`;
}
