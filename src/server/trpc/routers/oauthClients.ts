import {
  approveOauthAuthorizationInputSchema,
  createOauthClientInputSchema,
  deleteOauthClientInputSchema,
  getOauthAuthorizeContextInputSchema,
  revokeOauthClientTokensInputSchema,
  revokeUserGrantInputSchema,
  rotateOauthClientSecretInputSchema,
} from '../../../schemas/oauth';
import {OauthService} from '../../services/oauth';
import {adminProcedure, protectedProcedure, router} from '../trpc';

export const oauthClientsRouter = router({
  list: adminProcedure.query(async ({ctx}) => {
    return await OauthService.listClients(ctx.user.uid);
  }),

  create: adminProcedure
    .input(createOauthClientInputSchema)
    .mutation(async ({ctx, input}) => {
      return await OauthService.createClient(ctx.user, input);
    }),

  delete: adminProcedure
    .input(deleteOauthClientInputSchema)
    .mutation(async ({ctx, input}) => {
      await OauthService.deleteClient(input.clientId, ctx.user.uid);
      return {
        id: input.clientId,
        deleted: true as const,
      };
    }),

  rotateSecret: adminProcedure
    .input(rotateOauthClientSecretInputSchema)
    .mutation(async ({ctx, input}) => {
      return await OauthService.rotateClientSecret(
        input.clientId,
        ctx.user.uid,
      );
    }),

  revokeTokens: adminProcedure
    .input(revokeOauthClientTokensInputSchema)
    .mutation(async ({ctx, input}) => {
      return await OauthService.revokeClientTokens(
        input.clientId,
        ctx.user.uid,
      );
    }),

  getAuthorizeContext: protectedProcedure
    .input(getOauthAuthorizeContextInputSchema)
    .query(async ({ctx, input}) => {
      return await OauthService.getAuthorizeContext(
        input,
        ctx.user.uid,
        ctx.isAdmin,
      );
    }),

  approveAuthorization: protectedProcedure
    .input(approveOauthAuthorizationInputSchema)
    .mutation(async ({ctx, input}) => {
      return await OauthService.approveAuthorization(
        ctx.user,
        input,
        Date.now(),
        ctx.isAdmin,
      );
    }),

  listConnectedApps: protectedProcedure.query(async ({ctx}) => {
    return await OauthService.listUserConnectedGrants(ctx.user.uid);
  }),

  revokeConnectedApp: protectedProcedure
    .input(revokeUserGrantInputSchema)
    .mutation(async ({ctx, input}) => {
      return await OauthService.revokeUserConnectedGrant(
        ctx.user.uid,
        input.grantId,
      );
    }),
});
