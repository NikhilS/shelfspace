// @vitest-environment node
import {afterEach, describe, expect, it} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'vm';
import {
  computeServiceWorkerBuildDigest,
  stampServiceWorkerFile,
} from '../../scripts/build/swBuildVersion';

interface RecordedCacheEntry {
  requestUrl: string;
  response: Response;
}

interface FakeCacheBucket {
  name: string;
  entries: Map<string, RecordedCacheEntry>;
  putCount: number;
  deleteCount: number;
  match: (req: Request | string) => Promise<Response | undefined>;
  put: (req: Request | string, res: Response) => Promise<void>;
  delete: (req: Request | string) => Promise<boolean>;
  keys: () => Promise<Array<{url: string}>>;
}

function normalizeCacheKey(req: Request | string | {url: string}): string {
  if (typeof req === 'string') {
    return req;
  }
  return req.url;
}

function createMemoryCaches() {
  const buckets = new Map<string, FakeCacheBucket>();

  const getOrCreate = (name: string): FakeCacheBucket => {
    let bucket = buckets.get(name);
    if (!bucket) {
      const entries = new Map<string, RecordedCacheEntry>();
      bucket = {
        name,
        entries,
        putCount: 0,
        deleteCount: 0,
        match: async req => {
          const hit = entries.get(normalizeCacheKey(req));
          return hit ? hit.response.clone() : undefined;
        },
        put: async (req, res) => {
          const key = normalizeCacheKey(req);
          bucket!.putCount += 1;
          entries.set(key, {requestUrl: key, response: res});
        },
        delete: async req => {
          const key = normalizeCacheKey(req);
          const deleted = entries.delete(key);
          if (deleted) {
            bucket!.deleteCount += 1;
          }
          return deleted;
        },
        keys: async () => Array.from(entries.keys()).map(url => ({url})),
      };
      buckets.set(name, bucket);
    }
    return bucket;
  };

  return {
    buckets,
    api: {
      open: async (name: string) => getOrCreate(name),
      keys: async () => Array.from(buckets.keys()),
      delete: async (name: string) => buckets.delete(name),
      match: async (req: Request | string) => {
        for (const bucket of buckets.values()) {
          const hit = await bucket.match(req);
          if (hit) {
            return hit;
          }
        }
        return undefined;
      },
    },
  };
}

interface SwRuntimeFetchEvent {
  request: Request;
  respondWith: (promise: Promise<Response> | Response) => void;
  waitUntil: (promise: Promise<unknown>) => void;
}

function createOpaqueCoverResponse(): Response {
  const res = new Response(null, {status: 200});
  Object.defineProperty(res, 'type', {value: 'opaque', configurable: true});
  Object.defineProperty(res, 'ok', {value: false, configurable: true});
  const origClone = res.clone.bind(res);
  res.clone = () => {
    const cloned = origClone();
    Object.defineProperty(cloned, 'type', {
      value: 'opaque',
      configurable: true,
    });
    Object.defineProperty(cloned, 'ok', {value: false, configurable: true});
    return cloned;
  };
  return res;
}

function loadSwRuntimeHarness(
  fetchImpl: (req: Request | string) => Promise<Response>,
  origin = 'https://bookish.example.org',
) {
  const swSource = fs.readFileSync(
    path.resolve(process.cwd(), 'public/sw.js'),
    'utf-8',
  );
  const listeners = new Map<
    string,
    Array<(evt: SwRuntimeFetchEvent) => void>
  >();
  const memoryCaches = createMemoryCaches();

  const sandboxSelf = {
    location: new URL(`${origin}/sw.js`),
    skipWaiting: async () => undefined,
    clients: {
      claim: async () => undefined,
      matchAll: async () => [],
    },
    addEventListener: (
      type: string,
      handler: (evt: SwRuntimeFetchEvent) => void,
    ) => {
      const list = listeners.get(type) ?? [];
      list.push(handler);
      listeners.set(type, list);
    },
  };

  const context = vm.createContext({
    self: sandboxSelf,
    caches: memoryCaches.api,
    fetch: fetchImpl,
    URL,
    Response,
    Request,
    Headers,
    Promise,
    Set,
    Number,
    String,
    Date,
  });

  vm.runInContext(swSource, context, {filename: 'public/sw.js'});

  const dispatchFetch = async (
    request: Request,
  ): Promise<{response: Response | null}> => {
    const fetchListeners = listeners.get('fetch') ?? [];
    let responsePromise: Promise<Response> | Response | null = null;
    const waitPromises: Array<Promise<unknown>> = [];
    const evt: SwRuntimeFetchEvent = {
      request,
      respondWith: p => {
        responsePromise = p;
      },
      waitUntil: p => {
        waitPromises.push(Promise.resolve(p));
      },
    };
    for (const handler of fetchListeners) {
      handler(evt);
    }
    const response = responsePromise
      ? await Promise.resolve(responsePromise)
      : null;
    if (waitPromises.length > 0) {
      await Promise.all(waitPromises);
    }
    return {response};
  };

  const dispatchMessage = async (data: unknown): Promise<void> => {
    const msgListeners = listeners.get('message') ?? [];
    const waitPromises: Array<Promise<unknown>> = [];
    const evt = {
      data,
      waitUntil: (p: Promise<unknown>) => {
        waitPromises.push(Promise.resolve(p));
      },
    } as unknown as SwRuntimeFetchEvent;
    for (const handler of msgListeners) {
      handler(evt);
    }
    if (waitPromises.length > 0) {
      await Promise.all(waitPromises);
    }
  };

  return {
    dispatchFetch,
    dispatchMessage,
    buckets: memoryCaches.buckets,
    origin,
  };
}

