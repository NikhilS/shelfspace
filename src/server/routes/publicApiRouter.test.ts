// @vitest-environment node
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import * as allowlistServiceModule from '../auth/allowlistService';
import * as tokenVerifierModule from '../auth/tokenVerifier';
import type {AuthUser} from '../auth/types';
import {createApiApp} from '../createApiApp';
import {catalogOrchestrator} from '../services/catalog';
import * as adminModule from '../services/firebaseAdmin';
import {libraryMetadataCache} from '../services/library/libraryMetadataCache';
import {OauthService} from '../services/oauth';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../testing/fakeFirestore';

const ADMIN_USER: AuthUser = {
  uid: 'admin-1',
  email: 'admin@bookish.test',
  displayName: 'Archivist Admin',
  name: 'Archivist Admin',
};

interface RunningServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startServer(app: http.RequestListener): Promise<RunningServer> {
  const server = http.createServer(app);
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close(err => (err ? reject(err) : resolve()));
      }),
  };
}

function basicAuth(clientId: string, clientSecret: string): string {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

describe('Public OAuth 2.0 & Staging REST v1 API', () => {
  let fake: FakeFirestore;
  let running: RunningServer | null = null;

  beforeEach(() => {
    vi.restoreAllMocks();
    libraryMetadataCache.clear();
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);

    vi.spyOn(
      allowlistServiceModule,
      'getAllowlistPermissions',
    ).mockImplementation(async email => ({
      isAppAllowed: true,
      isAdmin: (email ?? '').toLowerCase() === ADMIN_USER.email,
      hasAiPlan: true,
    }));
    vi.spyOn(tokenVerifierModule, 'verifyIdToken').mockResolvedValue(null);

    fake.seedDoc('libraries/lib-owned', {
      name: 'Home Library',
      ownerId: ADMIN_USER.uid,
      ownerName: ADMIN_USER.displayName,
      access: {[ADMIN_USER.email]: 'owner'},
      collaboratorEmails: [ADMIN_USER.email],
      bookCount: 0,
      pendingStagedCount: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    fake.seedDoc('libraries/lib-shared-editor', {
      name: 'Book Club Shelf',
      ownerId: 'friend-uid',
      ownerName: 'Friend',
      access: {
        'friend@bookish.test': 'owner',
        [ADMIN_USER.email]: 'editor',
      },
      collaboratorEmails: ['friend@bookish.test', ADMIN_USER.email],
      bookCount: 4,
      pendingStagedCount: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    fake.seedDoc('libraries/lib-viewer-only', {
      name: 'Friend Read-Only Shelf',
      ownerId: 'friend-uid',
      ownerName: 'Friend',
      access: {
        'friend@bookish.test': 'owner',
        [ADMIN_USER.email]: 'viewer',
      },
      collaboratorEmails: ['friend@bookish.test', ADMIN_USER.email],
      bookCount: 0,
      pendingStagedCount: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    vi.spyOn(catalogOrchestrator, 'searchByIsbn').mockImplementation(
      async rawIsbn => {
        if (rawIsbn.includes('9781635575637')) {
          return {
            title: 'Piranesi',
            author: 'Susanna Clarke',
            isbn: '9781635575637',
            coverUrl: 'https://books.google.com/books/content?id=piranesi',
            publishedDate: '2020-09-15',
            pageCount: 272,
            primaryGenre: 'Fantasy',
            sources: ['google_books'],
          };
        }
        return null;
      },
    );
    vi.spyOn(catalogOrchestrator, 'searchByQuery').mockResolvedValue({
      books: [],
      skippedProviders: [],
      respondedProviders: [],
    });
  });

  afterEach(async () => {
    if (running) {
      await running.close();
      running = null;
    }
  });

  it('serves RFC 8414 OAuth discovery metadata and valid OpenAPI 3.1.0 specification', async () => {
    const app = createApiApp({isProd: false});
    running = await startServer(app);

    const discoveryRes = await fetch(
      `${running.baseUrl}/.well-known/oauth-authorization-server`,
    );
    expect(discoveryRes.status).toBe(200);
    const discovery = (await discoveryRes.json()) as Record<string, unknown>;
    expect(discovery.issuer).toBe(running.baseUrl);
    expect(discovery.authorization_endpoint).toBe(
      `${running.baseUrl}/oauth/authorize`,
    );
    expect(discovery.token_endpoint).toBe(`${running.baseUrl}/api/oauth/token`);
    expect(discovery.revocation_endpoint).toBe(
      `${running.baseUrl}/api/oauth/revoke`,
    );
    expect(discovery.registration_endpoint).toBe(
      `${running.baseUrl}/api/oauth/register`,
    );
    expect(discovery.code_challenge_methods_supported).toEqual(['S256']);
    expect(discovery.scopes_supported).toEqual([
      'libraries:read',
      'reading:read',
      'staging:read',
      'staging:write',
    ]);
    expect(discovery.service_documentation).toBe(
      `${running.baseUrl}/developers`,
    );

    const openApiRes = await fetch(`${running.baseUrl}/api/v1/openapi.json`);
    expect(openApiRes.status).toBe(200);
    const spec = (await openApiRes.json()) as {
      openapi: string;
      info?: {version?: string};
      externalDocs?: {url?: string};
      paths: Record<string, unknown>;
      components: {schemas: Record<string, unknown>};
    };
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info?.version).toBe('2.0.0');
    expect(spec.externalDocs?.url).toBe(`${running.baseUrl}/developers`);
    expect(Object.keys(spec.paths)).toEqual([
      '/api/v1/users/me/readingProfile',
      '/api/v1/users/me/readingStates',
      '/api/v1/users/me/readingStates/{stateKey}',
      '/api/v1/users/me/constellation',
      '/api/v1/libraries',
      '/api/v1/libraries/{libraryId}',
      '/api/v1/libraries/{libraryId}/books',
      '/api/v1/libraries/{libraryId}/books:search',
      '/api/v1/libraries/{libraryId}/books/{bookId}',
      '/api/v1/libraries/{libraryId}/stagedBooks',
      '/api/v1/libraries/{libraryId}/stagedBooks:batchCreate',
    ]);
    expect(spec.components.schemas.ReaderProfile).toBeDefined();
    expect(spec.components.schemas.ReadingState).toBeDefined();
    expect(spec.components.schemas.PublicBook).toBeDefined();
    expect(spec.components.schemas.ReadingConstellation).toBeDefined();
    expect(
      spec.components.schemas.ListStageableLibrariesResponse,
    ).toBeDefined();
    expect(spec.components.schemas.StageableLibrarySummary).toBeDefined();
    expect(spec.components.schemas.CreateStagedBookRequest).toBeDefined();
    expect(spec.components.schemas.BatchCreateStagedBooksRequest).toBeDefined();
    expect(spec.components.schemas.StageBookDraftItem).toBeDefined();
    expect(spec.components.schemas.ListStagedBooksResponse).toBeDefined();
    expect(
      spec.components.schemas.BatchCreateStagedBooksResponse,
    ).toBeDefined();
    expect(spec.components.schemas.AipErrorEnvelope).toBeDefined();

    // Plain-Markdown agent guide endpoints (/llms.txt, /api/v1/guide.md, /developers?format=md, Accept: text/markdown)
    const llmsRes = await fetch(`${running.baseUrl}/llms.txt`);
    expect(llmsRes.status).toBe(200);
    expect(llmsRes.headers.get('content-type')).toContain('text/markdown');
    expect(llmsRes.headers.get('link')).toContain('/api/v1/openapi.json');
    const llmsMarkdown = await llmsRes.text();
    expect(llmsMarkdown).toContain('# book(ish) Public API & Remote MCP');
    expect(llmsMarkdown).toContain(`POST ${running.baseUrl}/mcp`);
    expect(llmsMarkdown).toContain(
      'POST /api/v1/libraries/{libraryId}/stagedBooks:batchCreate',
    );

    const guideMdRes = await fetch(`${running.baseUrl}/api/v1/guide.md`);
    expect(guideMdRes.status).toBe(200);
    expect(guideMdRes.headers.get('content-type')).toContain('text/markdown');
    expect(await guideMdRes.text()).toBe(llmsMarkdown);

    const negotiatedMdRes = await fetch(`${running.baseUrl}/developers`, {
      headers: {Accept: 'text/markdown'},
    });
    expect(negotiatedMdRes.status).toBe(200);
    expect(negotiatedMdRes.headers.get('content-type')).toContain(
      'text/markdown',
    );
    expect(await negotiatedMdRes.text()).toBe(llmsMarkdown);

    const queryMdRes = await fetch(`${running.baseUrl}/developers?format=md`);
    expect(queryMdRes.status).toBe(200);
    expect(queryMdRes.headers.get('content-type')).toContain('text/markdown');

    // Standard browser HTML navigation falls through createPublicApiRouter (to Vite/static SPA shell) with Link headers intact
    const htmlBrowserRes = await fetch(`${running.baseUrl}/developers`, {
      headers: {Accept: 'text/html,application/xhtml+xml'},
    });
    expect(htmlBrowserRes.status).toBe(404);
    expect(htmlBrowserRes.headers.get('link')).toContain('/api/v1/guide.md');
  });

  it('authenticates via OAuth 2.0, lists/gets editable libraries, stages single & batch books with source="api" & sourceExternalId idempotency, lists stagedBooks, enforces staging:read vs staging:write scopes & Editor RBAC, and blocks OAuth tokens on /trpc', async () => {
    const app = createApiApp({
      isProd: false,
      publicStagingMaxRequestsPerMinute: 6,
    });
    running = await startServer(app);

    const {client, clientSecret} = await OauthService.createClient(ADMIN_USER, {
      name: 'Bookshop Email Scanner',
      grantTypes: ['client_credentials'],
      redirectUris: [],
    });

    // 1. Exchange client_credentials via application/x-www-form-urlencoded + Basic Auth
    const tokenRes = await fetch(`${running.baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: {
        Authorization: basicAuth(client.id, clientSecret),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        scope: 'staging:write',
      }),
    });
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.headers.get('cache-control')).toBe('no-store');
    const tokenBody = (await tokenRes.json()) as {
      access_token: string;
      token_type: string;
      expires_in: number;
    };
    expect(tokenBody.access_token).toMatch(/^bk_at_/);

    // 2. Missing or non-OAuth (e.g. Firebase JWT) Bearer token is rejected with 401 + WWW-Authenticate on both GET /api/v1/libraries and POST .../staged-books
    const unauthListRes = await fetch(`${running.baseUrl}/api/v1/libraries`);
    expect(unauthListRes.status).toBe(401);
    expect(unauthListRes.headers.get('www-authenticate')).toContain('Bearer');

    const unauthRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/lib-owned/stagedBooks:batchCreate`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.fake',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({books: [{isbn: '9781635575637'}]}),
      },
    );
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get('www-authenticate')).toContain('Bearer');

    // 2b. GET /api/v1/libraries returns ONLY owner + editor libraries (excluding viewer libraries) with AIP-122 `name` and `displayName`
    const listLibsRes = await fetch(`${running.baseUrl}/api/v1/libraries`, {
      headers: {
        Authorization: `Bearer ${tokenBody.access_token}`,
      },
    });
    expect(listLibsRes.status).toBe(200);
    expect(listLibsRes.headers.get('cache-control')).toBe('no-store');
    const listedLibs = (await listLibsRes.json()) as {
      libraries: Array<Record<string, unknown>>;
    };
    expect(listedLibs.libraries).toEqual([
      {
        name: 'libraries/lib-owned',
        id: 'lib-owned',
        displayName: 'Home Library',
        role: 'owner',
        bookCount: 0,
        pendingStagedCount: 0,
      },
      {
        name: 'libraries/lib-shared-editor',
        id: 'lib-shared-editor',
        displayName: 'Book Club Shelf',
        role: 'editor',
        bookCount: 4,
        pendingStagedCount: 2,
      },
    ]);

    // 2c. GET /api/v1/libraries/:libraryId returns single AIP-122 summary
    const getLibRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/lib-owned`,
      {
        headers: {Authorization: `Bearer ${tokenBody.access_token}`},
      },
    );
    expect(getLibRes.status).toBe(200);
    expect(await getLibRes.json()).toEqual({
      name: 'libraries/lib-owned',
      id: 'lib-owned',
      displayName: 'Home Library',
      role: 'owner',
      bookCount: 0,
      pendingStagedCount: 0,
    });

    // 3. Rejects unknown fields (e.g. caller attempting to spoof `source: 'ui'`) with AIP-193 error envelope
    const spoofSourceRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/lib-owned/stagedBooks:batchCreate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenBody.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          source: 'ui',
          books: [{isbn: '9781635575637'}],
        }),
      },
    );
    expect(spoofSourceRes.status).toBe(400);
    const spoofErr = (await spoofSourceRes.json()) as {
      error: {code: number; status: string};
    };
    expect(spoofErr.error.code).toBe(400);
    expect(spoofErr.error.status).toBe('INVALID_ARGUMENT');

    // 4. Stages draft books with auto-enrichment via :batchCreate, sets source='api', and deduplicates on repeat sourceExternalId
    const stagePayload = {
      sourceLabel: 'Bookshop.org Order #84920',
      autoEnrich: true,
      books: [
        {
          isbn: '978-1-63557-563-7',
          format: 'physical',
          targetReadingStatus: 'want_to_read',
          sourceExternalId: 'bookshop:84920:1',
        },
      ],
    };

    const stageRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/lib-owned/stagedBooks:batchCreate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenBody.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(stagePayload),
      },
    );
    expect(stageRes.status).toBe(201);
    const stagedData = (await stageRes.json()) as {
      stagedBooks: Array<{
        name: string;
        id: string;
        title: string;
        author: string;
        source: string;
        sourceLabel?: string;
        sourceExternalId?: string;
      }>;
      deduplicatedCount: number;
      pendingStagedCount: number;
    };
    expect(stagedData.stagedBooks).toHaveLength(1);
    expect(stagedData.stagedBooks[0]?.name).toMatch(
      /^libraries\/lib-owned\/stagedBooks\//,
    );
    expect(stagedData.stagedBooks[0]?.title).toBe('Piranesi');
    expect(stagedData.stagedBooks[0]?.author).toBe('Susanna Clarke');
    expect(stagedData.stagedBooks[0]?.source).toBe('api');
    expect(stagedData.stagedBooks[0]?.sourceLabel).toBe(
      'Bookshop.org Order #84920',
    );
    expect(stagedData.deduplicatedCount).toBe(0);
    expect(stagedData.pendingStagedCount).toBe(1);

    // 4b. GET /api/v1/libraries/lib-owned/stagedBooks lists staged drafts with AIP-122 `name` and zero PII
    const listStagedRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/lib-owned/stagedBooks?status=pending`,
      {
        headers: {Authorization: `Bearer ${tokenBody.access_token}`},
      },
    );
    expect(listStagedRes.status).toBe(200);
    const listedStaged = (await listStagedRes.json()) as {
      stagedBooks: Array<Record<string, unknown>>;
    };
    expect(listedStaged.stagedBooks).toHaveLength(1);
    expect(listedStaged.stagedBooks[0]?.stagedByUid).toBeUndefined();

    // Re-submitting the same email line item returns idempotently without duplicating!
    const repeatRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/lib-owned/stagedBooks:batchCreate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenBody.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(stagePayload),
      },
    );
    expect(repeatRes.status).toBe(201);
    const repeatData = (await repeatRes.json()) as {
      deduplicatedCount: number;
      pendingStagedCount: number;
    };
    expect(repeatData.deduplicatedCount).toBe(1);
    expect(repeatData.pendingStagedCount).toBe(1);

    // 5. Enforces per-client rate limit (7th request exceeds limit of 6)
    const throttledRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/lib-owned/stagedBooks:batchCreate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenBody.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(stagePayload),
      },
    );
    expect(throttledRes.status).toBe(429);
    expect(throttledRes.headers.get('retry-after')).toBeTruthy();

    // 6. OAuth token CANNOT invoke internal /trpc endpoints
    const trpcAttempt = await fetch(`${running.baseUrl}/trpc/libraries.list`, {
      headers: {
        Authorization: `Bearer ${tokenBody.access_token}`,
      },
    });
    expect(trpcAttempt.status).toBe(401);

    // 7. Staging token CANNOT read `/books` (403 insufficient_scope) and live book writes remain 404
    const readBooksDeniedRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/lib-owned/books`,
      {
        headers: {
          Authorization: `Bearer ${tokenBody.access_token}`,
        },
      },
    );
    expect(readBooksDeniedRes.status).toBe(403);

    const mutateBooksRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/lib-owned/books`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenBody.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({title: 'Unauthorized Direct Write'}),
      },
    );
    expect(mutateBooksRes.status).toBe(404);
  });

  it('denies staging (403) into libraries where the admin is only a Viewer', async () => {
    const app = createApiApp({isProd: false});
    running = await startServer(app);

    const {client, clientSecret} = await OauthService.createClient(ADMIN_USER, {
      name: 'Scoped Check Worker',
      grantTypes: ['client_credentials'],
      redirectUris: [],
    });

    const tokenRes = await fetch(`${running.baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: {
        Authorization: basicAuth(client.id, clientSecret),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({grant_type: 'client_credentials'}),
    });
    const {access_token: accessToken} = (await tokenRes.json()) as {
      access_token: string;
    };

    const viewerLibRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/lib-viewer-only/stagedBooks:batchCreate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          books: [{title: 'Read Only Attempt', author: 'Someone'}],
        }),
      },
    );
    expect(viewerLibRes.status).toBe(403);

    // Uninvited private library owned by another user is strictly 403 even for an admin's OAuth token
    fake.seedDoc('libraries/lib-stranger-private', {
      name: 'Stranger Private Shelf',
      ownerId: 'stranger-uid',
      ownerName: 'Stranger',
      access: {'stranger@bookish.test': 'owner'},
      collaboratorEmails: ['stranger@bookish.test'],
      bookCount: 0,
      pendingStagedCount: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    const privateLibRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/lib-stranger-private/stagedBooks:batchCreate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          books: [{title: 'Uninvited Attempt', author: 'Intruder'}],
        }),
      },
    );
    expect(privateLibRes.status).toBe(403);

    // Virtual reading shelf IDs are strictly rejected with 403 on public staging API
    const virtualLibRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/virtual_${ADMIN_USER.uid}/stagedBooks:batchCreate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          books: [{title: 'Virtual Attempt', author: 'Someone'}],
        }),
      },
    );
    expect(virtualLibRes.status).toBe(403);

    // Narrow `staging:read` token can read GET /api/v1/libraries and GET .../stagedBooks, but is rejected (403) on POST!
    const readOnlyTokenRes = await fetch(`${running.baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: {
        Authorization: basicAuth(client.id, clientSecret),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        scope: 'staging:read',
      }),
    });
    expect(readOnlyTokenRes.status).toBe(200);
    const {access_token: readOnlyToken} = (await readOnlyTokenRes.json()) as {
      access_token: string;
    };
    const readOkRes = await fetch(`${running.baseUrl}/api/v1/libraries`, {
      headers: {Authorization: `Bearer ${readOnlyToken}`},
    });
    expect(readOkRes.status).toBe(200);

    const writeDeniedRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/lib-owned/stagedBooks`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${readOnlyToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          book: {title: 'Read-only Write Attempt', author: 'Author'},
        }),
      },
    );
    expect(writeDeniedRes.status).toBe(403);
  });

  it('serves RFC 9728 protected-resource metadata, RFC 7591 public DCR, and read-only Personal Knowledge Base AIP REST endpoints', async () => {
    const app = createApiApp({isProd: false});
    running = await startServer(app);

    fake.seedDoc('libraries/lib-owned/books/b-dune', {
      title: 'Dune',
      author: 'Frank Herbert',
      isbn: '9780441172719',
      cleanIsbn: '9780441172719',
      primaryGenre: 'Science Fiction',
      format: 'physical',
      addedBy: ADMIN_USER.uid,
      addedAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    });
    fake.seedDoc(
      `users/${ADMIN_USER.uid}/readingStates/book:lib-owned:b-dune`,
      {
        userId: ADMIN_USER.uid,
        keyType: 'book',
        libraryId: 'lib-owned',
        bookId: 'b-dune',
        cleanIsbn: '9780441172719',
        status: 'finished',
        rating: 5,
        readMarker: 'manual',
        finishedAt: '2026-04-01T00:00:00.000Z',
        reviewText: 'Desert ecological masterpiece.',
        updatedAt: '2026-04-01T00:00:00.000Z',
      },
    );

    const prmRes = await fetch(
      `${running.baseUrl}/.well-known/oauth-protected-resource`,
    );
    expect(prmRes.status).toBe(200);
    const prm = (await prmRes.json()) as {
      resource: string;
      authorization_servers: string[];
      scopes_supported: string[];
    };
    expect(prm.resource).toBe(`${running.baseUrl}/mcp`);
    expect(prm.authorization_servers).toEqual([running.baseUrl]);
    expect(prm.scopes_supported).toEqual(['libraries:read', 'reading:read']);

    const {client, clientSecret} = await OauthService.createClient(ADMIN_USER, {
      name: 'Knowledge Agent',
      grantTypes: ['client_credentials'],
      redirectUris: [],
      scopes: ['libraries:read', 'reading:read'],
    });
    const tokenRes = await fetch(`${running.baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: {
        Authorization: basicAuth(client.id, clientSecret),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        scope: 'libraries:read reading:read',
      }),
    });
    expect(tokenRes.status).toBe(200);
    const {access_token: token} = (await tokenRes.json()) as {
      access_token: string;
    };

    const profileRes = await fetch(
      `${running.baseUrl}/api/v1/users/me/readingProfile`,
      {headers: {Authorization: `Bearer ${token}`}},
    );
    expect(profileRes.status).toBe(200);
    const profile = (await profileRes.json()) as {
      name: string;
      summary: {finishedCount: number};
    };
    expect(profile.name).toBe('users/me/readingProfile');
    expect(profile.summary.finishedCount).toBe(1);

    const searchRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/-/books:search?query=Dune`,
      {headers: {Authorization: `Bearer ${token}`}},
    );
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as {
      matches: Array<{title: string; owned: boolean}>;
    };
    expect(searchJson.matches[0]?.title).toBe('Dune');
    expect(searchJson.matches[0]?.owned).toBe(true);

    const booksRes = await fetch(
      `${running.baseUrl}/api/v1/libraries/-/books?view=BASIC`,
      {headers: {Authorization: `Bearer ${token}`}},
    );
    expect(booksRes.status).toBe(200);
    const booksJson = (await booksRes.json()) as {
      books: Array<{title: string; readingStatus?: string}>;
    };
    expect(booksJson.books[0]?.title).toBe('Dune');
    expect(booksJson.books[0]?.readingStatus).toBe('finished');

    const statesRes = await fetch(
      `${running.baseUrl}/api/v1/users/me/readingStates?view=FULL`,
      {headers: {Authorization: `Bearer ${token}`}},
    );
    expect(statesRes.status).toBe(200);
    const statesJson = (await statesRes.json()) as {
      readingStates: Array<{reviewText?: string}>;
    };
    expect(statesJson.readingStates[0]?.reviewText).toContain(
      'ecological masterpiece',
    );
  });
});
