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
  listClients: adminProcedure.query(async () => {
    return await OauthService.listClients();
  }),

  createClient: adminProcedure
    .input(createOauthClientInputSchema)
    .mutation(async ({ctx, input}) => {
      return await OauthService.createClient(ctx.user, input);
    }),

  rotateClientSecret: adminProcedure
    .input(rotateOauthClientSecretInputSchema)
    .mutation(async ({input}) => {
      return await OauthService.rotateClientSecret(input.clientId);
    }),

  revokeClientTokens: adminProcedure
    .input(revokeOauthClientTokensInputSchema)
    .mutation(async ({input}) => {
      return await OauthService.revokeClientTokens(input.clientId);
    }),

  deleteClient: adminProcedure
    .input(deleteOauthClientInputSchema)
    .mutation(async ({input}) => {
      return await OauthService.deleteClient(input.clientId);
    }),

  getAuthorizeContext: adminProcedure
    .input(getOauthAuthorizeContextInputSchema)
    .query(async ({input}) => {
      return await OauthService.getAuthorizeContext(input);
    }),

  approveAuthorization: adminProcedure
    .input(approveOauthAuthorizationInputSchema)
    .mutation(async ({ctx, input}) => {
      return await OauthService.approveAuthorization(ctx.user, input);
    }),
});
