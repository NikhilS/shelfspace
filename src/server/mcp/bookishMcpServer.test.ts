// @vitest-environment node
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import * as allowlistServiceModule from '../auth/allowlistService';
import type {AuthUser} from '../auth';
import {createApiApp} from '../createApiApp';
import * as adminModule from '../services/firebaseAdmin';
import {libraryMetadataCache} from '../services/library';
import {computePkceS256Challenge, OauthService} from '../services/oauth';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../testing/fakeFirestore';

const REGULAR_USER: AuthUser = {
  uid: 'reader-42',
  email: 'maya@bookish.test',
  displayName: 'Maya Reader',
  name: 'Maya Reader',
};

const ADMIN_USER: AuthUser = {
  uid: 'admin-1',
  email: 'admin@bookish.test',
  displayName: 'Admin Archivist',
  name: 'Admin Archivist',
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

async function postMcpRpc(
  baseUrl: string,
  accessToken: string | undefined,
  body: Record<string, unknown>,
) {
  return fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      ...(accessToken ? {Authorization: `Bearer ${accessToken}`} : {}),
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(body),
  });
}

describe('Remote Stateless MCP Server (/mcp)', () => {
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
      hasAiPlan: false,
    }));

    fake.seedDoc(`users/${REGULAR_USER.uid}`, {
      uid: REGULAR_USER.uid,
      email: REGULAR_USER.email,
      displayName: 'Maya Reader',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    fake.seedDoc('libraries/lib-maya', {
      name: 'Living Room Shelf',
      ownerId: REGULAR_USER.uid,
      ownerName: 'Maya Reader',
      access: {[REGULAR_USER.email]: 'owner'},
      collaboratorEmails: [REGULAR_USER.email],
      bookCount: 1,
      pendingStagedCount: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    fake.seedDoc('libraries/lib-maya/books/book-1', {
      title: 'Piranesi',
      author: 'Susanna Clarke',
      isbn: '9781635575637',
      cleanIsbn: '9781635575637',
      primaryGenre: 'Fantasy',
      format: 'physical',
      addedBy: REGULAR_USER.uid,
      addedAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    });

    fake.seedDoc(
      `users/${REGULAR_USER.uid}/readingStates/book:lib-maya:book-1`,
      {
        userId: REGULAR_USER.uid,
        keyType: 'book',
        libraryId: 'lib-maya',
        bookId: 'book-1',
        cleanIsbn: '9781635575637',
        status: 'finished',
        rating: 5,
        readMarker: 'manual',
        finishedAt: '2026-04-01T00:00:00.000Z',
        reviewText: 'Unforgettable quiet marvel.',
        updatedAt: '2026-04-01T00:00:00.000Z',
      },
    );
  });

  afterEach(async () => {
    if (running) {
      await running.close();
      running = null;
    }
  });

  it('challenges unauthenticated requests with RFC 9728 resource_metadata, rejects staging-only tokens and GET /mcp, and serves read-only tools & resources via RFC 7591 public PKCE OAuth', async () => {
    const app = createApiApp({isProd: false});
    running = await startServer(app);

    // 1. Unauthenticated POST /mcp returns 401 with RFC 9728 WWW-Authenticate header
    const unauthRes = await postMcpRpc(running.baseUrl, undefined, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    });
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get('www-authenticate')).toContain(
      `resource_metadata="${running.baseUrl}/.well-known/oauth-protected-resource"`,
    );

    // 2. GET /mcp returns 405 Method Not Allowed in stateless mode
    const getRes = await fetch(`${running.baseUrl}/mcp`);
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get('allow')).toContain('POST');

    // 3. Staging-only admin token is rejected with 403 insufficient_scope on /mcp
    const stagingClient = await OauthService.createClient(ADMIN_USER, {
      name: 'Staging Only Worker',
      grantTypes: ['client_credentials'],
      redirectUris: [],
    });
    const stagingToken = await OauthService.exchangeToken({
      body: {
        grant_type: 'client_credentials',
        client_id: stagingClient.client.id,
        client_secret: stagingClient.clientSecret,
        scope: 'staging:write',
      },
    });
    const forbiddenRes = await postMcpRpc(
      running.baseUrl,
      stagingToken.access_token,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      },
    );
    expect(forbiddenRes.status).toBe(403);

    // 4. Full RFC 7591 Dynamic Client Registration + non-admin PKCE OAuth flow
    const regRes = await fetch(`${running.baseUrl}/api/oauth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        client_name: 'Claude Desktop MCP',
        redirect_uris: ['http://127.0.0.1:43210/callback'],
        token_endpoint_auth_method: 'none',
        scope: 'libraries:read reading:read',
      }),
    });
    expect(regRes.status).toBe(201);
    const registered = (await regRes.json()) as {
      client_id: string;
      token_endpoint_auth_method: string;
    };
    expect(registered.token_endpoint_auth_method).toBe('none');

    const verifier = 'publicPkceVerifierForMcpServerTestWithEnoughLength12345';
    const challenge = computePkceS256Challenge(verifier);
    const approved = await OauthService.approveAuthorization(
      REGULAR_USER,
      {
        clientId: registered.client_id,
        redirectUri: 'http://127.0.0.1:43210/callback',
        responseType: 'code',
        scope: 'libraries:read reading:read',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
      },
      Date.now(),
      false,
    );
    const authCode = new URL(approved.redirectTo).searchParams.get('code')!;

    // Exchange authorization_code with NO client_secret (public PKCE client)
    const tokenRes = await fetch(`${running.baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: registered.client_id,
        code: authCode,
        redirect_uri: 'http://127.0.0.1:43210/callback',
        code_verifier: verifier,
      }),
    });
    expect(tokenRes.status).toBe(200);
    const tokenJson = (await tokenRes.json()) as {access_token: string};

    // 5. MCP tools/list returns all 7 read-only tools with readOnlyHint=true & destructiveHint=false
    const listRes = await postMcpRpc(running.baseUrl, tokenJson.access_token, {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/list',
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      result: {
        tools: Array<{
          name: string;
          annotations?: {readOnlyHint?: boolean; destructiveHint?: boolean};
        }>;
      };
    };
    const toolNames = listJson.result.tools.map(t => t.name);
    expect(toolNames).toEqual([
      'get_reader_profile',
      'search_personal_books',
      'list_owned_libraries',
      'list_owned_books',
      'get_book',
      'list_reading_history',
      'get_reading_themes',
    ]);
    for (const tool of listJson.result.tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.annotations?.destructiveHint).toBe(false);
    }

    // 6. MCP tools/call: get_reader_profile + search_personal_books
    const profileRes = await postMcpRpc(
      running.baseUrl,
      tokenJson.access_token,
      {
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {name: 'get_reader_profile', arguments: {}},
      },
    );
    expect(profileRes.status).toBe(200);
    const profileRpc = (await profileRes.json()) as {
      result: {content: Array<{text: string}>};
    };
    const parsedProfile = JSON.parse(profileRpc.result.content[0].text) as {
      displayName: string;
      summary: {ownedBookCount: number; finishedCount: number};
    };
    expect(parsedProfile.displayName).toBe('Maya Reader');
    expect(parsedProfile.summary.ownedBookCount).toBe(1);
    expect(parsedProfile.summary.finishedCount).toBe(1);

    const searchRes = await postMcpRpc(
      running.baseUrl,
      tokenJson.access_token,
      {
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'search_personal_books',
          arguments: {query: 'Piranesi'},
        },
      },
    );
    expect(searchRes.status).toBe(200);
    const searchRpc = (await searchRes.json()) as {
      result: {content: Array<{text: string}>};
    };
    const parsedSearch = JSON.parse(searchRpc.result.content[0].text) as {
      matches: Array<{title: string; owned: boolean}>;
    };
    expect(parsedSearch.matches[0]?.title).toBe('Piranesi');
    expect(parsedSearch.matches[0]?.owned).toBe(true);

    // 7. MCP resources/read: bookish://me/reading-profile
    const readResourceRes = await postMcpRpc(
      running.baseUrl,
      tokenJson.access_token,
      {
        jsonrpc: '2.0',
        id: 13,
        method: 'resources/read',
        params: {uri: 'bookish://me/reading-profile'},
      },
    );
    expect(readResourceRes.status).toBe(200);
    const resourceRpc = (await readResourceRes.json()) as {
      result: {contents: Array<{uri: string; text: string}>};
    };
    expect(resourceRpc.result.contents[0]?.uri).toBe(
      'bookish://me/reading-profile',
    );
    expect(resourceRpc.result.contents[0]?.text).toContain('Maya Reader');

    // 8. User revokes connected app -> MCP access immediately returns 401
    const grants = await OauthService.listUserConnectedGrants(REGULAR_USER.uid);
    expect(grants.grants).toHaveLength(1);
    expect(grants.grants[0]?.clientName).toBe('Claude Desktop MCP');
    await OauthService.revokeUserConnectedGrant(
      REGULAR_USER.uid,
      grants.grants[0].grantId,
    );

    const revokedRes = await postMcpRpc(
      running.baseUrl,
      tokenJson.access_token,
      {
        jsonrpc: '2.0',
        id: 14,
        method: 'tools/list',
      },
    );
    expect(revokedRes.status).toBe(401);
  });
});
