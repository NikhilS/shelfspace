export interface PublicApiCodeExamples {
  clientCredentialsTokenCurl: string;
  listLibrariesCurl: string;
  stageBooksCurl: string;
  authCodeAuthorizeUrl: string;
  authCodeExchangeCurl: string;
  refreshTokenCurl: string;
  dcrRegisterCurl: string;
  mcpToolsListCurl: string;
  mcpServerConfigJson: string;
  readingProfileCurl: string;
  searchBooksCurl: string;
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

  const authCodeAuthorizeUrl = `${baseUrl}/oauth/authorize?response_type=code&client_id=<CLIENT_ID>&redirect_uri=https%3A%2F%2Fhooks.example.com%2Foauth%2Fcallback&scope=libraries%3Aread%20reading%3Aread&state=<RANDOM_CSRF_STATE>&code_challenge=<BASE64URL_SHA256_VERIFIER>&code_challenge_method=S256`;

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

  const dcrRegisterCurl = `curl -X POST "${baseUrl}/api/oauth/register" \\
  -H "Content-Type: application/json" \\
  -d '{
    "client_name": "My Reading Agent",
    "redirect_uris": ["http://127.0.0.1:43210/callback"],
    "token_endpoint_auth_method": "none",
    "scope": "libraries:read reading:read"
  }'`;

  const mcpToolsListCurl = `curl -X POST "${baseUrl}/mcp" \\
  -H "Authorization: Bearer $BOOKISH_ACCESS_TOKEN" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/list"
  }'`;

  const mcpServerConfigJson = `{
  "mcpServers": {
    "bookish": {
      "url": "${baseUrl}/mcp"
    }
  }
}`;

  const readingProfileCurl = `curl "${baseUrl}/api/v1/users/me/readingProfile" \\
  -H "Authorization: Bearer $BOOKISH_ACCESS_TOKEN"`;

  const searchBooksCurl = `curl "${baseUrl}/api/v1/libraries/-/books:search?query=Susanna+Clarke&scope=all" \\
  -H "Authorization: Bearer $BOOKISH_ACCESS_TOKEN"`;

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
  bookCount?: number;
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
    # 1. Mint a 1-hour OAuth 2.1 Bearer access token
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
    dcrRegisterCurl,
    mcpToolsListCurl,
    mcpServerConfigJson,
    readingProfileCurl,
    searchBooksCurl,
    typescriptWorker,
    pythonWorker,
  };
}

/**
 * Ready-to-paste prompt for users handing a book(ish) API or MCP integration off to an AI coding agent
 * (Claude Code, Cursor, Codex, Antigravity, Gemini CLI, Apps Script assistant, etc.).
 */
export function buildAgentHandoffPrompt(rawBaseUrl: string): string {
  const baseUrl = normalizeGuideBaseUrl(rawBaseUrl);
  return `Build an integration with my book(ish) library (either read-only Personal Knowledge Base / Remote MCP or automated Staging Queue ingestion).

Read these machine-readable specs first:
1. Full Markdown API & MCP Guide: ${baseUrl}/api/v1/guide.md (also served at ${baseUrl}/llms.txt)
2. OpenAPI 3.1.0 Contract: ${baseUrl}/api/v1/openapi.json
3. RFC 8414 OAuth Authorization Server Discovery: ${baseUrl}/.well-known/oauth-authorization-server
4. RFC 9728 OAuth Protected Resource Metadata (MCP): ${baseUrl}/.well-known/oauth-protected-resource
5. Stateless Remote MCP Server (Streamable HTTP): POST ${baseUrl}/mcp

Integration modes:
- Read-Only Agent Knowledge Base (Remote MCP or AIP REST): Connect directly to POST ${baseUrl}/mcp using OAuth 2.1 + S256 PKCE + RFC 7591 Dynamic Client Registration (POST ${baseUrl}/api/oauth/register, token_endpoint_auth_method: "none") with scopes "libraries:read reading:read", OR call GET ${baseUrl}/api/v1/users/me/readingProfile, GET ${baseUrl}/api/v1/libraries/-/books:search, GET ${baseUrl}/api/v1/libraries/-/books, and GET ${baseUrl}/api/v1/users/me/readingStates.
- Staging Queue Ingestion (Admin OAuth Client): Read BOOKISH_BASE_URL (default "${baseUrl}"), BOOKISH_CLIENT_ID, and BOOKISH_CLIENT_SECRET from environment variables (plus optional BOOKISH_LIBRARY_ID or BOOKISH_LIBRARY_NAME). Authenticate via OAuth 2.1 Client Credentials against POST ${baseUrl}/api/oauth/token with scope "staging:write", discover editable libraries via GET ${baseUrl}/api/v1/libraries, and submit books to POST ${baseUrl}/api/v1/libraries/{libraryId}/stagedBooks:batchCreate with a deterministic "sourceExternalId" per item and a human-readable "sourceLabel".
- Respect HTTP 429 rate limits (60 requests/min per OAuth client on /api/v1/* and /mcp; 15 requests/min per IP on /api/oauth/register) using the Retry-After response header.`;
}

