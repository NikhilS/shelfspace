import {initTRPC, TRPCError} from '@trpc/server';
import {ZodError} from 'zod';
import type {SecurityContext, LibraryRole, CachedLibraryAccess} from './types';
import {assertLibraryAccess, hasSufficientRole} from './permissions';
import {captureLibraryAccess} from '../services/library';
import {userBootstrapCache} from '../services/userBootstrapCache';
import {
  mapTrpcCodeToAipStatus,
  type AipFieldViolation,
} from '../../schemas/aip';
import {safeIdSchema, SchemaValidationError} from '../../schemas/common';
import {
  formatServerTimingHeader,
  runWithProcedureDiagnostics,
  safeAppendServerTimingHeader,
} from '../services/telemetry/requestDiagnostics';
import {serverTelemetryBuffer} from '../services/telemetry/serverTelemetryBuffer';

function extractFieldViolations(cause: unknown): AipFieldViolation[] {
  if (cause instanceof ZodError) {
    return cause.issues.map(issue => ({
      field: issue.path.length > 0 ? issue.path.map(String).join('.') : '$root',
      description: issue.message,
    }));
  }
  if (cause instanceof SchemaValidationError) {
    return cause.issues.map(issue => ({
      field: issue.path || '$root',
      description: issue.message,
    }));
  }
  return [];
}

export const t = initTRPC.context<SecurityContext>().create({
  errorFormatter({shape, error}) {
    const fieldViolations = extractFieldViolations(error.cause);
    return {
      ...shape,
      data: {
        ...shape.data,
        aipStatus: mapTrpcCodeToAipStatus(error.code),
        ...(fieldViolations.length > 0 ? {fieldViolations} : {}),
      },
    };
  },
});

export const router = t.router;

const instrumentedProcedure = t.procedure.use(({ctx, path, type, next}) =>
  runWithProcedureDiagnostics(
    {
      path,
      opType: type,
      authDurationMs: ctx.authDurationMs,
    },
    async () => {
      try {
        return await next();
      } finally {
        if (type === 'mutation') {
          userBootstrapCache.invalidateForMutation(path, ctx.user?.uid);
        }
      }
    },
    completedSpan => {
      if (path !== 'diagnostics.getTelemetry') {
        serverTelemetryBuffer.recordProcedureSpan(completedSpan);
      }
      const allowServerTiming = Boolean(
        ctx.isAdmin || process.env.NODE_ENV !== 'production',
      );
      if (allowServerTiming) {
        safeAppendServerTimingHeader(
          ctx.res,
          formatServerTimingHeader(completedSpan),
          true,
        );
      }
    },
  ),
);

export const publicProcedure = instrumentedProcedure;

/**
 * Middleware: Requires an authenticated identity (Firebase JWT),
 * but does NOT require the user to be on the app allowlist yet.
 * Used for waitlist status checks and submitting waitlist requests.
 */
const enforceIsAuthenticated = t.middleware(({ctx, next}) => {
  if (!ctx.user) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'Authentication required. Provide a valid Bearer token.',
    });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

/**
 * Middleware: Requires an authenticated identity AND app allowlist authorization.
 */
const enforceUserIsAuthed = t.middleware(({ctx, next}) => {
  if (!ctx.user) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'Authentication required. Provide a valid Bearer token.',
    });
  }

  if (!ctx.isAppAllowed) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Forbidden: User is not authorized on the access allowlist.',
    });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

/**
 * Middleware: Requires the authenticated caller to be an administrator.
 */
const enforceUserIsAdmin = enforceUserIsAuthed.unstable_pipe(({ctx, next}) => {
  if (!ctx.isAdmin) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Forbidden: Administrative privileges required.',
    });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
      isAdmin: true,
      hasAiPlan: true,
    },
  });
});

/**
 * Middleware: Requires the authenticated caller to have the orthogonal AI Plan enabled (or be an Admin).
 */
const enforceUserHasAiPlan = enforceUserIsAuthed.unstable_pipe(
  ({ctx, next}) => {
    if (!ctx.isAdmin && ctx.hasAiPlan !== true) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message:
          'Forbidden: AI Plan required for this feature. Contact an administrator to enable AI access.',
      });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
        hasAiPlan: true,
      },
    });
  },
);

export const authenticatedProcedure = instrumentedProcedure.use(
  enforceIsAuthenticated,
);
export const protectedProcedure =
  instrumentedProcedure.use(enforceUserIsAuthed);
export const adminProcedure = instrumentedProcedure.use(enforceUserIsAdmin);
export const aiProtectedProcedure =
  instrumentedProcedure.use(enforceUserHasAiPlan);

/**
 * Creates a procedure that enforces library-level access control (viewer, editor, or owner).
 * Uses request-isolated AsyncLocalStorage capture to populate libraryData and callerRole
 * without any cross-request mutable global state.
 */
export function libraryProcedure(
  requiredRole: LibraryRole = 'viewer',
  options?: {allowWildcard?: boolean},
) {
  return protectedProcedure.use(async ({ctx, getRawInput, next}) => {
    const rawInput = (await getRawInput()) as
      {libraryId?: unknown} | undefined | null;
    const rawLibraryId = rawInput?.libraryId;

    if (rawLibraryId === '-') {
      if (!options?.allowWildcard) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Wildcard libraryId "-" is not supported by this procedure.',
        });
      }
      return next({
        ctx: {
          ...ctx,
          user: ctx.user,
          libraryId: '-',
          callerRole: undefined,
          libraryData: undefined,
        },
      });
    }

    const parsedId = safeIdSchema.safeParse(rawLibraryId);
    if (!parsedId.success) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message:
          typeof rawLibraryId === 'string' && rawLibraryId.trim().length > 0
            ? 'Invalid libraryId format in request input.'
            : 'Missing required libraryId in request input.',
      });
    }
    const libraryId = parsedId.data;

    const cache =
      ctx.libraryAccessCache ?? new Map<string, CachedLibraryAccess>();
    let cached = cache.get(libraryId);

    const allowAdminOverride =
      ctx.allowAdminOverride ??
      Boolean(ctx.isAdmin && ctx.authSource !== 'oauth');

    if (!cached || !hasSufficientRole(cached.role, requiredRole)) {
      const {result: accessResult, captured} = await captureLibraryAccess(() =>
        assertLibraryAccess(ctx.user, libraryId, requiredRole, {
          allowAdminOverride,
        }),
      );
      const candidateRole =
        typeof accessResult === 'object' && accessResult !== null
          ? accessResult.role
          : undefined;
      const resultRole: LibraryRole =
        candidateRole === 'owner' ||
        candidateRole === 'editor' ||
        candidateRole === 'viewer'
          ? candidateRole
          : requiredRole;

      cached = {
        role: captured?.role ?? resultRole,
        libraryData: captured?.libraryData,
      };
      cache.set(libraryId, cached);
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
        libraryId,
        callerRole: cached.role,
        libraryData: cached.libraryData,
        libraryAccessCache: cache,
      },
    });
  });
}
