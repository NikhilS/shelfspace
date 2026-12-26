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
import {appRouter, type AppRouter} from './trpc/routers/_app';
import type * as metadataRegistryModule from './services/metadata/registry';
import {createContext} from './trpc/trpc';
import * as tokenVerifierModule from './auth/tokenVerifier';
import * as allowlistServiceModule from './auth/allowlistService';
import {verifyLibraryAccess} from './services/library';
import {enrichmentJobCoordinator} from './services/enrichmentJobCoordinator';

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
      unauthClient.library.list.query({scopes: ['owned']}),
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
    const createdLib = await client.library.create.mutate({
      name: 'Smoke Archive',
    });
    expect(createdLib.id).toBeTruthy();
    expect(createdLib.library.ownerName).toBe('Smoke Reader');

    // List libraries
    const listedLibs = await client.library.list.query({scopes: ['owned']});
    expect(listedLibs.libraries.map(l => l.id)).toContain(createdLib.id);
    expect(
      listedLibs.libraries.find(l => l.id === createdLib.id)?.ownerName,
    ).toBe('Smoke Reader');

    // Create book in library
    const createdBook = await client.book.create.mutate({
      libraryId: createdLib.id,
      title: 'Piranesi',
      author: 'Susanna Clarke',
      isbn: '978-1-63557-563-7',
      primaryGenre: 'Fantasy',
    });
    expect(createdBook.id).toBeTruthy();

    // Fetch book by ID
    const fetchedBook = await client.book.get.query({
      libraryId: createdLib.id,
      bookId: createdBook.id,
    });
    expect(fetchedBook.title).toBe('Piranesi');
    expect(fetchedBook.author).toBe('Susanna Clarke');

    // Update reading status & verify reading shelf projection reflects it
    await client.book.updateStatus.mutate({
      libraryId: createdLib.id,
      bookId: createdBook.id,
      status: 'finished',
      rating: 5,
    });
    const shelf = await client.readingTracker.getShelf.query({shelf: 'all'});
    expect(shelf.counts.finished).toBe(1);
    expect(shelf.items[0]?.id).toBe(createdBook.id);
    expect(shelf.items[0]?.readingStatus).toBe('finished');

    // Add a review and verify listReviews returns it
    await client.book.addReview.mutate({
      libraryId: createdLib.id,
      bookId: createdBook.id,
      rating: 5,
      text: 'Labyrinthine and deeply moving.',
    });
    const reviewsRes = await client.book.listReviews.query({
      libraryId: createdLib.id,
      bookId: createdBook.id,
    });
    expect(reviewsRes.reviews).toHaveLength(1);
    expect(reviewsRes.reviews[0]?.text).toBe('Labyrinthine and deeply moving.');

    // Delete book and verify library list is empty
    await client.book.delete.mutate({
      libraryId: createdLib.id,
      bookId: createdBook.id,
    });
    const afterDelete = await client.book.list.query({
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
                  path: 'library.create',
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

    // 1. Unauthenticated client using real splitLink + customFetch succeeds on publicProcedure
    const unauthCustomFetch = createCustomFetch({
      fetchFn: instrumentedFetch,
      getAuthHeadersFn: async () => ({}),
      retryDelaysMs: [0, 0],
      warmupRetryDelaysMs: [0, 0],
    });
    const publicClient = createTRPCClient<AppRouter>({
      links: createTrpcClientLinks({
        url: `${baseUrl}/trpc`,
        headers: async () => ({}),
        fetch: unauthCustomFetch,
      }),
    });

    const publicStatus = await appQueryClient.fetchQuery({
      queryKey: [['auth', 'publicStatus']],
      queryFn: () => publicClient.auth.publicStatus.query(),
    });
    expect(publicStatus).toEqual({ok: true, service: 'bookish'});
    expect(observedRequests).toHaveLength(1);
    expect(observedRequests[0]?.hasAuth).toBe(false);

    // 2. Authenticated dual-lane splitLink client (Fast Lane + Slow Lane) + real displayName ownerName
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

    const created = await authedClient.library.create.mutate({
      name: 'Dual Lane Shelf',
    });
    expect(created.library.ownerName).toBe('Smoke Reader');

    // Run Fast Lane (`library.list`) and Slow Lane (`enrichment.getJobStatus`) concurrently
    const [libsRes, jobStatusRes] = await Promise.all([
      authedClient.library.list.query({scopes: ['owned']}),
      authedClient.enrichment.getJobStatus.query({libraryId: created.id}),
    ]);
    expect(libsRes.libraries.some(l => l.id === created.id)).toBe(true);
    expect(jobStatusRes).toBeNull();

    // 3. 4xx NOT_FOUND query through real QueryClient + splitLink + customFetch -> exactly 1 HTTP call (0 retries)
    observedRequests.length = 0;
    await expect(
      appQueryClient.fetchQuery({
        queryKey: [['library', 'get'], {input: {libraryId: 'nonexistent-lib'}}],
        queryFn: () =>
          authedClient.library.get.query({libraryId: 'nonexistent-lib'}),
      }),
    ).rejects.toThrow();
    expect(observedRequests).toHaveLength(1);

    // 4. 503 POST mutation through real QueryClient mutation + splitLink + customFetch -> exactly 1 HTTP call (0 retry multiplication!)
    observedRequests.length = 0;
    forceNextMutation503 = true;
    const mutation = appQueryClient.getMutationCache().build(appQueryClient, {
      mutationFn: () =>
        authedClient.library.create.mutate({name: 'Should Not Multiply'}),
    });
    await expect(mutation.execute(undefined)).rejects.toThrow();
    expect(observedRequests).toHaveLength(1);
    expect(observedRequests[0]?.method).toBe('POST');
  });
});
