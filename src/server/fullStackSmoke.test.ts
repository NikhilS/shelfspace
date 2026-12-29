// @vitest-environment node
import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {createTRPCClient, httpLink} from '@trpc/client';
import * as trpcExpress from '@trpc/server/adapters/express';
import {createAppQueryClient} from '../lib/queryClient';
import {createCustomFetch, createTrpcClientLinks} from '../lib/trpc';
import {FakeFirestore} from './testing/fakeFirestore';
import {createApiApp} from './createApiApp';
import {appRouter, type AppRouter} from './trpc/routers';
import type * as metadataRegistryModule from './services/metadata/registry';
import {createContext} from './trpc/trpc';
import * as tokenVerifierModule from './auth/tokenVerifier';
import * as allowlistServiceModule from './auth/allowlistService';
import {verifyLibraryAccess} from './services/library';
import {enrichmentJobCoordinator} from './services/enrichment-job-coordinator';

let fakeDb = new FakeFirestore();

vi.mock('./services/firebaseAdmin', () => ({
  getAdminDb: () => fakeDb,
  getAdminApp: () => ({}),
  firebaseConfig: {projectId: 'test-project', firestoreDatabaseId: 'test-db'},
  formatFirestoreAdminError: (err: unknown) =>
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Error',
}));

vi.mock('./services/metadata/registry', async () => {
  const actual = await vi.importActual<typeof metadataRegistryModule>(
    './services/metadata/registry',
  );
  return {
    ...actual,
    MetadataRegistry: {
      ...actual.MetadataRegistry,
      getInstance: () => ({
        enrichBooksOnCreateFastTier: vi.fn(async () => ({
          updatesByBookId: new Map(),
        })),
        getAllProviders: () => [],
        getAllPlugins: () => [],
        getProvider: () => undefined,
        getPlugin: () => undefined,
      }),
    },
  };
});

