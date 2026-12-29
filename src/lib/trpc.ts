import {createTRPCReact} from '@trpc/react-query';
import {
  createTRPCClient,
  httpBatchLink,
  httpBatchStreamLink,
  httpLink,
  splitLink,
  type TRPCLink,
} from '@trpc/client';
import {observable} from '@trpc/server/observable';
import type {AppRouter} from '../server/trpc/routers';
import {auth} from '../firebase';
import {useAuthStore} from '../stores/authStore';
import {
  getCachedIdToken,
  primeCachedIdToken,
  waitForLiveAuthResolution,
} from './authTokenCache';
import {
  emitDiagnosticsEvent,
  isDiagnosticsSinkActive,
  parseServerTimingHeader,
} from './diagnosticsSink';

const SLOW_LANE_PREFIXES = ['catalog.', 'enrichmentJobs.'];
const SLOW_LANE_PROCEDURES = new Set<string>([
  'recommendations.list',
  'stagedBooks.batchCreate',
  'stagedBooks.batchApprove',
  'books.batchCreate',
  'books.batchDelete',
  'constellations.save',
  'constellations.generateThemes',
  'libraries.renderHero',
  'libraries.resetMetadata',
  'duplicateClusters.getReport',
  'duplicateClusters.resolve',
]);

/**
 * Large read queries with many IDs (`books.batchGetDetails`, up to 100 bookIds)
 * routed via `httpLink` with `methodOverride: 'POST'` so they preserve semantic
 * `.query()` status while avoiding URL length limits and receiving Brotli/gzip compression.
 */
const BATCH_GET_POST_PROCEDURES = new Set<string>(['books.batchGetDetails']);

/**
 * Large catalog & topology reads that MUST stay on gzip/Brotli-compressed JSON
 * (`httpLink`) rather than `httpBatchStreamLink` (`trpc-accept: jsonl`, which
 * bypasses Express `compression()`), while remaining isolated from Fast Metadata batches.
 */
const BULK_COMPRESSED_PROCEDURES = new Set<string>([
  'books.list',
  'books.sync',
  'constellations.get',
  'readingStates.list',
]);

const PROTECTED_TRPC_NAMESPACES = new Set<string>([
  'users',
  'allowlist',
  'waitlist',
  'oauthClients',
  'libraries',
  'collaborators',
  'books',
  'reviews',
  'stagedBooks',
  'duplicateClusters',
  'enrichmentJobs',
  'readingStates',
  'recommendations',
  'constellations',
  'catalog',
  'diagnostics',
]);

export const PUBLIC_TRPC_PROCEDURES = new Set<string>([]);

const PUBLIC_REQUEST_HEADER = 'x-bookish-public';

/**
 * Returns true when a tRPC procedure is explicitly public (or outside the
 * authenticated router namespaces) and may execute without a Bearer token.
 */
export function isPublicTrpcProcedure(path: string): boolean {
  const clean = path.trim();
  if (!clean) {
    return false;
  }
  if (PUBLIC_TRPC_PROCEDURES.has(clean) || clean.startsWith('public.')) {
    return true;
  }
  const dotIdx = clean.indexOf('.');
  if (dotIdx === -1) {
    return !PROTECTED_TRPC_NAMESPACES.has(clean);
  }
  const namespace = clean.slice(0, dotIdx);
  return !PROTECTED_TRPC_NAMESPACES.has(namespace);
}

/**
 * Only idempotent HTTP methods (`GET`, `HEAD`) are eligible for transport-level
 * retries in `customFetch`; non-idempotent `POST` mutations never auto-retry.
 */
export function isIdempotentHttpMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper === 'GET' || upper === 'HEAD';
}

/**
 * Partitions tRPC operations into Fast Lane (core auth, library, book, and shelf I/O)
 * vs Slow Lane (Gemini AI, external catalog orchestration, and enrichment jobs) so
 * multi-second AI/catalog calls never head-of-line block core UI reads or mutations.
 */
export function isSlowLaneProcedure(path: string): boolean {
  if (SLOW_LANE_PROCEDURES.has(path)) {
    return true;
  }
  return SLOW_LANE_PREFIXES.some(prefix => path.startsWith(prefix));
}

