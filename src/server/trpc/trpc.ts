import type * as trpcExpress from '@trpc/server/adapters/express';
import {
  createSecurityContext,
  router,
  publicProcedure,
  authenticatedProcedure,
  protectedProcedure,
  adminProcedure,
  aiProtectedProcedure,
  libraryProcedure,
  t,
  type SecurityContext,
} from '../auth';

/**
 * Creates tRPC context by delegating to the unified SecurityContext builder.
 */
export async function createContext({
  req,
  res,
}: Pick<
  trpcExpress.CreateExpressContextOptions,
  'req' | 'res'
>): Promise<SecurityContext> {
  return createSecurityContext({req, res});
}

export {
  router,
  publicProcedure,
  authenticatedProcedure,
  protectedProcedure,
  adminProcedure,
  aiProtectedProcedure,
  libraryProcedure,
  t,
};
