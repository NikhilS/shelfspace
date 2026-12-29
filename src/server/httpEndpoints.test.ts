// @vitest-environment node
import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  clearDiagnosticBootLogs,
  createApiApp,
  getRecentDiagnosticBootLogs,
  SELF_DESTROYING_SW,
  type LoadedBackendModules,
} from './createApiApp';
import {mountProductionStaticRoutes} from './productionStatic';
import {serverLogger} from './logging/logger';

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
    expect(healthRes.headers.get('x-frame-options')).toBe('DENY');
    expect(healthRes.headers.get('content-security-policy')).toContain(
      "frame-ancestors 'none'",
    );
    expect(healthRes.headers.get('cross-origin-opener-policy')).toBe(
      'same-origin-allow-popups',
    );
    expect(healthRes.headers.get('permissions-policy')).toContain(
      'camera=(self)',
    );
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
    const body = (await notFoundRes.json()) as {
      error?: {code?: number; status?: string; message?: string};
    };
    expect(body.error?.code).toBe(404);
    expect(body.error?.status).toBe('NOT_FOUND');
    expect(body.error?.message).toContain('Not Found');
  });

  it('sanitizes /api/internal/clientLogs entries, records diagnostic boot logs, filters Vite WebSocket noise, and enforces rate limiting', async () => {
    const errSpy = vi.spyOn(serverLogger, 'error').mockImplementation(() => {});
    const app = createApiApp({
      isProd: false,
      clientLogMaxRequestsPerMinute: 2,
    });
    running = await startTestServer(app);

    // 1. HMR WebSocket noise is ignored cleanly
    const noiseRes = await fetch(`${running.baseUrl}/api/internal/clientLogs`, {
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
    const validRes = await fetch(`${running.baseUrl}/api/internal/clientLogs`, {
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
    const loggedMeta = JSON.stringify(errSpy.mock.calls[0]?.[0] ?? {});
    const loggedMessage = String(errSpy.mock.calls[0]?.[1] ?? '');
    expect(loggedMeta).not.toContain('\\n');
    expect(loggedMeta).not.toContain('\\r');
    expect(loggedMessage).not.toContain('\n');
    expect(loggedMessage).not.toContain('\r');

    const recentLogs = getRecentDiagnosticBootLogs();
    expect(recentLogs).toHaveLength(1);
    expect(recentLogs[0]?.source).toBe('client');
    expect(recentLogs[0]?.message).toBe('Render crash forged line');

    // 3. Exceeding per-minute cap returns 429
    const throttledRes = await fetch(
      `${running.baseUrl}/api/internal/clientLogs`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({message: 'Third request'}),
      },
    );
    expect(throttledRes.status).toBe(429);

    errSpy.mockRestore();
  });

  it('enforces Bearer-only auth, library access, SSE framing, concurrency limits, and disconnect cleanup on /api/internal/libraries/:libraryId/enrichmentJobs:stream', async () => {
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
      extractTokenFromHeader: (header?: string) => {
        if (!header || !header.startsWith('Bearer ')) {
          return null;
        }
        return header.slice('Bearer '.length);
      },
      verifyIdToken: vi.fn(async (token: string) => {
        if (token === 'valid-token') {
          return {uid: 'u1', email: 'reader@example.com', name: 'Reader'};
        }
        if (token === 'blocked-token') {
          return {uid: 'u2', email: 'blocked@example.com', name: 'Blocked'};
        }
        return null;
      }),
      getAllowlistPermissions: vi.fn(async (email?: string | null) => ({
        isAppAllowed: email === 'reader@example.com',
        isAdmin: false,
        hasAiPlan: true,
      })),
      verifyLibraryAccess: vi.fn(
        async (_uid: string, _email: string | undefined, libraryId: string) => {
          if (libraryId !== 'lib_1') {
            throw new Error('Forbidden');
          }
          return true;
        },
      ),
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
      `${running.baseUrl}/api/internal/libraries/lib_1/enrichmentJobs:stream?token=secret`,
    );
    expect(queryTokenRes.status).toBe(400);

    // 2. Rejects invalid libraryId
    const badIdRes = await fetch(
      `${running.baseUrl}/api/internal/libraries/bad%24id/enrichmentJobs:stream`,
      {headers: {Authorization: 'Bearer valid-token'}},
    );
    expect(badIdRes.status).toBe(400);

    // 3. Rejects missing/invalid Bearer token with 401
    const unauthRes = await fetch(
      `${running.baseUrl}/api/internal/libraries/lib_1/enrichmentJobs:stream`,
    );
    expect(unauthRes.status).toBe(401);

    // 4. Rejects non-allowlisted user with 403
    const notAllowedRes = await fetch(
      `${running.baseUrl}/api/internal/libraries/lib_1/enrichmentJobs:stream`,
      {headers: {Authorization: 'Bearer blocked-token'}},
    );
    expect(notAllowedRes.status).toBe(403);

    // 5. Rejects unauthorized library with 403
    const wrongLibRes = await fetch(
      `${running.baseUrl}/api/internal/libraries/lib_other/enrichmentJobs:stream`,
      {headers: {Authorization: 'Bearer valid-token'}},
    );
    expect(wrongLibRes.status).toBe(403);

    // 6. Streams initial snapshot + live events and enforces concurrency limit (1 slot)
    const ac = new AbortController();
    const streamRes = await fetch(
      `${running.baseUrl}/api/internal/libraries/lib_1/enrichmentJobs:stream`,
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
      `${running.baseUrl}/api/internal/libraries/lib_1/enrichmentJobs:stream`,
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
      `${running.baseUrl}/api/internal/libraries/lib_1/enrichmentJobs:stream`,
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
        extractTokenFromHeader: () => null,
        verifyIdToken: async () => null,
        getAllowlistPermissions: async () => ({
          isAppAllowed: false,
          isAdmin: false,
          hasAiPlan: false,
        }),
        verifyLibraryAccess: async () => false,
      }),
    });
    running = await startTestServer(app);

    const requestRawHeaders = (headers: Record<string, string>) =>
      new Promise<http.IncomingHttpHeaders>((resolve, reject) => {
        const req = http.request(
          `${running!.baseUrl}/trpc/libraries.list,readingStates.list?batch=1`,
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

  it('blocks /server.cjs.map and /server.cjs in production static routes while serving SPA index.html', async () => {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'shelfspace-dist-'));
    try {
      fs.writeFileSync(
        path.join(tmpDist, 'index.html'),
        '<!doctype html><html><body>OK</body></html>',
      );
      fs.writeFileSync(
        path.join(tmpDist, 'server.cjs'),
        'module.exports = "secret";',
      );
      fs.writeFileSync(
        path.join(tmpDist, 'server.cjs.map'),
        '{"sourcesContent":["secret"]}',
      );
      fs.writeFileSync(
        path.join(tmpDist, 'bundle.js.map'),
        '{"sourcesContent":["client-map"]}',
      );

      const app = createApiApp({isProd: true});
      mountProductionStaticRoutes(app, {distPath: tmpDist});
      running = await startTestServer(app);

      const mapRes = await fetch(`${running.baseUrl}/server.cjs.map`);
      expect(mapRes.status).toBe(404);

      const bundleRes = await fetch(`${running.baseUrl}/server.cjs`);
      expect(bundleRes.status).toBe(404);

      const anyMapRes = await fetch(`${running.baseUrl}/bundle.js.map`);
      expect(anyMapRes.status).toBe(404);

      const rootRes = await fetch(`${running.baseUrl}/`);
      expect(rootRes.status).toBe(200);
      expect(await rootRes.text()).toContain('OK');
    } finally {
      fs.rmSync(tmpDist, {recursive: true, force: true});
    }
  });

  it('ignores spoofed X-Forwarded-For on rate limiting when trustProxy is disabled and scopes 15MB JSON limit to exact authenticated routes', async () => {
    const app = createApiApp({
      isProd: true,
      trustProxy: false,
      clientLogMaxRequestsPerMinute: 1,
    });
    running = await startTestServer(app);

    const first = await fetch(`${running.baseUrl}/api/internal/clientLogs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '1.2.3.4',
      },
      body: JSON.stringify({message: 'first'}),
    });
    expect(first.status).toBe(200);

    // Changing X-Forwarded-For must NOT bypass rate limiter when trustProxy is false
    const second = await fetch(`${running.baseUrl}/api/internal/clientLogs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '5.6.7.8',
      },
      body: JSON.stringify({message: 'second'}),
    });
    expect(second.status).toBe(429);

    // Unauthenticated >2MB payload on image upload path must be rejected with 413
    const oversizedPayload = JSON.stringify({data: 'x'.repeat(2_200_000)});
    const unauthBig = await fetch(
      `${running.baseUrl}/trpc/catalog.parseShelfImage`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: oversizedPayload,
      },
    );
    expect(unauthBig.status).toBe(413);
  });

  it('emits Cache-Control: private and Vary headers on OAuth discovery when APP_URL is unset, and ignores Host poisoning when APP_URL is set', async () => {
    const prevAppUrl = process.env.APP_URL;
    try {
      delete process.env.APP_URL;
      const app = createApiApp({isProd: false, trustProxy: false});
      running = await startTestServer(app);

      const devDiscovery = await fetch(
        `${running.baseUrl}/.well-known/oauth-authorization-server`,
        {
          headers: {
            'X-Forwarded-Host': 'evil.attacker.tld',
            'X-Forwarded-Proto': 'https',
          },
        },
      );
      expect(devDiscovery.status).toBe(200);
      expect(devDiscovery.headers.get('cache-control')).toContain('private');
      const vary = (devDiscovery.headers.get('vary') || '').toLowerCase();
      expect(vary).toContain('host');
      expect(vary).toContain('x-forwarded-host');
      expect(vary).toContain('x-forwarded-proto');
      const devBody = (await devDiscovery.json()) as {issuer: string};
      expect(devBody.issuer).not.toContain('evil.attacker.tld');

      process.env.APP_URL = 'https://bookish.example.org';
      const prodDiscovery = await fetch(
        `${running.baseUrl}/.well-known/oauth-authorization-server`,
        {
          headers: {
            'X-Forwarded-Host': 'evil.attacker.tld',
          },
        },
      );
      expect(prodDiscovery.status).toBe(200);
      expect(prodDiscovery.headers.get('cache-control')).toContain(
        'public, max-age=300',
      );
      const prodBody = (await prodDiscovery.json()) as {issuer: string};
      expect(prodBody.issuer).toBe('https://bookish.example.org');
    } finally {
      if (prevAppUrl === undefined) {
        delete process.env.APP_URL;
      } else {
        process.env.APP_URL = prevAppUrl;
      }
    }
  });

  it('enforces auth & AI plan gating on POST /api/internal/books:streamInsights and emits unbuffered SSE chunk/done frames', async () => {
    const streamFn = vi.fn(
      async (
        _title: string,
        _author: string,
        _type: string,
        onChunk: (text: string) => void,
      ) => {
        onChunk('First literary insight. ');
        onChunk('Second literary insight.');
        return 'First literary insight. Second literary insight.';
      },
    );

    const mockModules: LoadedBackendModules = {
      trpcMiddleware: (_req, res) => {
        res.status(200).json({});
      },
      extractTokenFromHeader: (header?: string) =>
        header?.startsWith('Bearer ') ? header.slice(7) : null,
      verifyIdToken: vi.fn(async (token: string) => {
        if (token === 'ai-user-token') {
          return {uid: 'u-ai', email: 'ai@example.com', name: 'AI Reader'};
        }
        if (token === 'basic-user-token') {
          return {
            uid: 'u-basic',
            email: 'basic@example.com',
            name: 'Basic Reader',
          };
        }
        return null;
      }),
      getAllowlistPermissions: vi.fn(async (email?: string | null) => ({
        isAppAllowed: true,
        isAdmin: false,
        hasAiPlan: email === 'ai@example.com',
      })),
      verifyLibraryAccess: async () => true,
      generateBookInsightsStream: streamFn,
    };

    const app = createApiApp({
      isProd: true,
      loadBackendModules: async () => mockModules,
    });
    running = await startTestServer(app);

    // 1. Unauthenticated -> 401
    const unauth = await fetch(
      `${running.baseUrl}/api/internal/books:streamInsights`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          title: 'Dune',
          author: 'Frank Herbert',
          type: 'catchup',
        }),
      },
    );
    expect(unauth.status).toBe(401);

    // 2. Missing AI plan -> 403
    const noPlan = await fetch(
      `${running.baseUrl}/api/internal/books:streamInsights`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer basic-user-token',
        },
        body: JSON.stringify({
          title: 'Dune',
          author: 'Frank Herbert',
          type: 'catchup',
        }),
      },
    );
    expect(noPlan.status).toBe(403);

    // 3. Invalid payload -> 400
    const badBody = await fetch(
      `${running.baseUrl}/api/internal/books:streamInsights`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ai-user-token',
        },
        body: JSON.stringify({title: '', type: 'unknown'}),
      },
    );
    expect(badBody.status).toBe(400);

    // 4. Authorized AI-plan user -> 200 SSE stream with uncompressed chunks + done
    const streamRes = await fetch(
      `${running.baseUrl}/api/internal/books:streamInsights`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          'Accept-Encoding': 'gzip',
          Authorization: 'Bearer ai-user-token',
        },
        body: JSON.stringify({
          title: 'Dune',
          author: 'Frank Herbert',
          type: 'catchup',
        }),
      },
    );
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get('content-type')).toContain(
      'text/event-stream',
    );
    expect(streamRes.headers.get('content-encoding')).toBeNull();
    const text = await streamRes.text();
    expect(text).toContain(
      'event: chunk\ndata: {"text":"First literary insight. "}',
    );
    expect(text).toContain(
      'event: chunk\ndata: {"text":"Second literary insight."}',
    );
    expect(text).toContain('event: done\ndata: {"ok":true}');
    expect(streamFn).toHaveBeenCalledTimes(1);
  });

  it('streams progressive Author & Book deduplication scan and batch-resolve SSE frames with role-based access enforcement', async () => {
    const scanFn = vi.fn(
      async (params: {
        userId: string;
        libraryId: string;
        allowAiAdjudication: boolean;
        forceRefresh?: boolean;
        onEvent?: (evt: {type: string; payload: unknown}) => void;
      }) => {
        params.onEvent?.({
          type: 'scan:stage',
          payload: {
            stage: 'loading_catalog',
            percent: 15,
            message: 'Reading shelf catalog...',
          },
        });
        params.onEvent?.({
          type: 'scan:deterministic_ready',
          payload: {
            percent: 65,
            clusters: [],
            pendingAiCount: 0,
            scannedBooks: 42,
            uniqueAuthors: 18,
          },
        });
        params.onEvent?.({
          type: 'scan:complete',
          payload: {
            percent: 100,
            fromCache: false,
            durationMs: 35,
            report: {
              version: 1,
              algorithmVersion: 1,
              libraryId: params.libraryId,
              catalogFingerprint: 'fp-1',
              summary: {
                totalClusters: 0,
                authorClusterCount: 0,
                bookClusterCount: 0,
                highConfidenceCount: 0,
                scannedBooks: 42,
                uniqueAuthors: 18,
              },
              clusters: [],
              updatedAt: '2026-12-28T00:00:00.000Z',
            },
          },
        });
      },
    );

    const batchResolveFn = vi.fn(
      async (params: {
        userId: string;
        allowAiAdjudication: boolean;
        input: {libraryId: string; items: unknown[]};
        onProgress?: (evt: unknown) => void;
      }) => {
        params.onProgress?.({
          completedCount: 1,
          totalCount: 1,
          percent: 95,
          updatedBooksSoFar: 3,
          propagatedBiosSoFar: 1,
          lastResolvedClusterId: 'ac-1',
          currentLabel: 'Standardizing "P. G. Wodehouse"...',
        });
        return {
          resolvedCount: 1,
          failedClusters: [],
          totalBooksUpdated: 3,
          totalBiosPropagated: 1,
          authorResolutions: [],
          bookResolutions: [],
          report: {
            version: 1,
            algorithmVersion: 1,
            libraryId: params.input.libraryId,
            catalogFingerprint: 'fp-2',
            summary: {
              totalClusters: 0,
              authorClusterCount: 0,
              bookClusterCount: 0,
              highConfidenceCount: 0,
              scannedBooks: 42,
              uniqueAuthors: 17,
            },
            clusters: [],
            updatedAt: '2026-12-28T00:01:00.000Z',
          },
        };
      },
    );

    const mockModules: LoadedBackendModules = {
      trpcMiddleware: (_req, res) => {
        res.status(200).json({});
      },
      extractTokenFromHeader: (header?: string) =>
        header?.startsWith('Bearer ') ? header.slice(7) : null,
      verifyIdToken: vi.fn(async (token: string) => {
        if (token === 'editor-token') {
          return {uid: 'u-ed', email: 'editor@example.com', name: 'Editor'};
        }
        if (token === 'viewer-token') {
          return {uid: 'u-vw', email: 'viewer@example.com', name: 'Viewer'};
        }
        return null;
      }),
      getAllowlistPermissions: vi.fn(async () => ({
        isAppAllowed: true,
        isAdmin: false,
        hasAiPlan: true,
      })),
      verifyLibraryAccess: vi.fn(
        async (
          uid: string,
          _email: string | undefined,
          _libraryId: string,
          requiredRole?: string,
        ) => {
          if (uid === 'u-vw' && requiredRole === 'editor') {
            throw new Error('Forbidden');
          }
          return true;
        },
      ),
      scanLibraryDuplicatesWithProgress:
        scanFn as unknown as LoadedBackendModules['scanLibraryDuplicatesWithProgress'],
      batchResolveDuplicatesWithProgress:
        batchResolveFn as unknown as LoadedBackendModules['batchResolveDuplicatesWithProgress'],
    };

    const app = createApiApp({
      isProd: false,
      loadBackendModules: async () => mockModules,
    });
    running = await startTestServer(app);

    // 1. Unauthenticated GET -> 401
    const unauthScan = await fetch(
      `${running.baseUrl}/api/internal/libraries/lib_1/duplicateClusters:stream`,
    );
    expect(unauthScan.status).toBe(401);

    // 2. Viewer CAN read GET /duplicateClusters:stream -> 200 SSE
    const scanRes = await fetch(
      `${running.baseUrl}/api/internal/libraries/lib_1/duplicateClusters:stream?forceRefresh=true`,
      {
        headers: {
          Accept: 'text/event-stream',
          Authorization: 'Bearer viewer-token',
        },
      },
    );
    expect(scanRes.status).toBe(200);
    expect(scanRes.headers.get('content-type')).toContain('text/event-stream');
    const scanBody = await scanRes.text();
    expect(scanBody).toContain('event: scan:stage');
    expect(scanBody).toContain('event: scan:deterministic_ready');
    expect(scanBody).toContain('event: scan:complete');
    expect(scanFn).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u-vw',
        libraryId: 'lib_1',
        forceRefresh: true,
      }),
    );

    // 3. Viewer CANNOT mutate POST /duplicateClusters:batchResolveStream -> 403
    const viewerResolve = await fetch(
      `${running.baseUrl}/api/internal/libraries/lib_1/duplicateClusters:batchResolveStream`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer viewer-token',
        },
        body: JSON.stringify({
          items: [
            {
              clusterId: 'ac-1',
              kind: 'author',
              canonicalAuthor: 'P. G. Wodehouse',
              variantAuthors: ['PG Wodehouse'],
            },
          ],
        }),
      },
    );
    expect(viewerResolve.status).toBe(403);

    // 4. Editor CAN mutate POST /duplicateClusters:batchResolveStream -> 200 SSE progress + complete
    const editorResolve = await fetch(
      `${running.baseUrl}/api/internal/libraries/lib_1/duplicateClusters:batchResolveStream`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          Authorization: 'Bearer editor-token',
        },
        body: JSON.stringify({
          items: [
            {
              clusterId: 'ac-1',
              kind: 'author',
              canonicalAuthor: 'P. G. Wodehouse',
              variantAuthors: ['PG Wodehouse'],
            },
          ],
        }),
      },
    );
    expect(editorResolve.status).toBe(200);
    expect(editorResolve.headers.get('content-type')).toContain(
      'text/event-stream',
    );
    const resolveText = await editorResolve.text();
    expect(resolveText).toContain('event: resolve:progress');
    expect(resolveText).toContain('event: resolve:complete');
    expect(batchResolveFn).toHaveBeenCalledTimes(1);
  });
});
