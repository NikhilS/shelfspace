import {AsyncLocalStorage} from 'node:async_hooks';
import type express from 'express';
import pino, {type DestinationStream, type Logger} from 'pino';
import {firebaseConfig} from '../services/firebaseAdmin';

export interface RequestLogContext {
  traceId?: string;
  spanId?: string;
  traceSampled?: boolean;
  traceResource?: string;
  method?: string;
  path?: string;
}

const requestLogStorage = new AsyncLocalStorage<RequestLogContext>();

const GCP_SEVERITY_BY_LEVEL: Readonly<Record<string, string>> = {
  trace: 'DEBUG',
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARNING',
  error: 'ERROR',
  fatal: 'CRITICAL',
};

/**
 * Parses GCP's `X-Cloud-Trace-Context` header (`<TRACE_ID>/<SPAN_ID>;o=<TRACE_TRUE>`).
 */
export function parseCloudTraceContext(
  headerValue: string | string[] | undefined,
  projectId?: string,
): Pick<
  RequestLogContext,
  'traceId' | 'spanId' | 'traceSampled' | 'traceResource'
> {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (!raw || typeof raw !== 'string') {
    return {};
  }
  const match = raw
    .trim()
    .match(/^([0-9a-fA-F]{16,64})(?:\/(\d+))?(?:;o=([01]))?/);
  if (!match) {
    return {};
  }
  const traceId = match[1];
  const spanId = match[2];
  const traceSampled = match[3] === '1';
  const resolvedProject = projectId?.trim();
  return {
    traceId,
    ...(spanId ? {spanId} : {}),
    traceSampled,
    ...(resolvedProject
      ? {traceResource: `projects/${resolvedProject}/traces/${traceId}`}
      : {}),
  };
}

/**
 * Attaches per-request Cloud Trace correlation metadata into `AsyncLocalStorage`
 * so every downstream `serverLogger` log line carries `logging.googleapis.com/trace`.
 */
export function requestLogContextMiddleware(
  req: express.Request,
  _res: express.Response,
  next: express.NextFunction,
): void {
  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() || firebaseConfig?.projectId;
  const trace = parseCloudTraceContext(
    req.headers['x-cloud-trace-context'],
    projectId,
  );
  const ctx: RequestLogContext = {
    ...trace,
    method: req.method,
    path: req.path,
  };
  requestLogStorage.run(ctx, next);
}

export function getActiveRequestLogContext(): RequestLogContext | undefined {
  return requestLogStorage.getStore();
}

export interface CreateServerLoggerOptions {
  level?: string;
  destination?: DestinationStream;
  serviceName?: string;
  serviceVersion?: string;
}

/**
 * Creates a structured `pino` logger formatted for Google Cloud Logging
 * (`severity`, `message`, `logging.googleapis.com/trace`, and automatic secret redaction).
 */
export function createServerLogger(
  options: CreateServerLoggerOptions = {},
): Logger {
  const defaultLevel =
    options.level ??
    process.env.LOG_LEVEL ??
    (process.env.NODE_ENV === 'test'
      ? 'silent'
      : process.env.NODE_ENV === 'production'
        ? 'info'
        : 'debug');

  const pinoOptions: pino.LoggerOptions = {
    level: defaultLevel,
    messageKey: 'message',
    base: {
      service: options.serviceName ?? process.env.K_SERVICE ?? 'bookish',
      ...(options.serviceVersion || process.env.K_REVISION
        ? {revision: options.serviceVersion ?? process.env.K_REVISION}
        : {}),
    },
    formatters: {
      level(label) {
        return {
          severity: GCP_SEVERITY_BY_LEVEL[label] ?? 'DEFAULT',
        };
      },
    },
    mixin() {
      const ctx = requestLogStorage.getStore();
      if (!ctx?.traceId) {
        return {};
      }
      return {
        ...(ctx.traceResource
          ? {'logging.googleapis.com/trace': ctx.traceResource}
          : {'logging.googleapis.com/trace': ctx.traceId}),
        ...(ctx.spanId ? {'logging.googleapis.com/spanId': ctx.spanId} : {}),
        ...(ctx.traceSampled !== undefined
          ? {'logging.googleapis.com/trace_sampled': ctx.traceSampled}
          : {}),
      };
    },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'authorization',
        'token',
        'accessToken',
        'refreshToken',
        'clientSecret',
        'apiKey',
        'password',
        '*.authorization',
        '*.token',
        '*.accessToken',
        '*.refreshToken',
        '*.clientSecret',
        '*.apiKey',
        '*.password',
      ],
      censor: '[REDACTED]',
    },
  };

  return options.destination
    ? pino(pinoOptions, options.destination)
    : pino(pinoOptions);
}

export const serverLogger: Logger = createServerLogger();

export interface ErrorReportContext {
  user?: string;
  httpMethod?: string;
  httpUrl?: string;
  responseStatusCode?: number;
  procedure?: string;
  extra?: Record<string, unknown>;
}

/**
 * Emits a structured Google Cloud Error Reporting event (`ReportedErrorEvent`)
 * so Cloud Run automatically groups, alerts, and tracks stack traces with zero
 * external agent overhead.
 */
export function reportServerError(
  err: unknown,
  context: ErrorReportContext = {},
  logger: Logger = serverLogger,
): void {
  const errObj = err instanceof Error ? err : new Error(String(err));
  const activeReq = requestLogStorage.getStore();
  logger.error(
    {
      '@type':
        'type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent',
      serviceContext: {
        service: process.env.K_SERVICE || 'bookish',
        version: process.env.K_REVISION || 'local',
      },
      stack_trace: errObj.stack || errObj.message,
      context: {
        ...(context.user ? {user: context.user} : {}),
        ...(context.httpMethod || context.httpUrl || activeReq?.path
          ? {
              httpRequest: {
                method: context.httpMethod ?? activeReq?.method,
                url: context.httpUrl ?? activeReq?.path,
                ...(context.responseStatusCode
                  ? {responseStatusCode: context.responseStatusCode}
                  : {}),
              },
            }
          : {}),
        ...(context.procedure ? {procedure: context.procedure} : {}),
        ...(context.extra ? {extra: context.extra} : {}),
      },
    },
    errObj.message,
  );
}