/**
 * Identifies large catalog/topology read procedures routed through the dedicated
 * Bulk Compressed lane (`httpLink`) so payloads receive full Brotli/gzip compression
 * without head-of-line blocking small Fast Metadata batches.
 */
export function isBulkCompressedProcedure(path: string): boolean {
  return BULK_COMPRESSED_PROCEDURES.has(path);
}

/**
 * Identifies batch-get read queries routed through `httpLink` with `methodOverride: 'POST'`.
 */
export function isBatchGetPostProcedure(path: string): boolean {
  return BATCH_GET_POST_PROCEDURES.has(path);
}

/**
 * Zero-overhead cross-cutting tRPC link. Short-circuits immediately when Debug Mode
 * is inactive (`activeSink === null`), and emits procedure spans when active.
 */
export function createDiagnosticsTrpcLink(
  forcedLane?: 'vanilla',
): TRPCLink<AppRouter> {
  return () => {
    return ({op, next}) => {
      if (
        !isDiagnosticsSinkActive() ||
        op.path === 'diagnostics.getTelemetry'
      ) {
        return next(op);
      }

      const startPerfMs = performance.now();
      const lane: 'fast' | 'bulk' | 'slow' | 'vanilla' =
        forcedLane ??
        (isSlowLaneProcedure(op.path)
          ? 'slow'
          : isBulkCompressedProcedure(op.path) ||
              isBatchGetPostProcedure(op.path)
            ? 'bulk'
            : 'fast');
      const opType: 'query' | 'mutation' | 'subscription' =
        op.type === 'mutation' || op.type === 'subscription'
          ? op.type
          : 'query';

      return observable(observer => {
        const subscription = next(op).subscribe({
          next(value) {
            observer.next(value);
          },
          error(err) {
            emitDiagnosticsEvent({
              type: 'trpc:span',
              path: op.path,
              opType,
              lane,
              startTimeMs: startPerfMs,
              durationMs: Math.max(0, performance.now() - startPerfMs),
              status: 'error',
            });
            observer.error(err);
          },
          complete() {
            emitDiagnosticsEvent({
              type: 'trpc:span',
              path: op.path,
              opType,
              lane,
              startTimeMs: startPerfMs,
              durationMs: Math.max(0, performance.now() - startPerfMs),
              status: 'ok',
            });
            observer.complete();
          },
        });
        return subscription;
      });
    };
  };
}

export async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    const storeState = useAuthStore?.getState?.();
    const expectedUid = auth?.currentUser?.uid || storeState?.user?.uid;
    const cachedToken = getCachedIdToken(expectedUid);
    if (cachedToken) {
      return {Authorization: `Bearer ${cachedToken}`};
    }

    if (!auth?.currentUser && storeState?.isOptimisticShell) {
      await waitForLiveAuthResolution(8000);
      const postWaitState = useAuthStore?.getState?.();
      const postWaitUid = auth?.currentUser?.uid || postWaitState?.user?.uid;
      const postWaitToken = getCachedIdToken(postWaitUid);
      if (postWaitToken) {
        return {Authorization: `Bearer ${postWaitToken}`};
      }
      if (
        !auth?.currentUser &&
        (postWaitState?.isOptimisticShell || !postWaitState?.user)
      ) {
        return {};
      }
    }

    if (auth?.currentUser) {
      const token = await auth.currentUser.getIdToken(false);
      if (token) {
        if (auth.currentUser.uid) {
          primeCachedIdToken(token, auth.currentUser.uid);
        }
        return {Authorization: `Bearer ${token}`};
      }
    }
    const latestState = useAuthStore?.getState?.();
    const storeUser = latestState?.isOptimisticShell ? null : latestState?.user;
    if (storeUser && typeof storeUser.getIdToken === 'function') {
      const token = await storeUser.getIdToken(false);
      if (token) {
        if (storeUser.uid) {
          primeCachedIdToken(token, storeUser.uid);
        }
        return {Authorization: `Bearer ${token}`};
      }
    }
    return {};
  } catch (err) {
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      console.warn('[tRPC] Failed to retrieve Firebase ID token:', err);
    }
    return {};
  }
}