describe('Full-stack HTTP + Express + tRPC + FakeFirestore smoke suite', () => {
  let server: http.Server | null = null;
  let baseUrl = '';

  beforeEach(async () => {
    fakeDb = new FakeFirestore();
    vi.restoreAllMocks();

    vi.spyOn(tokenVerifierModule, 'verifyIdToken').mockImplementation(
      async (token: string) => {
        if (token === 'reader-jwt') {
          return {
            uid: 'uid-smoke-1',
            email: 'smoke@example.com',
            displayName: 'Smoke Reader',
          };
        }
        return null;
      },
    );
    vi.spyOn(
      allowlistServiceModule,
      'getAllowlistPermissions',
    ).mockResolvedValue({
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: true,
    });

    const trpcMiddleware = trpcExpress.createExpressMiddleware({
      router: appRouter,
      createContext,
      allowMethodOverride: true,
    });

    const app = createApiApp({
      isProd: false,
      loadBackendModules: async () => ({
        trpcMiddleware,
        extractTokenFromHeader: tokenVerifierModule.extractTokenFromHeader,
        verifyIdToken: tokenVerifierModule.verifyIdToken,
        getAllowlistPermissions: allowlistServiceModule.getAllowlistPermissions,
        verifyLibraryAccess,
        enrichmentJobCoordinator,
      }),
    });

    server = http.createServer(app);
    await new Promise<void>(resolve => {
      server!.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>(resolve => {
        server!.close(() => {
          resolve();
        });
      });
      server = null;
    }
  });

  it('rejects unauthenticated tRPC calls and completes full authenticated library, book, reading-shelf, and delete workflow over HTTP', async () => {
    // 1. Unauthenticated tRPC client receives UNAUTHORIZED
    const unauthClient = createTRPCClient<AppRouter>({
      links: [httpLink({url: `${baseUrl}/trpc`})],
    });
    await expect(
      unauthClient.libraries.list.query({scopes: ['owned']}),
    ).rejects.toThrow(/Authentication required/);

    // 2. Authenticated tRPC client executes full lifecycle over real HTTP
    const client = createTRPCClient<AppRouter>({
      links: [
        httpLink({
          url: `${baseUrl}/trpc`,
          headers: () => ({Authorization: 'Bearer reader-jwt'}),
        }),
      ],
    });

    // Create library and verify real Firebase `displayName` populates `ownerName`
    const createdLib = await client.libraries.create.mutate({
      name: 'Smoke Archive',
    });
    expect(createdLib.id).toBeTruthy();
    expect(createdLib.ownerName).toBe('Smoke Reader');

    // List libraries
    const listedLibs = await client.libraries.list.query({scopes: ['owned']});
    expect(listedLibs.libraries.map(l => l.id)).toContain(createdLib.id);
    expect(
      listedLibs.libraries.find(l => l.id === createdLib.id)?.ownerName,
    ).toBe('Smoke Reader');

    // Batch-create book in library
    const batchCreated = await client.books.batchCreate.mutate({
      libraryId: createdLib.id,
      books: [
        {
          title: 'Piranesi',
          author: 'Susanna Clarke',
          isbn: '978-1-63557-563-7',
          primaryGenre: 'Fantasy',
        },
      ],
    });
    const createdBook = batchCreated.books[0];
    expect(createdBook?.id).toBeTruthy();
    const createdBookId = createdBook?.id ?? '';

    // Fetch book by ID
    const fetchedBook = await client.books.get.query({
      libraryId: createdLib.id,
      bookId: createdBookId,
    });
    expect(fetchedBook.title).toBe('Piranesi');
    expect(fetchedBook.author).toBe('Susanna Clarke');

    // Update reading status & verify reading shelf projection reflects it
    await client.readingStates.upsert.mutate({
      libraryId: createdLib.id,
      bookId: createdBookId,
      status: 'finished',
      rating: 5,
    });
    const shelf = await client.readingStates.list.query({status: 'all'});
    expect(shelf.counts.finished).toBe(1);
    expect(shelf.items[0]?.id).toBe(createdBookId);
    expect(shelf.items[0]?.readingStatus).toBe('finished');

    // Add a review and verify reviews.list returns it
    await client.reviews.upsert.mutate({
      libraryId: createdLib.id,
      bookId: createdBookId,
      rating: 5,
      text: 'Labyrinthine and deeply moving.',
    });
    const reviewsRes = await client.reviews.list.query({
      libraryId: createdLib.id,
      bookId: createdBookId,
    });
    expect(reviewsRes.reviews).toHaveLength(1);
    expect(reviewsRes.reviews[0]?.text).toBe('Labyrinthine and deeply moving.');

    // Delete book and verify library list is empty
    await client.books.batchDelete.mutate({
      libraryId: createdLib.id,
      bookIds: [createdBookId],
    });
    const afterDelete = await client.books.list.query({
      libraryId: createdLib.id,
    });
    expect(afterDelete.books).toHaveLength(0);
  });

  it('integrates real src/lib/trpc.ts splitLink + customFetch + createAppQueryClient with publicProcedure, 0 retries on 4xx, and 0 retry multiplication on 5xx mutations', async () => {
    const observedRequests: Array<{
      method: string;
      url: string;
      hasAuth: boolean;
    }> = [];
    let forceNextMutation503 = false;

    const instrumentedFetch: typeof fetch = async (input, init) => {
      const reqUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = (init?.method || 'GET').toUpperCase();
      const hdrs = new Headers(init?.headers);
      observedRequests.push({
        method,
        url: reqUrl,
        hasAuth: hdrs.has('authorization'),
      });
      if (forceNextMutation503 && method === 'POST') {
        return new Response(
          JSON.stringify([
            {
              error: {
                message: 'Upstream temporary outage',
                code: -32603,
                data: {
                  code: 'SERVICE_UNAVAILABLE',
                  httpStatus: 503,
                  path: 'libraries.create',
                },
              },
            },
          ]),
          {
            status: 503,
            headers: {'Content-Type': 'application/json'},
          },
        );
      }
      return fetch(input, init);
    };

    const appQueryClient = createAppQueryClient();

    // 1. Unauthenticated client using real splitLink + customFetch blocks protected tRPC calls locally before hitting the network
    const unauthCustomFetch = createCustomFetch({
      fetchFn: instrumentedFetch,
      getAuthHeadersFn: async () => ({}),
      retryDelaysMs: [0, 0],
      warmupRetryDelaysMs: [0, 0],
    });
    const unauthProtectedClient = createTRPCClient<AppRouter>({
      links: createTrpcClientLinks({
        url: `${baseUrl}/trpc`,
        headers: async () => ({}),
        fetch: unauthCustomFetch,
      }),
    });

    await expect(
      appQueryClient.fetchQuery({
        queryKey: [['libraries', 'list']],
        queryFn: () => unauthProtectedClient.libraries.list.query(),
      }),
    ).rejects.toThrow();
    expect(observedRequests).toHaveLength(0);

    // 2. Authenticated 4-lane splitLink client (Fast + Bulk + BatchGet POST + Slow) + real displayName ownerName
    observedRequests.length = 0;
    const authedCustomFetch = createCustomFetch({
      fetchFn: instrumentedFetch,
      getAuthHeadersFn: async () => ({Authorization: 'Bearer reader-jwt'}),
      retryDelaysMs: [0, 0],
      warmupRetryDelaysMs: [0, 0],
    });
    const authedClient = createTRPCClient<AppRouter>({
      links: createTrpcClientLinks({
        url: `${baseUrl}/trpc`,
        headers: async () => ({Authorization: 'Bearer reader-jwt'}),
        fetch: authedCustomFetch,
      }),
    });

    const created = await authedClient.libraries.create.mutate({
      name: 'Dual Lane Shelf',
    });
    expect(created.ownerName).toBe('Smoke Reader');

    // Run Fast Lane (`libraries.list`), BatchGet POST Lane (`books.batchGetDetails`), and Slow Lane (`enrichmentJobs.get`) concurrently
    observedRequests.length = 0;
    const [libsRes, detailsRes, jobStatusRes] = await Promise.all([
      authedClient.libraries.list.query({scopes: ['owned']}),
      authedClient.books.batchGetDetails.query({
        libraryId: created.id,
        bookIds: ['b-missing'],
      }),
      authedClient.enrichmentJobs.get.query({libraryId: created.id}),
    ]);
    expect(libsRes.libraries.some(l => l.id === created.id)).toBe(true);
    expect(detailsRes.details).toEqual({});
    expect(jobStatusRes).toBeNull();
    expect(
      observedRequests.some(
        r => r.method === 'POST' && r.url.includes('books.batchGetDetails'),
      ),
    ).toBe(true);

    // 3. 4xx NOT_FOUND query through real QueryClient + splitLink + customFetch -> exactly 1 HTTP call (0 retries)
    observedRequests.length = 0;
    await expect(
      appQueryClient.fetchQuery({
        queryKey: [
          ['libraries', 'get'],
          {input: {libraryId: 'nonexistent-lib'}},
        ],
        queryFn: () =>
          authedClient.libraries.get.query({libraryId: 'nonexistent-lib'}),
      }),
    ).rejects.toThrow();
    expect(observedRequests).toHaveLength(1);

    // 4. 503 POST mutation through real QueryClient mutation + splitLink + customFetch -> exactly 1 HTTP call (0 retry multiplication!)
    observedRequests.length = 0;
    forceNextMutation503 = true;
    const mutation = appQueryClient.getMutationCache().build(appQueryClient, {
      mutationFn: () =>
        authedClient.libraries.create.mutate({name: 'Should Not Multiply'}),
    });
    await expect(mutation.execute(undefined)).rejects.toThrow();
    expect(observedRequests).toHaveLength(1);
    expect(observedRequests[0]?.method).toBe('POST');
  });
});