/**
 * Canonical plain-Markdown API & Remote MCP guide served at `/llms.txt`, `/api/v1/guide.md`,
 * and `/developers?format=md` (and copyable in one click from the `/developers` UI).
 */
export function buildPublicApiMarkdownGuide(rawBaseUrl: string): string {
  const baseUrl = normalizeGuideBaseUrl(rawBaseUrl);
  const examples = buildPublicApiCodeExamples(baseUrl);

  return `# book(ish) Public API & Remote MCP — Getting Started Guide (Human & Agent Reference)

Base URL: \`${baseUrl}\`
Remote MCP Endpoint (Streamable HTTP, Read-Only): \`POST ${baseUrl}/mcp\`
OpenAPI 3.1.0 Specification: \`${baseUrl}/api/v1/openapi.json\`
OAuth 2.1 RFC 8414 Authorization Server Metadata: \`${baseUrl}/.well-known/oauth-authorization-server\`
OAuth 2.1 RFC 9728 Protected Resource Metadata (MCP): \`${baseUrl}/.well-known/oauth-protected-resource\`
RFC 7591 Dynamic Client Registration (Public PKCE): \`POST ${baseUrl}/api/oauth/register\`
Markdown Guide / llms.txt: \`${baseUrl}/api/v1/guide.md\` · \`${baseUrl}/llms.txt\`

## 1. Purpose, Scope Families & Safety Boundaries

**book(ish)** exposes two strictly isolated, Google AIP–compliant OAuth 2.1 surfaces backed by opaque Bearer tokens (\`bk_at_...\`, 1-hour TTL; rotating 90-day refresh tokens \`bk_rt_...\`):

### A. Personal Knowledge Base & Remote MCP (Read-Only — Any Allowlisted User)
- **Scopes**:
  - \`libraries:read\` — Read books, metadata, and synopses in non-virtual libraries where you are an **Owner** or **Editor** (automatically excludes viewer-only shared shelves, \`virtual_*\` shelves, and collaborator emails).
  - \`reading:read\` — Read your personal reading statuses, star ratings, reading dates, personal written reviews, recency-aware taste profile, and thematic reading clusters across both owned and unowned books (each annotated with \`owned: boolean\`).
- **Transports**: Both the **Stateless Streamable HTTP Remote MCP Server (\`POST /mcp\`)** (7 read-only tools + 3 \`bookish://me/*\` resources) and the **Google AIP REST v1 endpoints (\`/api/v1/users/me/*\`, \`/api/v1/libraries/{libraryId|-}/books*\`)** share the exact same domain service and OAuth 2.1 authorization layer.
- **Zero-Setup MCP Onboarding**: Standard MCP hosts (Claude, Cursor, Antigravity) discover \`/.well-known/oauth-protected-resource\`, register dynamically as a public PKCE-only client via \`POST /api/oauth/register\` (\`token_endpoint_auth_method: "none"\`), and send the user to \`/oauth/authorize\`. Users can inspect and revoke active agent sessions anytime from **Profile → Connected Agents & Apps**.

### B. Public Staging API (Draft Submissions — Admin-Only)
- **Scopes**: \`staging:read\` and \`staging:write\` (\`staging:write\` implies \`staging:read\`).
- **Purpose**: Lets automated workflows (email purchase receipt scanners, webhooks, Zapier/n8n) discover editable destination libraries (\`GET /api/v1/libraries\`) and submit draft books into a library's **Staging Queue** (\`POST /api/v1/libraries/{libraryId}/stagedBooks\` or \`:batchCreate\`) for human approval.

### Strict Isolation Guarantees
- **No Direct Shelf Writes**: No OAuth token (regardless of scope) can directly modify live bookshelves, delete books, approve staged drafts, or call internal \`/trpc\` endpoints.
- **Scope Separation**: \`staging:*\` tokens cannot read book catalogs, reading history, or call \`POST /mcp\`; \`libraries:read\` / \`reading:read\` tokens cannot stage drafts or mutate any state.
- **Zero PII / Neighbor Leakage**: Collaborator emails, library \`access\` maps, other users' reviews on shared books, raw UMAP coordinates, vector embeddings, and internal Firestore fields are never returned.

---

## 2. Remote MCP Server (\`POST /mcp\`) — Connect AI Assistants in Seconds

Any MCP client that supports Streamable HTTP + OAuth 2.1 (RFC 9728 + RFC 7591 + PKCE \`S256\`) can point directly at \`${baseUrl}/mcp\`:

\`\`\`json
${examples.mcpServerConfigJson}
\`\`\`

### MCP Discovery & Public PKCE Registration Flow
1. Calling \`POST ${baseUrl}/mcp\` without a Bearer token returns \`401 Unauthorized\` with \`WWW-Authenticate: Bearer realm="book(ish) Public API", resource_metadata="${baseUrl}/.well-known/oauth-protected-resource", scope="libraries:read reading:read"\`.
2. Fetch \`GET ${baseUrl}/.well-known/oauth-protected-resource\` → points to authorization server \`${baseUrl}\` and scopes \`["libraries:read", "reading:read"]\`.
3. Fetch \`GET ${baseUrl}/.well-known/oauth-authorization-server\` → provides \`authorization_endpoint\`, \`token_endpoint\`, \`revocation_endpoint\`, and \`registration_endpoint\`.
4. Register a public PKCE client (no \`client_secret\`, strictly read-only scopes):

\`\`\`bash
${examples.dcrRegisterCurl}
\`\`\`

5. Complete \`authorization_code\` + mandatory \`S256\` PKCE consent at \`${baseUrl}/oauth/authorize\`, exchange the single-use code at \`POST ${baseUrl}/api/oauth/token\` (passing \`client_id\` without a secret), and invoke \`POST ${baseUrl}/mcp\`:

\`\`\`bash
${examples.mcpToolsListCurl}
\`\`\`

*(Note: The MCP server runs in stateless Streamable HTTP mode — \`GET /mcp\` and \`DELETE /mcp\` return \`405 Method Not Allowed\`.)*

### MCP Tools (All 7 Annotated \`readOnlyHint: true\`, \`destructiveHint: false\`, \`idempotentHint: true\`, \`openWorldHint: false\`)

| Tool Name | Required Scope | Purpose & Key Arguments |
| :--- | :--- | :--- |
| \`get_reader_profile\` | \`reading:read\` *(optional \`libraries:read\` adds owned counts)* | **Start here.** Compact (~2–4 KB) reader snapshot: summary counts, currently reading, recent manual finishes, all-time favorites, recency-aware taste signals (top/recent genres, subgenres, authors, active series, disliked genres/authors), and thematic clusters. |
| \`search_personal_books\` | \`libraries:read\` and/or \`reading:read\` | Accent-folded Unicode & ISBN local search (\`query\`, optional \`scope: "all" | "owned" | "read"\`, optional \`libraryId\`, \`pageSize: 1..50\`). Zero external catalog calls. |
| \`list_owned_libraries\` | \`libraries:read\` or \`staging:read\` | Lists non-virtual libraries where the user is Owner or Editor (\`bookCount\`, \`role\`, \`pendingStagedCount\`, \`pageSize\`, \`pageToken\`). |
| \`list_owned_books\` | \`libraries:read\` *(+ \`reading:read\` for \`readingStatus\` filter/overlay)* | Lists owned books in one library or across all editable libraries (\`libraryId: "-"\`). Supports \`view: "BASIC" | "FULL"\`, \`author\`, \`primaryGenre\`, \`series\`, \`isbn\`, \`format\`, \`readingStatus\`, \`orderBy\`, \`pageSize\`, \`pageToken\`. |
| \`get_book\` | \`libraries:read\` *(+ \`reading:read\` for own review/state)* | Fetches full details for one owned book (\`libraryId\`, \`bookId\`, \`view: "FULL" | "BASIC"\`), including \`synopsis\`, \`authorBio\`, \`geoMetadata\`, \`temporalMetadata\`, and caller's own review. |
| \`list_reading_history\` | \`reading:read\` | Lists personal reading states across owned & unowned books (\`status\`, \`minRating\`, \`hasReview\`, \`ownership: "all" | "owned" | "unowned"\`, \`finishedAfter\`, \`finishedBefore\`, \`view: "BASIC" | "FULL"\`, \`orderBy: "recent" | "rating desc" | "updatedAt desc"\`, \`pageSize\`, \`pageToken\`). Date filters automatically exclude undated \`readMarker: "bulk"\` backlog reads. |
| \`get_reading_themes\` | \`reading:read\` | Returns precomputed thematic reading clusters (cluster names, thematic theses, and member book summaries; raw UMAP coordinates & embeddings stripped). |

### MCP Resources (\`application/json\`)

- \`bookish://me/reading-profile\` (\`reading:read\`) — Compact personal reader profile & taste signals.
- \`bookish://me/currently-reading\` (\`reading:read\`) — Books the user is actively reading right now.
- \`bookish://me/themes\` (\`reading:read\`) — Precomputed thematic reading clusters.

---

## 3. Personal Knowledge Base REST Endpoints (Google AIP-121..159)

All endpoints accept \`Authorization: Bearer bk_at_...\` and return \`Cache-Control: no-store\` plus AIP-193 structured errors.

| Method & Path | Required Scope | Description & Key Query Params |
| :--- | :--- | :--- |
| \`GET /api/v1/users/me/readingProfile\` | \`reading:read\` | Compact (~2–4 KB) reader profile, currently reading, recent manual finishes, favorites, taste signals, and themes. |
| \`GET /api/v1/users/me/readingStates\` | \`reading:read\` | Paginated reading history (\`status\`, \`minRating\`, \`hasReview\`, \`ownership\`, \`finishedAfter\`, \`finishedBefore\`, \`view=BASIC|FULL\`, \`orderBy\`, \`pageSize\`, \`pageToken\`). |
| \`GET /api/v1/users/me/readingStates/{stateKey}\` | \`reading:read\` | Single reading state resource with full \`reviewText\` (\`view=FULL|BASIC\`, default \`FULL\`). |
| \`GET /api/v1/users/me/constellation\` | \`reading:read\` | Precomputed thematic reading clusters without coordinates or embeddings. |
| \`GET /api/v1/libraries\` | \`libraries:read\` or \`staging:read\` | Paginated editable non-virtual libraries (\`name\`, \`id\`, \`displayName\`, \`role\`, \`bookCount\`, \`pendingStagedCount\`). |
| \`GET /api/v1/libraries/{libraryId}\` | \`libraries:read\` or \`staging:read\` | Single editable non-virtual library summary. |
| \`GET /api/v1/libraries/{libraryId}/books\` | \`libraries:read\` | Paginated owned books (supports AIP-159 wildcard \`-\` across all editable libraries; \`view=BASIC|FULL\`, \`author\`, \`primaryGenre\`, \`series\`, \`isbn\`, \`format\`, \`readingStatus\`, \`orderBy\`, \`pageSize\`, \`pageToken\`). |
| \`GET /api/v1/libraries/{libraryId}/books:search\` | \`libraries:read\` and/or \`reading:read\` | Accent-folded Unicode & ISBN search (supports \`-\`; \`query\`, \`scope=all|owned|read\`, \`pageSize\`). |
| \`GET /api/v1/libraries/{libraryId}/books/{bookId}\` | \`libraries:read\` | Single owned book with full synopsis, authorBio, geo/temporal metadata (\`view=FULL|BASIC\`, default \`FULL\`). |

### Example Knowledge Base Requests

\`\`\`bash
# Fetch compact reader profile
${examples.readingProfileCurl}

# Search owned & read books across all libraries (AIP-159 wildcard "-")
${examples.searchBooksCurl}
\`\`\`

---

## 4. OAuth 2.1 Authentication Flows

### Flow A: Headless Scripts & Email Workers (\`client_credentials\` — Admin Confidential Clients)

Register a confidential OAuth client in **book(ish) → Admin Dashboard → Public API & OAuth** (choosing the exact scopes needed: \`libraries:read\`, \`reading:read\`, \`staging:read\`, and/or \`staging:write\`), then exchange \`client_id\` + \`client_secret\` via HTTP Basic Auth or \`application/x-www-form-urlencoded\` body (never both simultaneously per RFC 6749 §2.3.1):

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

### Flow B: 3-Legged Connectors & Personal AI Agents (\`authorization_code\` with Mandatory \`S256\` PKCE)

1. Generate a 43–128 char \`code_verifier\` and compute \`code_challenge = BASE64URL(SHA256(code_verifier))\`.
2. Direct the user's browser to:
   \`${examples.authCodeAuthorizeUrl}\`
   *(Any allowlisted user can approve read-only \`libraries:read\` / \`reading:read\` requests; \`staging:*\` scopes require an administrator account.)*
3. After approval, book(ish) redirects to \`redirect_uri?code=bk_code_...&state=...\`. Codes expire in **5 minutes** and are **single-use**.
4. Exchange the code for a 1-hour \`access_token\` and a 90-day rotating \`refresh_token\` (confidential clients authenticate via Basic Auth or \`client_secret\`; RFC 7591 public PKCE clients omit \`client_secret\` and pass \`client_id\` in the form body):

\`\`\`bash
${examples.authCodeExchangeCurl}
\`\`\`

5. Rotate tokens unattended via \`grant_type=refresh_token\` (replaying an already-consumed refresh token immediately revokes the entire grant family):

\`\`\`bash
${examples.refreshTokenCurl}
\`\`\`

---

## 5. Staging Queue Workflow (AIP-132 / AIP-133 / AIP-233)

### Discover Editable Destination Libraries

\`GET ${baseUrl}/api/v1/libraries\`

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
      "bookCount": 142,
      "pendingStagedCount": 1
    },
    {
      "name": "libraries/lib_book_club",
      "id": "lib_book_club",
      "displayName": "Book Club Shelf",
      "role": "editor",
      "bookCount": 38,
      "pendingStagedCount": 0
    }
  ]
}
\`\`\`

*(Libraries where the user is only a read-only \`viewer\` are automatically excluded.)*

### Stage Draft Books (\`POST /api/v1/libraries/{libraryId}/stagedBooks:batchCreate\`)

- \`books\` *(required, array of 1–50 items, strict \`additionalProperties: false\`)*: Each item requires **at least \`isbn\` OR \`title\`**:
  - \`isbn\` *(string, max 64, optional)*: ISBN-10 or ISBN-13 (hyphens allowed). When \`autoEnrich\` is \`true\`, book(ish) resolves title, author, cover art, page count, publication date, genre, and duplicate warnings automatically.
  - \`title\` *(string, max 500, optional)*: Required if \`isbn\` is omitted (e.g. digital receipts without an ISBN).
  - \`author\` *(string, max 500, optional)*: Defaults to catalog author or \`"Unknown Author"\`.
  - \`format\` *(\`"physical" | "digital"\`, optional)*: Edition format.
  - \`targetReadingStatus\` *(\`"unset" | "want_to_read" | "reading" | "finished" | "abandoned"\`, optional)*: Reading shelf status applied automatically once the user approves the draft.
  - \`sourceExternalId\` *(string, 1–256 chars, no \`/\` or null bytes, optional — **strongly recommended**)*: Per-library idempotency key (e.g. \`"bookshop:order-84920:item-1"\`). Repeat submissions return the existing draft and increment \`deduplicatedCount\`.
  - \`sourceLabel\` *(string, max 300, optional)*: Item-level provenance override.
  - Optional pre-known metadata: \`publishedDate\`, \`pageCount\` (1–50000), \`primaryGenre\`, \`series\`, \`coverUrl\` (HTTPS URL), \`synopsis\`.
- \`sourceLabel\` *(string, max 300, optional)*: Batch provenance label shown in the Staging Queue UI.
- \`autoEnrich\` *(boolean, optional, default \`true\`)*: Enriches catalog metadata, cover art, and flags duplicates.
- \`requestId\` *(string, optional)*: Optional AIP-155 batch request idempotency token.

> **Important**: Do **not** include \`libraryId\` or \`source\` in the JSON body; \`libraryId\` comes from the URL path and \`source: "api"\` is set automatically on the server.

\`\`\`bash
${examples.stageBooksCurl}
\`\`\`

Example \`201 Created\` Response:

\`\`\`json
{
  "stagedBooks": [
    {
      "name": "libraries/lib_home_shelf/stagedBooks/stg_01j8k2m4v9x3p7r",
      "id": "stg_01j8k2m4v9x3p7r",
      "title": "Piranesi",
      "author": "Susanna Clarke",
      "isbn": "9781635575637",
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
}
\`\`\`

---

## 6. Reference Staging Worker Implementations

### TypeScript / Node.js (\`fetch\`)

\`\`\`typescript
${examples.typescriptWorker}
\`\`\`

### Python 3 (Standard Library \`urllib\`)

\`\`\`python
${examples.pythonWorker}
\`\`\`

---

## 7. Rate Limits & Error Reference

- **Rate Limits**:
  - \`60 requests/minute\` per OAuth client on \`/api/v1/*\` and \`POST /mcp\` (emits \`X-RateLimit-Limit\`, \`X-RateLimit-Remaining\`, and \`Retry-After\` on \`429\`).
  - \`30 requests/minute\` per IP on \`POST /api/oauth/token\` and \`POST /api/oauth/revoke\`.
  - \`15 requests/minute\` per IP on \`POST /api/oauth/register\` (RFC 7591 public DCR).
- **Status Codes**:
  - \`200 OK\`: Knowledge base read, library discovery, staged-book listing, or MCP JSON-RPC response.
  - \`201 Created\`: Draft books staged (\`POST .../stagedBooks\`, \`:batchCreate\`) or public PKCE client registered (\`POST /api/oauth/register\`).
  - \`400 Bad Request\`: Invalid query parameter, unrecognized JSON property, malformed PKCE verifier, or invalid DCR metadata.
  - \`401 Unauthorized\`: Missing, expired, or revoked \`bk_at_...\` OAuth Bearer token (\`WWW-Authenticate: Bearer ...\` with \`resource_metadata\` on \`/mcp\`).
  - \`403 Forbidden\`: Missing required OAuth scope (\`libraries:read\`, \`reading:read\`, \`staging:read\`, or \`staging:write\`), viewer-only library target, or \`virtual_*\` shelf target.
  - \`404 Not Found\`: Target library, book, reading state, or route does not exist.
  - \`405 Method Not Allowed\`: Non-\`POST\` request to stateless \`/mcp\`.
  - \`429 Too Many Requests\`: Sliding-window rate limit exceeded; back off for \`Retry-After\` seconds.
`;
}