export function hasAuthorizationHeader(
  headers: HeadersInit | undefined,
): boolean {
  if (!headers) {
    return false;
  }
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    const val = headers.get('authorization');
    return Boolean(val && val.trim().length > 0);
  }
  if (Array.isArray(headers)) {
    return headers.some(
      ([key, value]) =>
        key.toLowerCase() === 'authorization' &&
        Boolean(value && value.trim().length > 0),
    );
  }
  return Object.entries(headers).some(
    ([key, value]) =>
      key.toLowerCase() === 'authorization' &&
      typeof value === 'string' &&
      value.trim().length > 0,
  );
}

function mergeAuthorizationHeader(
  headers: HeadersInit | undefined,
  authorizationValue: string,
): HeadersInit {
  if (!headers) {
    return {Authorization: authorizationValue};
  }
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    const cloned = new Headers(headers);
    cloned.set('Authorization', authorizationValue);
    return cloned;
  }
  if (Array.isArray(headers)) {
    return [
      ...headers.filter(([key]) => key.toLowerCase() !== 'authorization'),
      ['Authorization', authorizationValue],
    ];
  }
  return {
    ...headers,
    Authorization: authorizationValue,
  };
}

function stripInternalPublicHeader(headers: HeadersInit | undefined): {
  isPublicMarked: boolean;
  headers: HeadersInit | undefined;
} {
  if (!headers) {
    return {isPublicMarked: false, headers};
  }
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    if (!headers.has(PUBLIC_REQUEST_HEADER)) {
      return {isPublicMarked: false, headers};
    }
    const cloned = new Headers(headers);
    const val = cloned.get(PUBLIC_REQUEST_HEADER);
    cloned.delete(PUBLIC_REQUEST_HEADER);
    return {isPublicMarked: val === '1' || val === 'true', headers: cloned};
  }
  if (Array.isArray(headers)) {
    let marked = false;
    const filtered = headers.filter(([key, value]) => {
      if (key.toLowerCase() === PUBLIC_REQUEST_HEADER) {
        if (value === '1' || value === 'true') {
          marked = true;
        }
        return false;
      }
      return true;
    });
    return {isPublicMarked: marked, headers: marked ? filtered : headers};
  }
  let marked = false;
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(
    headers as Record<string, string>,
  )) {
    if (key.toLowerCase() === PUBLIC_REQUEST_HEADER) {
      if (value === '1' || value === 'true') {
        marked = true;
      }
      continue;
    }
    if (typeof value === 'string') {
      next[key] = value;
    }
  }
  return {isPublicMarked: marked, headers: marked ? next : headers};
}

function isHtmlResponse(response: Response): boolean {
  const contentType = (
    response.headers?.get?.('content-type') || ''
  ).toLowerCase();
  return contentType.includes('text/html');
}

function isGatewayStatus(response: Response): boolean {
  return (
    response.status === 502 ||
    response.status === 503 ||
    response.status === 504
  );
}

function isJsonResponse(response: Response): boolean {
  const contentType = (
    response.headers?.get?.('content-type') || ''
  ).toLowerCase();
  return contentType.includes('application/json');
}

function buildSynthesizedJsonErrorResponse(urlStr: string): Response {
  const payload = {
    error: {
      message:
        'Server is temporarily warming up or busy. Please try again in a moment.',
      code: -32603,
      data: {
        code: 'SERVICE_UNAVAILABLE',
        httpStatus: 503,
        path: urlStr,
      },
    },
  };
  return new Response(JSON.stringify(payload), {
    status: 503,
    headers: {
      'Content-Type': 'application/json',
    },
  });
}

function parseTrpcProcedureInfo(urlStr: string): {
  procedures: string;
  procedureList: string[];
  isInternalDebugPoll: boolean;
} {
  try {
    const trpcIdx = urlStr.indexOf('/trpc/');
    const pathPart =
      trpcIdx !== -1
        ? urlStr.slice(trpcIdx + 6).split('?')[0]
        : urlStr.split('?')[0];
    const decoded = decodeURIComponent(pathPart || 'unknown');
    const list = decoded.split(',').filter(Boolean);
    return {
      procedures: list.join(', ') || decoded,
      procedureList: list,
      isInternalDebugPoll:
        list.length === 1 && list[0] === 'diagnostics.getTelemetry',
    };
  } catch {
    return {
      procedures: urlStr,
      procedureList: [],
      isInternalDebugPoll: urlStr.includes('diagnostics.getTelemetry'),
    };
  }
}