describe('Service Worker runtime cache eviction, app-shell diffing, build digest, and index.html boot shims', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  });

  it('isolates opaque cover responses into OPAQUE_COVER_CACHE capped at 25 entries while keeping CORS covers separate', async () => {
    const fetchStub = async (req: Request | string): Promise<Response> => {
      const reqUrl = typeof req === 'string' ? req : req.url;
      if (reqUrl.includes('/opaque/')) {
        return createOpaqueCoverResponse();
      }
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
        status: 200,
        headers: {'Content-Type': 'image/png'},
      });
    };

    const {dispatchFetch} = loadSwRuntimeHarness(fetchStub);
    const harness = loadSwRuntimeHarness(fetchStub);

    // Fetch 35 opaque covers -> opaque cache must evict down to 25 and never leak into bookish-covers-v2
    for (let i = 1; i <= 35; i++) {
      const req = new Request(
        `https://books.google.com/opaque/cover-${i}.jpg`,
        {method: 'GET'},
      );
      await harness.dispatchFetch(req);
    }

    const opaqueBucket = harness.buckets.get('bookish-covers-opaque-v2');
    const corsBucket = harness.buckets.get('bookish-covers-v2');
    expect(opaqueBucket?.entries.size).toBe(25);
    expect(
      opaqueBucket?.entries.has('https://books.google.com/opaque/cover-1.jpg'),
    ).toBe(false);
    expect(
      opaqueBucket?.entries.has('https://books.google.com/opaque/cover-35.jpg'),
    ).toBe(true);
    expect(corsBucket?.entries.size ?? 0).toBe(0);

    // Fetch 30 normal CORS-readable covers -> stored in bookish-covers-v2 without polluting opaque cache
    for (let i = 1; i <= 30; i++) {
      const req = new Request(
        `https://covers.openlibrary.org/cors/cover-${i}.jpg`,
        {method: 'GET'},
      );
      const {response} = await dispatchFetch(req);
      expect(response?.status).toBe(200);
    }

    // Also verify within the same harness instance
    for (let i = 1; i <= 30; i++) {
      const req = new Request(
        `https://covers.openlibrary.org/cors/cover-${i}.jpg`,
        {method: 'GET'},
      );
      await harness.dispatchFetch(req);
    }
    expect(harness.buckets.get('bookish-covers-v2')?.entries.size).toBe(30);
    expect(harness.buckets.get('bookish-covers-opaque-v2')?.entries.size).toBe(
      25,
    );
  });

  it('skips redundant app-shell CacheStorage writes on repeated identical online navigations and writes when shell HTML or ETag changes', async () => {
    let activeHtml =
      '<!doctype html><html><body><div id="root">v1</div></body></html>';
    let activeEtag = '"shell-v1"';

    const harness = loadSwRuntimeHarness(async () => {
      return new Response(activeHtml, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          ETag: activeEtag,
        },
      });
    });

    const nav1 = new Request(`${harness.origin}/`, {
      method: 'GET',
      headers: {Accept: 'text/html'},
    });
    await harness.dispatchFetch(nav1);

    const shellBucket = harness.buckets.get('bookish-shell-v3');
    // First navigation populates `/` and `/index.html` (2 puts)
    expect(shellBucket?.putCount).toBe(2);

    // Repeated online navigations with identical ETag / HTML must perform 0 additional writes
    const nav2 = new Request(`${harness.origin}/library/lib-1`, {
      method: 'GET',
      headers: {Accept: 'text/html'},
    });
    const nav3 = new Request(`${harness.origin}/reading`, {
      method: 'GET',
      headers: {Accept: 'text/html'},
    });
    await harness.dispatchFetch(nav2);
    await harness.dispatchFetch(nav3);
    expect(shellBucket?.putCount).toBe(2);

    // New deployment changes ETag & HTML -> app shell cache updates cleanly
    activeHtml =
      '<!doctype html><html><body><div id="root">v2</div></body></html>';
    activeEtag = '"shell-v2"';
    const nav4 = new Request(`${harness.origin}/`, {
      method: 'GET',
      headers: {Accept: 'text/html'},
    });
    await harness.dispatchFetch(nav4);
    expect(shellBucket?.putCount).toBe(4);
  });

  it('hashes index.html, sw.js, manifest.webmanifest, and assets/* deterministically in stampServiceWorkerFile', () => {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'shelfspace-sw-'));
    tempDirs.push(tmpDist);
    fs.mkdirSync(path.join(tmpDist, 'assets'), {recursive: true});

    fs.writeFileSync(
      path.join(tmpDist, 'index.html'),
      '<!doctype html><html><body><div id="root"></div></body></html>',
    );
    fs.writeFileSync(
      path.join(tmpDist, 'sw.js'),
      "const CACHE_VERSION = 'v2';\nself.addEventListener('fetch', () => {});\n",
    );
    fs.writeFileSync(
      path.join(tmpDist, 'manifest.webmanifest'),
      JSON.stringify({name: 'book(ish)', start_url: '/'}),
    );
    fs.writeFileSync(
      path.join(tmpDist, 'assets', 'index-aaa.js'),
      'console.log("v1");',
    );

    const first = stampServiceWorkerFile(tmpDist);
    expect(first.stamped).toBe(true);
    expect(first.cacheVersion).toMatch(/^v2-[0-9a-f]{10}$/);

    // Re-running without input changes produces the exact same digest (idempotent)
    const second = stampServiceWorkerFile(tmpDist);
    expect(second.digest).toBe(first.digest);
    expect(fs.readFileSync(path.join(tmpDist, 'sw.js'), 'utf-8')).toContain(
      `const CACHE_VERSION = '${first.cacheVersion}';`,
    );

    // 1. Mutating index.html changes digest
    fs.writeFileSync(
      path.join(tmpDist, 'index.html'),
      '<!doctype html><html><body><div id="root">updated</div></body></html>',
    );
    const afterHtml = computeServiceWorkerBuildDigest(tmpDist);
    expect(afterHtml).not.toBe(first.digest);

    // 2. Mutating sw.js logic changes digest
    fs.appendFileSync(path.join(tmpDist, 'sw.js'), '// updated sw logic\n');
    const afterSw = computeServiceWorkerBuildDigest(tmpDist);
    expect(afterSw).not.toBe(afterHtml);

    // 3. Mutating manifest.webmanifest changes digest
    fs.writeFileSync(
      path.join(tmpDist, 'manifest.webmanifest'),
      JSON.stringify({name: 'book(ish)', start_url: '/?v=2'}),
    );
    const afterManifest = computeServiceWorkerBuildDigest(tmpDist);
    expect(afterManifest).not.toBe(afterSw);

    // 4. Mutating assets/* changes digest
    fs.writeFileSync(
      path.join(tmpDist, 'assets', 'index-aaa.js'),
      'console.log("v2");',
    );
    const afterAsset = computeServiceWorkerBuildDigest(tmpDist);
    expect(afterAsset).not.toBe(afterManifest);
  });

  it('warms core offline chunks into STATIC_CACHE idempotently on WARM_OFFLINE_CHUNKS message', async () => {
    const requestedUrls: string[] = [];
    const harness = loadSwRuntimeHarness(async req => {
      const reqUrl = typeof req === 'string' ? req : req.url;
      requestedUrls.push(reqUrl);
      if (reqUrl.endsWith('/offline-chunks.json')) {
        return new Response(
          JSON.stringify({
            version: 1,
            chunks: [
              '/assets/Dashboard-111.js',
              '/assets/LibraryView-222.js',
              '/assets/index-333.css',
            ],
          }),
          {status: 200, headers: {'Content-Type': 'application/json'}},
        );
      }
      if (reqUrl.endsWith('.css')) {
        return new Response('body{}', {
          status: 200,
          headers: {'Content-Type': 'text/css; charset=utf-8'},
        });
      }
      return new Response('export const ok = true;', {
        status: 200,
        headers: {'Content-Type': 'application/javascript; charset=utf-8'},
      });
    });

    await harness.dispatchMessage({type: 'WARM_OFFLINE_CHUNKS'});

    const staticBucket = harness.buckets.get('bookish-static-v3');
    expect(staticBucket?.entries.size).toBe(3);
    expect(
      staticBucket?.entries.has(`${harness.origin}/assets/Dashboard-111.js`),
    ).toBe(true);
    expect(
      staticBucket?.entries.has(`${harness.origin}/assets/index-333.css`),
    ).toBe(true);

    const fetchCountAfterFirstWarm = requestedUrls.length;
    // Running WARM_OFFLINE_CHUNKS again skips all already-cached chunks
    await harness.dispatchMessage({type: 'WARM_OFFLINE_CHUNKS'});
    expect(requestedUrls.length).toBe(fetchCountAfterFirstWarm + 1); // Only manifest check
    expect(staticBucket?.putCount).toBe(3);

    // Deduplication SSE paths under `/api/libraries/:id/duplicates/*` strictly bypass SW caches
    await harness.dispatchFetch(
      new Request(`${harness.origin}/api/libraries/lib-1/duplicates/stream`, {
        method: 'GET',
        headers: {Accept: 'text/event-stream'},
      }),
    );
    expect(
      staticBucket?.entries.has(
        `${harness.origin}/api/libraries/lib-1/duplicates/stream`,
      ),
    ).toBe(false);
  });

  it('scopes index.html Object.defineProperty shim strictly to AI Studio iframes and never swallows normal unhandledrejection events', () => {
    const html = fs.readFileSync(
      path.resolve(process.cwd(), 'index.html'),
      'utf-8',
    );
    const scriptMatch =
      /<script(?:\s+nonce="__CSP_NONCE__")?>\s*([\s\S]*?)<\/script>/.exec(html);
    expect(scriptMatch?.[1]).toBeTruthy();
    const inlineBootScript = scriptMatch![1];

    const runBootScript = (options: {hostname: string; inIframe: boolean}) => {
      const listeners = new Map<string, Array<(evt: unknown) => void>>();
      const mockWindow: Record<string, unknown> = {
        fetch: async () => new Response('ok'),
        location: {
          hostname: options.hostname,
          href: `https://${options.hostname}/`,
          pathname: '/',
          search: '',
          replace: () => undefined,
        },
        name: '',
        addEventListener: (type: string, fn: (evt: unknown) => void) => {
          const list = listeners.get(type) ?? [];
          list.push(fn);
          listeners.set(type, list);
        },
        matchMedia: () => ({matches: false}),
      };
      mockWindow.self = mockWindow;
      mockWindow.top = options.inIframe ? {} : mockWindow;

      const sandboxObject = Object.create(null) as {
        defineProperty: typeof Object.defineProperty;
      };
      const originalDefineProperty = Object.defineProperty;
      sandboxObject.defineProperty = originalDefineProperty;

      const ctx = vm.createContext({
        window: mockWindow,
        Object: sandboxObject,
        document: {
          documentElement: {
            classList: {remove: () => undefined, add: () => undefined},
            style: {},
          },
          querySelector: () => null,
          getElementById: () => null,
          readyState: 'complete',
        },
        navigator: {userAgent: 'test-agent', onLine: true},
        localStorage: {getItem: () => null},
        sessionStorage: {
          getItem: () => null,
          setItem: () => undefined,
          removeItem: () => undefined,
        },
        URL,
        URLSearchParams,
        Date,
        String,
        Boolean,
        Promise,
        setTimeout: () => 0,
      });

      vm.runInContext(inlineBootScript, ctx, {filename: 'index.html'});
      return {
        wasDefinePropertyPatched:
          sandboxObject.defineProperty !== originalDefineProperty,
        listeners,
      };
    };

    // 1. Standard production / Mac Mini origin: Object.defineProperty stays completely native
    const prodBoot = runBootScript({
      hostname: 'bookish.example.org',
      inIframe: false,
    });
    expect(prodBoot.wasDefinePropertyPatched).toBe(false);

    // 2. Normal unhandledrejection must NOT call preventDefault()
    const rejectionListeners =
      prodBoot.listeners.get('unhandledrejection') ?? [];
    expect(rejectionListeners.length).toBeGreaterThan(0);

    let normalPrevented = false;
    for (const listener of rejectionListeners) {
      listener({
        reason: new Error('Real application bug'),
        preventDefault: () => {
          normalPrevented = true;
        },
      });
    }
    expect(normalPrevented).toBe(false);

    // Benign Vite WS noise IS suppressed cleanly
    let benignPrevented = false;
    for (const listener of rejectionListeners) {
      listener({
        reason: new Error('WebSocket closed without opened'),
        preventDefault: () => {
          benignPrevented = true;
        },
      });
    }
    expect(benignPrevented).toBe(true);

    // 3. AI Studio preview iframe: Object.defineProperty shim activates ONLY there
    const aiStudioBoot = runBootScript({
      hostname: 'ais-dev-abc123.usercontent.goog',
      inIframe: true,
    });
    expect(aiStudioBoot.wasDefinePropertyPatched).toBe(true);
  });
});
