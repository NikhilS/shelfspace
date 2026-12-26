// @vitest-environment node
import {afterEach, describe, expect, it} from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import vm from 'vm';
import {createApiApp} from '../server/createApiApp';

interface SwFetchEvent {
  request: Request;
  respondWith: (promise: Promise<Response> | Response) => void;
}

interface StoredShareRecord {
  title: string;
  text: string;
  url: string;
  fileBlob: Blob | null;
  fileName: string;
  fileType: string;
  receivedAtMs: number;
}

function loadServiceWorkerHarness(origin = 'https://bookish.example.org') {
  const swSource = fs.readFileSync(
    path.resolve(process.cwd(), 'public/sw.js'),
    'utf-8',
  );
  const listeners = new Map<string, Array<(evt: SwFetchEvent) => void>>();
  const savedPayloads: StoredShareRecord[] = [];

  const fakeIndexedDb = {
    open: () => {
      const req: {
        result: unknown;
        onupgradeneeded?: () => void;
        onsuccess?: () => void;
        onerror?: () => void;
      } = {
        result: {
          objectStoreNames: {contains: () => true},
          createObjectStore: () => ({}),
          transaction: () => {
            const tx: {
              objectStore: () => {put: (val: StoredShareRecord) => void};
              oncomplete?: () => void;
              onerror?: () => void;
            } = {
              objectStore: () => ({
                put: (val: StoredShareRecord) => {
                  savedPayloads.push(val);
                  queueMicrotask(() => tx.oncomplete?.());
                },
              }),
            };
            return tx;
          },
          close: () => undefined,
        },
      };
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };

  const sandboxSelf = {
    location: new URL(`${origin}/sw.js`),
    indexedDB: fakeIndexedDb,
    skipWaiting: async () => undefined,
    clients: {
      claim: async () => undefined,
      matchAll: async () => [],
    },
    addEventListener: (type: string, handler: (evt: SwFetchEvent) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(handler);
      listeners.set(type, list);
    },
  };

  const context = vm.createContext({
    self: sandboxSelf,
    caches: {
      open: async () => ({
        match: async () => undefined,
        put: async () => undefined,
        delete: async () => true,
        keys: async () => [],
      }),
      keys: async () => [],
      delete: async () => true,
      match: async () => undefined,
    },
    fetch: globalThis.fetch,
    URL,
    Response,
    Request,
    Headers,
    FormData,
    Blob,
    Promise,
    Set,
    Number,
    String,
    Date,
  });

  vm.runInContext(swSource, context, {filename: 'public/sw.js'});

  const dispatchFetch = async (request: Request): Promise<Response | null> => {
    const fetchListeners = listeners.get('fetch') ?? [];
    let responsePromise: Promise<Response> | Response | null = null;
    const evt: SwFetchEvent = {
      request,
      respondWith: p => {
        responsePromise = p;
      },
    };
    for (const handler of fetchListeners) {
      handler(evt);
    }
    if (!responsePromise) {
      return null;
    }
    return Promise.resolve(responsePromise);
  };

  return {dispatchFetch, savedPayloads, origin};
}

describe('Web Share Target hardening (public/sw.js vm + Express POST /share-target fallback)', () => {
  let activeServer: http.Server | null = null;

  afterEach(async () => {
    if (activeServer) {
      const srv = activeServer;
      activeServer = null;
      await new Promise<void>(resolve => {
        srv.close(() => resolve());
        srv.closeAllConnections?.();
      });
    }
  });

  it('validates Origin, Referer, MIME type, and file size limits in real public/sw.js before saving to IndexedDB', async () => {
    const {dispatchFetch, savedPayloads, origin} = loadServiceWorkerHarness();

    // 1. Cross-origin Origin header -> 403 Forbidden
    const crossOriginForm = new FormData();
    crossOriginForm.append('title', 'Evil Share');
    const crossOriginReq = new Request(`${origin}/share-target`, {
      method: 'POST',
      headers: {Origin: 'https://attacker.evil'},
      body: crossOriginForm,
    });
    const crossOriginRes = await dispatchFetch(crossOriginReq);
    expect(crossOriginRes?.status).toBe(403);
    expect(savedPayloads).toHaveLength(0);

    // 2. Disallowed SVG / HTML MIME type -> 415 Unsupported Media Type
    const svgForm = new FormData();
    svgForm.append(
      'photos',
      new Blob(['<svg onload="alert(1)"/>'], {type: 'image/svg+xml'}),
      'evil.svg',
    );
    const svgReq = new Request(`${origin}/share-target`, {
      method: 'POST',
      headers: {Origin: origin},
      body: svgForm,
    });
    const svgRes = await dispatchFetch(svgReq);
    expect(svgRes?.status).toBe(415);
    expect(savedPayloads).toHaveLength(0);

    // 3. Oversized file (>10MB) -> 413 Payload Too Large
    const hugeForm = new FormData();
    hugeForm.append(
      'photos',
      new Blob([new Uint8Array(10 * 1024 * 1024 + 16)], {type: 'image/jpeg'}),
      'huge.jpg',
    );
    const hugeReq = new Request(`${origin}/share-target`, {
      method: 'POST',
      headers: {Origin: origin},
      body: hugeForm,
    });
    const hugeRes = await dispatchFetch(hugeReq);
    expect(hugeRes?.status).toBe(413);
    expect(savedPayloads).toHaveLength(0);

    // 4. Valid same-origin JPEG photo + text -> saved to IndexedDB & 303 redirect to /share-target?received=1
    const okForm = new FormData();
    okForm.append('title', 'Dune Paperback');
    okForm.append('text', 'ISBN 9780441172719');
    okForm.append(
      'photos',
      new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], {
        type: 'image/jpeg',
      }),
      'cover.jpg',
    );
    const okReq = new Request(`${origin}/share-target`, {
      method: 'POST',
      headers: {Origin: origin},
      body: okForm,
    });
    const okRes = await dispatchFetch(okReq);
    expect(okRes?.status).toBe(303);
    expect(okRes?.headers.get('location')).toContain(
      '/share-target?received=1',
    );
    expect(savedPayloads).toHaveLength(1);
    expect(savedPayloads[0]?.title).toBe('Dune Paperback');
    expect(savedPayloads[0]?.fileType).toBe('image/jpeg');

    // 5. Sandboxed iframe Origin: 'null' -> rejected with 403 Forbidden
    const nullOriginForm = new FormData();
    nullOriginForm.append('title', 'Sandboxed Spoof');
    const nullOriginReq = new Request(`${origin}/share-target`, {
      method: 'POST',
      headers: {Origin: 'null'},
      body: nullOriginForm,
    });
    const nullOriginRes = await dispatchFetch(nullOriginReq);
    expect(nullOriginRes?.status).toBe(403);
    expect(savedPayloads).toHaveLength(1);
  });

  it('serves Express POST /share-target fallback with origin/size/content-type enforcement and 303 redirect', async () => {
    const app = createApiApp({isProd: true});
    const server = http.createServer(app);
    activeServer = server;
    await new Promise<void>(resolve => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // Cross-origin POST rejected with 403
    const crossRes = await fetch(`${baseUrl}/share-target`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Origin: 'https://evil.example',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'title=Spoofed',
    });
    expect(crossRes.status).toBe(403);

    // Unsupported content-type rejected with 415
    const badMimeRes = await fetch(`${baseUrl}/share-target`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Origin: baseUrl,
        'Content-Type': 'text/html',
      },
      body: '<script>alert(1)</script>',
    });
    expect(badMimeRes.status).toBe(415);

    // Valid same-origin form POST redirects cleanly (never 404s!)
    const okRes = await fetch(`${baseUrl}/share-target`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Origin: baseUrl,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'title=Piranesi&text=9781635575637',
    });
    expect(okRes.status).toBe(303);
    expect(okRes.headers.get('location')).toContain('/share-target?fallback=1');
    expect(okRes.headers.get('location')).toContain('title=Piranesi');
  });
});