const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [500, 1100, 2000];
const DEFAULT_WARMUP_RETRY_DELAYS_MS: readonly number[] = [
  600, 1200, 2000, 3000, 4000, 5000, 6000,
];

export interface CustomFetchConfig {
  fetchFn?: typeof fetch;
  getAuthHeadersFn?: () => Promise<Record<string, string>>;
  retryDelaysMs?: readonly number[];
  warmupRetryDelaysMs?: readonly number[];
}

export function createCustomFetch(
  config?: CustomFetchConfig,
): (url: URL | RequestInfo, options?: RequestInit) => Promise<Response> {
  const retryDelaysMs = config?.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const warmupRetryDelaysMs =
    config?.warmupRetryDelaysMs ?? DEFAULT_WARMUP_RETRY_DELAYS_MS;
  const authHeadersResolver = config?.getAuthHeadersFn ?? getAuthHeaders;

  return async function executeCustomFetch(
    url: URL | RequestInfo,
    options?: RequestInit,
  ): Promise<Response> {
    const fetchFn = config?.fetchFn || fetch;
    const start = Date.now();
    const startPerfMs = performance.now();
    const urlStr =
      typeof url === 'string'
        ? url
        : url instanceof URL
          ? url.toString()
          : url.url;

    const isOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      throw new Error('Network unavailable while offline');
    }

    const method = (options?.method || 'GET').toUpperCase();
    const {procedures, procedureList, isInternalDebugPoll} =
      parseTrpcProcedureInfo(urlStr);

    const stripped = stripInternalPublicHeader(options?.headers);
    let resolvedHeaders = stripped.headers;
    const allowUnauthenticated =
      stripped.isPublicMarked ||
      (procedureList.length > 0 &&
        procedureList.every(proc => isPublicTrpcProcedure(proc)));

    if (!hasAuthorizationHeader(resolvedHeaders)) {
      const lateAuthHeaders = await authHeadersResolver();
      if (lateAuthHeaders.Authorization) {
        resolvedHeaders = mergeAuthorizationHeader(
          resolvedHeaders,
          lateAuthHeaders.Authorization,
        );
      } else if (!allowUnauthenticated) {
        throw new Error(
          `Authentication session is still initializing or signed out (${procedures})`,
        );
      }
    }

    const reqOptions: RequestInit = {
      ...options,
      headers: resolvedHeaders,
      credentials: options?.credentials ?? 'include',
    };

    const canRetryTransport = isIdempotentHttpMethod(method) && !isOffline;
    let lastError: unknown;
    let sawGatewayWarmup = false;
    const maxNetworkRetries = canRetryTransport ? retryDelaysMs.length : 0;
    const maxWarmupRetries = canRetryTransport ? warmupRetryDelaysMs.length : 0;

    for (let attempt = 0; ; attempt++) {
      const activeMaxRetries = sawGatewayWarmup
        ? maxWarmupRetries
        : maxNetworkRetries;
      if (attempt > activeMaxRetries) {
        break;
      }

      if (attempt > 0) {
        if (
          reqOptions.signal?.aborted ||
          (typeof navigator !== 'undefined' && navigator.onLine === false)
        ) {
          break;
        }
        const delaySchedule = sawGatewayWarmup
          ? warmupRetryDelaysMs
          : retryDelaysMs;
        const delayMs =
          delaySchedule[Math.min(attempt - 1, delaySchedule.length - 1)] ??
          2000;
        if (delayMs > 0) {
          await new Promise<void>(resolve => {
            setTimeout(resolve, delayMs);
          });
        }
      }

      try {
        const response = await fetchFn(url, reqOptions);
        const durationMs = Date.now() - start;
        const htmlFallback = isHtmlResponse(response);
        const gatewayFallback = isGatewayStatus(response);

        // In preview/edge gateways, 502/503/504 or HTML warmup pages may intercept traffic.
        // Only retry idempotent GET/HEAD queries; never auto-retry non-idempotent POST mutations,
        // and never pass raw HTML to @trpc/client's JSON parser.
        if (htmlFallback || gatewayFallback) {
          sawGatewayWarmup = true;
          console.warn(
            `[tRPC HTML/Gateway Fallback] ${method} ${procedures} returned status=${response.status} content-type=${response.headers?.get?.('content-type')} (attempt ${attempt + 1}/${maxWarmupRetries + 1}, ${durationMs}ms)`,
          );
          if (
            canRetryTransport &&
            attempt < maxWarmupRetries &&
            !reqOptions.signal?.aborted
          ) {
            continue;
          }
          if (!htmlFallback && isJsonResponse(response)) {
            return response;
          }
          return buildSynthesizedJsonErrorResponse(urlStr);
        }

        if (!response.ok) {
          console.warn(
            `[tRPC HTTP ${response.status}] ${method} ${procedures} (${durationMs}ms)`,
          );
        }

        if (!isInternalDebugPoll && isDiagnosticsSinkActive()) {
          const rawServerTiming = response.headers?.get?.('server-timing');
          if (rawServerTiming) {
            const metrics = parseServerTimingHeader(rawServerTiming);
            if (metrics.length > 0) {
              emitDiagnosticsEvent({
                type: 'http:server-timing',
                url: procedures,
                metrics,
                startTimeMs: startPerfMs,
                durationMs: Math.max(0, performance.now() - startPerfMs),
              });
            }
          }
        }

        return response;
      } catch (err) {
        lastError = err;
        if (
          !canRetryTransport ||
          reqOptions.signal?.aborted ||
          (typeof navigator !== 'undefined' && navigator.onLine === false)
        ) {
          throw err;
        }
        if (attempt >= activeMaxRetries) {
          const durationMs = Date.now() - start;
          console.warn(
            `[tRPC Network Retry Failed] ${method} ${procedures} failed after ${durationMs}ms:`,
            err,
          );
          throw err;
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(`Request to ${urlStr} failed`);
  };
}

export const customFetch = createCustomFetch();

export interface CreateTrpcClientLinksOptions {
  url?: string;
  headers?: () => Promise<Record<string, string>> | Record<string, string>;
  fetch?: (url: URL | RequestInfo, options?: RequestInit) => Promise<Response>;
  maxUrlLength?: number;
}

export function createTrpcClientLinks(
  options?: CreateTrpcClientLinksOptions,
): Array<TRPCLink<AppRouter>> {
  const url = options?.url ?? '/trpc';
  const headers = options?.headers ?? getAuthHeaders;
  const fetchImpl = options?.fetch ?? customFetch;
  const maxUrlLength = options?.maxUrlLength ?? 2083;

  return [
    createDiagnosticsTrpcLink(),
    splitLink({
      condition: op =>
        isPublicTrpcProcedure(op.path) || op.context?.public === true,
      true: httpLink({
        url,
        headers: async ({op}) => {
          const base = await headers();
          return op.context?.public === true
            ? {...base, [PUBLIC_REQUEST_HEADER]: '1'}
            : base;
        },
        fetch: fetchImpl,
      }),
      false: splitLink({
        condition: op => isBatchGetPostProcedure(op.path),
        true: httpLink({
          url,
          headers,
          fetch: fetchImpl,
          methodOverride: 'POST',
        }),
        false: splitLink({
          condition: op => isBulkCompressedProcedure(op.path),
          true: httpLink({
            url,
            headers,
            fetch: fetchImpl,
          }),
          false: splitLink({
            condition: op => isSlowLaneProcedure(op.path),
            true: httpBatchStreamLink({
              url,
              headers,
              fetch: fetchImpl,
              maxURLLength: maxUrlLength,
            }),
            false: httpBatchLink({
              url,
              headers,
              fetch: fetchImpl,
              maxURLLength: maxUrlLength,
            }),
          }),
        }),
      }),
    }),
  ];
}

export const trpc = createTRPCReact<AppRouter>();

export const trpcClient = trpc.createClient({
  links: createTrpcClientLinks(),
});

export const trpcVanilla = createTRPCClient<AppRouter>({
  links: [
    createDiagnosticsTrpcLink('vanilla'),
    httpLink({
      url: '/trpc',
      headers: async ({op}) => {
        const base = await getAuthHeaders();
        return op.context?.public === true
          ? {...base, [PUBLIC_REQUEST_HEADER]: '1'}
          : base;
      },
      fetch: customFetch,
    }),
  ],
});
