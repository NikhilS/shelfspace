// @vitest-environment node
import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import http from 'http';
import type {AddressInfo} from 'net';
import {
  clearDiagnosticBootLogs,
  createApiApp,
  getRecentDiagnosticBootLogs,
  SELF_DESTROYING_SW,
  type LoadedBackendModules,
} from './createApiApp';

interface RunningTestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startTestServer(
  app: http.RequestListener,
): Promise<RunningTestServer> {
  const server = http.createServer(app);
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close(err => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        });
      }),
  };
}

describe('Express HTTP & SSE API endpoints', () => {
  let running: RunningTestServer | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    clearDiagnosticBootLogs();
  });

  afterEach(async () => {
    if (running) {
      await running.close();
      running = null;
    }
  });

  it('serves /api/health, self-destroying /sw.js in dev, and JSON 404 for unknown /api routes', async () => {
    const app = createApiApp({isProd: false});
    running = await startTestServer(app);

    const healthRes = await fetch(`${running.baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('x-powered-by')).toBeNull();
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await healthRes.json()).toEqual({status: 'ok'});

    const legacyHealthRes = await fetch(`${running.baseUrl}/health`);
    expect(legacyHealthRes.status).toBe(200);

    const swRes = await fetch(`${running.baseUrl}/sw.js`);
    expect(swRes.status).toBe(200);
    expect(swRes.headers.get('cache-control')).toContain('no-store');
    expect(await swRes.text()).toBe(SELF_DESTROYING_SW);

    const notFoundRes = await fetch(`${running.baseUrl}/api/nonexistent`);
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.headers.get('content-type')).toContain(
      'application/json',
    );
    const body = (await notFoundRes.json()) as {error?: string};
    expect(body.error).toContain('Not Found');
  });

  it('sanitizes /api/client-log entries, records diagnostic boot logs, filters Vite WebSocket noise, and enforces rate limiting', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = createApiApp({
      isProd: false,
      clientLogMaxRequestsPerMinute: 2,
    });
    running = await startTestServer(app);

    // 1. HMR WebSocket noise is ignored cleanly
    const noiseRes = await fetch(`${running.baseUrl}/api/client-log`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        level: 'error',
        message: 'WebSocket closed without opened',
      }),
    });
    expect(noiseRes.status).toBe(200);
    expect(await noiseRes.json()).toEqual({received: true, ignored: true});
    expect(errSpy).not.toHaveBeenCalled();
    expect(getRecentDiagnosticBootLogs()).toHaveLength(0);

    // 2. Normal client error is sanitized (newlines stripped), logged, and buffered
    const validRes = await fetch(`${running.baseUrl}/api/client-log`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        level: 'warn\nINJECTED',
        message: 'Render crash\r\nforged line',
        url: 'https://bookish.app/library/1',
      }),
    });
    expect(validRes.status).toBe(200);
    expect(await validRes.json()).toEqual({received: true});
    expect(errSpy).toHaveBeenCalledTimes(1);
    const logged = String(errSpy.mock.calls[0]?.[0] ?? '');
    expect(logged).not.toContain('\n');
    expect(logged).not.toContain('\r');

    const recentLogs = getRecentDiagnosticBootLogs();
    expect(recentLogs).toHaveLength(1);
    expect(recentLogs[0]?.source).toBe('client');
    expect(recentLogs[0]?.message).toBe('Render crash forged line');

    // 3. Exceeding per-minute cap returns 429
    const throttledRes = await fetch(`${running.baseUrl}/api/client-log`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({message: 'Third request'}),
    });
    expect(throttledRes.status).toBe(429);

    errSpy.mockRestore();
  });

  it('enforces Bearer-only auth, library access, SSE framing, concurrency limits, and disconnect cleanup on /api/enrichment/stream', async () => {
    const listeners = new Set<
      (evt: {type: string; payload: unknown}) => void
    >();
    const mockUnsubscribe = vi.fn(
      (fn: (evt: {type: string; payload: unknown}) => void) => {
        listeners.delete(fn);
      },
    );

    const mockModules: LoadedBackendModules = {
      trpcMiddleware: (_req, res) => {
        res.status(200).json({});
      },
      TokenVerifier: {
        extractTokenFromHeader: (header?: string) => {
          if (!header || !header.startsWith('Bearer ')) {
            return null;
          }
          return header.slice('Bearer '.length);
        },
        verify: vi.fn(async (token: string) => {
          if (token === 'valid-token') {
            return {uid: 'u1', email: 'reader@example.com', name: 'Reader'};
          }
          if (token === 'blocked-token') {
            return {uid: 'u2', email: 'blocked@example.com', name: 'Blocked'};
          }
          return null;
        }),
      } as unknown as LoadedBackendModules['TokenVerifier'],
      AllowlistService: {
        getPermissions: vi.fn(async (email: string) => ({
          isAppAllowed: email === 'reader@example.com',
          isAdmin: false,
          hasAiPlan: true,
        })),
      } as unknown as LoadedBackendModules['AllowlistService'],
      LibraryService: {
        verifyLibraryAccess: vi.fn(
          async (_uid: string, _email: string, libraryId: string) => {
            if (libraryId !== 'lib_1') {
              throw new Error('Forbidden');
            }
            return true;
          },
        ),
      } as unknown as LoadedBackendModules['LibraryService'],
      enrichmentJobCoordinator: {
        getJobStatus: vi.fn(async () => ({
          jobId: 'job-1',
          libraryId: 'lib_1',
          status: 'running',
        })),
        subscribeToLibrary: vi.fn(
          (
            _libraryId: string,
            cb: (evt: {type: string; payload: unknown}) => void,
          ) => {
            listeners.add(cb);
            return () => mockUnsubscribe(cb);
          },
        ),
      } as unknown as LoadedBackendModules['enrichmentJobCoordinator'],
    };

    const app = createApiApp({
      isProd: false,
      loadBackendModules: async () => mockModules,
      sseMaxConcurrentPerUser: 1,
      sseHeartbeatIntervalMs: 60_000,
    });
    running = await startTestServer(app);

    // 1. Rejects query-string token auth
    const queryTokenRes = await fetch(
      `${running.baseUrl}/api/enrichment/stream?libraryId=lib_1&token=secret`,
    );
    expect(queryTokenRes.status).toBe(400);

    // 2. Rejects invalid libraryId
    const badIdRes = await fetch(
      `${running.baseUrl}/api/enrichment/stream?libraryId=../evil`,
      {headers: {Authorization: 'Bearer valid-token'}},
    );
    expect(badIdRes.status).toBe(400);

    // 3. Rejects missing/invalid Bearer token with 401
    const unauthRes = await fetch(
      `${running.baseUrl}/api/enrichment/stream?libraryId=lib_1`,
    );
    expect(unauthRes.status).toBe(401);

    // 4. Rejects non-allowlisted user with 403
    const notAllowedRes = await fetch(
      `${running.baseUrl}/api/enrichment/stream?libraryId=lib_1`,
      {headers: {Authorization: 'Bearer blocked-token'}},
    );
    expect(notAllowedRes.status).toBe(403);

    // 5. Rejects unauthorized library with 403
    const wrongLibRes = await fetch(
      `${running.baseUrl}/api/enrichment/stream?libraryId=lib_other`,
      {headers: {Authorization: 'Bearer valid-token'}},
    );
    expect(wrongLibRes.status).toBe(403);

    // 6. Streams initial snapshot + live events and enforces concurrency limit (1 slot)
    const ac = new AbortController();
    const streamRes = await fetch(
      `${running.baseUrl}/api/enrichment/stream?libraryId=lib_1`,
      {
        headers: {Authorization: 'Bearer valid-token'},
        signal: ac.signal,
      },
    );
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get('content-type')).toContain(
      'text/event-stream',
    );

    const reader = streamRes.body?.getReader();
    expect(reader).toBeDefined();
    const decoder = new TextDecoder();

    // First chunk should include the initial job:snapshot event
    const firstChunk = await reader!.read();
    const firstText = decoder.decode(firstChunk.value);
    expect(firstText).toContain('event: job:snapshot');
    expect(firstText).toContain('"jobId":"job-1"');

    // Second concurrent stream for same user must be rejected with 429
    const overflowRes = await fetch(
      `${running.baseUrl}/api/enrichment/stream?libraryId=lib_1`,
      {headers: {Authorization: 'Bearer valid-token'}},
    );
    expect(overflowRes.status).toBe(429);

    // Emit live event through coordinator subscription
    for (const listener of listeners) {
      listener({type: 'book:progress', payload: {bookId: 'b1', stage: 'done'}});
    }
    const secondChunk = await reader!.read();
    const secondText = decoder.decode(secondChunk.value);
    expect(secondText).toContain('event: book:progress');
    expect(secondText).toContain('"bookId":"b1"');

    // Close stream and verify cleanup releases concurrency slot & unsubscribes
    ac.abort();
    await reader!.cancel().catch(() => {});
    await vi.waitFor(() => {
      expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    });

    // User can open a new stream immediately after disconnect cleanup
    const ac2 = new AbortController();
    const reconnectRes = await fetch(
      `${running.baseUrl}/api/enrichment/stream?libraryId=lib_1`,
      {
        headers: {Authorization: 'Bearer valid-token'},
        signal: ac2.signal,
      },
    );
    expect(reconnectRes.status).toBe(200);
    ac2.abort();
    await reconnectRes.body?.cancel().catch(() => {});
  });

  it('compresses standard batched /trpc JSON responses with gzip while keeping jsonl streaming responses unbuffered', async () => {
    const largeItems = Array.from({length: 120}, (_, idx) => ({
      id: `book_${idx}`,
      title: `Collected Archival Edition Volume ${idx}`,
      synopsis:
        'A richly detailed scholarly monograph exploring literary cartography and bibliography.',
    }));

    const app = createApiApp({
      isProd: true,
      loadBackendModules: async () => ({
        trpcMiddleware: (_req, res) => {
          res.status(200).json([{result: {data: largeItems}}]);
        },
        TokenVerifier: {} as LoadedBackendModules['TokenVerifier'],
        AllowlistService: {} as LoadedBackendModules['AllowlistService'],
        LibraryService: {} as LoadedBackendModules['LibraryService'],
      }),
    });
    running = await startTestServer(app);

    const requestRawHeaders = (headers: Record<string, string>) =>
      new Promise<http.IncomingHttpHeaders>((resolve, reject) => {
        const req = http.request(
          `${running!.baseUrl}/trpc/library.list,readingTracker.getShelf?batch=1`,
          {method: 'GET', headers},
          res => {
            res.resume();
            res.on('end', () => resolve(res.headers));
          },
        );
        req.on('error', reject);
        req.end();
      });

    const fastLaneHeaders = await requestRawHeaders({
      'Accept-Encoding': 'gzip',
    });
    expect(fastLaneHeaders['content-encoding']).toBe('gzip');

    const slowLaneStreamHeaders = await requestRawHeaders({
      'Accept-Encoding': 'gzip',
      'trpc-accept': 'application/jsonl',
    });
    expect(slowLaneStreamHeaders['content-encoding']).toBeUndefined();
  });
});
