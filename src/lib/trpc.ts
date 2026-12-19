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
import type {AppRouter} from '../server/trpc/routers/_app';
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

const SLOW_LANE_PREFIXES = ['gemini.', 'metadata.', 'enrichment.'];
const SLOW_LANE_PROCEDURES = new Set<string>([
  'readingTracker.getRecommendations',
  'readingTracker.searchUnified',
  'staging.stageBooks',
  'staging.approve',
]);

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
 * Zero-overhead cross-cutting tRPC link. Short-circuits immediately when Debug Mode
 * is inactive (`activeSink === null`), and emits procedure spans when active.
 */
export function createDiagnosticsTrpcLink(
  forcedLane?: 'vanilla',
): TRPCLink<AppRouter> {
  return () => {
    return ({op, next}) => {
      if (!isDiagnosticsSinkActive() || op.path === 'metadata.debugTelemetry') {
        return next(op);
      }

      const startPerfMs = performance.now();
      const lane: 'fast' | 'slow' | 'vanilla' =
        forcedLane ?? (isSlowLaneProcedure(op.path) ? 'slow' : 'fast');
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

function isHtmlOrGatewayFallback(response: Response): boolean {
  const contentType = (
    response.headers?.get?.('content-type') || ''
  ).toLowerCase();
  if (contentType.includes('text/html')) {
    return true;
  }
  return (
    response.status === 502 ||
    response.status === 503 ||
    response.status === 504
  );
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
      isInternalDebugPoll:
        list.length === 1 && list[0] === 'metadata.debugTelemetry',
    };
  } catch {
    return {
      procedures: urlStr,
      isInternalDebugPoll: urlStr.includes('metadata.debugTelemetry'),
    };
  }
}

const RETRY_DELAYS_MS = [500, 1100, 2000];
const WARMUP_RETRY_DELAYS_MS = [600, 1200, 2000, 3000, 4000, 5000, 6000];

export async function customFetch(
  url: URL | RequestInfo,
  options?: RequestInit,
): Promise<Response> {
  const nativeFn =
    typeof window !== 'undefined' ? window.__nativeFetch : undefined;
  const fetchFn = nativeFn || fetch;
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
  const {procedures, isInternalDebugPoll} = parseTrpcProcedureInfo(urlStr);

  let resolvedHeaders = options?.headers;
  if (!hasAuthorizationHeader(resolvedHeaders)) {
    const lateAuthHeaders = await getAuthHeaders();
    if (lateAuthHeaders.Authorization) {
      resolvedHeaders = mergeAuthorizationHeader(
        resolvedHeaders,
        lateAuthHeaders.Authorization,
      );
    } else {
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

  let lastError: unknown;
  let sawGatewayWarmup = false;
  const maxNetworkRetries =
    typeof navigator !== 'undefined' && navigator.onLine === false
      ? 0
      : RETRY_DELAYS_MS.length;
  const maxWarmupRetries =
    typeof navigator !== 'undefined' && navigator.onLine === false
      ? 0
      : WARMUP_RETRY_DELAYS_MS.length;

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
        ? WARMUP_RETRY_DELAYS_MS
        : RETRY_DELAYS_MS;
      const delayMs =
        delaySchedule[Math.min(attempt - 1, delaySchedule.length - 1)] ?? 2000;
      await new Promise<void>(resolve => {
        setTimeout(resolve, delayMs);
      });
    }

    try {
      const response = await fetchFn(url, reqOptions);
      const durationMs = Date.now() - start;

      // In AI Studio preview containers, nginx intercepts 502/503/504 with = /warmup.html
      // (returning HTTP 200 text/html starting with "<!doctype html>").
      // Never pass raw HTML to @trpc/client JSON parser; retry until server responds with JSON.
      if (isHtmlOrGatewayFallback(response)) {
        sawGatewayWarmup = true;
        console.warn(
          `[tRPC HTML/Gateway Fallback] ${procedures} returned status=${response.status} content-type=${response.headers?.get?.('content-type')} (attempt ${attempt + 1}/${maxWarmupRetries + 1}, ${durationMs}ms)`,
        );
        if (attempt < maxWarmupRetries && !reqOptions.signal?.aborted) {
          continue;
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
        reqOptions.signal?.aborted ||
        (typeof navigator !== 'undefined' && navigator.onLine === false)
      ) {
        throw err;
      }
      if (attempt >= activeMaxRetries) {
        const durationMs = Date.now() - start;
        console.warn(
          `[tRPC Network Retry Failed] ${procedures} failed after ${durationMs}ms:`,
          err,
        );
        throw err;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Request to ${urlStr} failed`);
}

export const trpc = createTRPCReact<AppRouter>();

export const trpcClient = trpc.createClient({
  links: [
    createDiagnosticsTrpcLink(),
    splitLink({
      condition: op => isSlowLaneProcedure(op.path),
      true: httpBatchStreamLink({
        url: '/trpc',
        headers: getAuthHeaders,
        fetch: customFetch,
        maxURLLength: 2083,
      }),
      false: httpBatchLink({
        url: '/trpc',
        headers: getAuthHeaders,
        fetch: customFetch,
        maxURLLength: 2083,
      }),
    }),
  ],
});

export const trpcVanilla = createTRPCClient<AppRouter>({
  links: [
    createDiagnosticsTrpcLink('vanilla'),
    httpLink({
      url: '/trpc',
      headers: getAuthHeaders,
      fetch: customFetch,
    }),
  ],
});
