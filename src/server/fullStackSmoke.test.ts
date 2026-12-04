// @vitest-environment node
import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import http from 'http';
import type {AddressInfo} from 'net';
import {createTRPCClient, httpLink} from '@trpc/client';
import * as trpcExpress from '@trpc/server/adapters/express';
import {FakeFirestore} from './testing/fakeFirestore';
import {createApiApp} from './createApiApp';
import {appRouter, type AppRouter} from './trpc/routers/_app';
import {createContext} from './trpc/trpc';
import {TokenVerifier, AllowlistService} from './auth';
import {LibraryService} from './services/library';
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
  const actual = await vi.importActual<
    typeof import('./services/metadata/registry')
  >('./services/metadata/registry');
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

    vi.spyOn(TokenVerifier, 'verify').mockImplementation(
      async (token: string) => {
        if (token === 'reader-jwt') {
          return {
            uid: 'uid-smoke-1',
            email: 'smoke@example.com',
            name: 'Smoke Reader',
          };
        }
        return null;
      },
    );
    vi.spyOn(AllowlistService, 'getPermissions').mockResolvedValue({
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
        TokenVerifier,
        AllowlistService,
        LibraryService,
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

    // Create library
    const createdLib = await client.library.create.mutate({
      name: 'Smoke Archive',
    });
    expect(createdLib.id).toBeTruthy();

    // List libraries
    const listedLibs = await client.library.list.query({scopes: ['owned']});
    expect(listedLibs.libraries.map(l => l.id)).toContain(createdLib.id);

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
});
