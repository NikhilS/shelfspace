import {
  approveOauthAuthorizationInputSchema,
  createOauthClientInputSchema,
  deleteOauthClientInputSchema,
  getOauthAuthorizeContextInputSchema,
  revokeOauthClientTokensInputSchema,
  rotateOauthClientSecretInputSchema,
} from '../../../schemas/oauth';
import {OauthService} from '../../services/oauth';
import {adminProcedure, router} from '../trpc';

export const oauthApiRouter = router({
  listClients: adminProcedure.query(async ({ctx}) => {
    return await OauthService.listClients(ctx.user.uid);
  }),

  createClient: adminProcedure
    .input(createOauthClientInputSchema)
    .mutation(async ({ctx, input}) => {
      return await OauthService.createClient(ctx.user, input);
    }),

  rotateClientSecret: adminProcedure
    .input(rotateOauthClientSecretInputSchema)
    .mutation(async ({ctx, input}) => {
      return await OauthService.rotateClientSecret(
        input.clientId,
        ctx.user.uid,
      );
    }),

  revokeClientTokens: adminProcedure
    .input(revokeOauthClientTokensInputSchema)
    .mutation(async ({ctx, input}) => {
      return await OauthService.revokeClientTokens(
        input.clientId,
        ctx.user.uid,
      );
    }),

  deleteClient: adminProcedure
    .input(deleteOauthClientInputSchema)
    .mutation(async ({ctx, input}) => {
      return await OauthService.deleteClient(input.clientId, ctx.user.uid);
    }),

  getAuthorizeContext: adminProcedure
    .input(getOauthAuthorizeContextInputSchema)
    .query(async ({ctx, input}) => {
      return await OauthService.getAuthorizeContext(input, ctx.user.uid);
    }),

  approveAuthorization: adminProcedure
    .input(approveOauthAuthorizationInputSchema)
    .mutation(async ({ctx, input}) => {
      return await OauthService.approveAuthorization(ctx.user, input);
    }),
});
