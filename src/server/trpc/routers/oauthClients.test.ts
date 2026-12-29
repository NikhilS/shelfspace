// @vitest-environment node
import type express from 'express';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth';
import * as adminModule from '../../services/firebaseAdmin';
import {computePkceS256Challenge} from '../../services/oauth';
import {createFakeFirestore} from '../../testing/fakeFirestore';
import {appRouter} from './index';

function makeTestContext(options: {
  isAdmin: boolean;
  uid?: string;
  email?: string;
}): SecurityContext {
  return {
    req: {headers: {}} as express.Request,
    res: {
      setHeader: vi.fn(),
      getHeader: vi.fn(),
    } as unknown as express.Response,
    user: {
      uid: options.uid ?? 'user-1',
      email: options.email ?? 'reader@bookish.test',
      displayName: 'Test Reader',
    },
    isAppAllowed: true,
    isAdmin: options.isAdmin,
    hasAiPlan: options.isAdmin,
    authDurationMs: 0.5,
    libraryAccessCache: new Map(),
  };
}

describe('oauthClientsRouter (adminProcedure RBAC)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const created = createFakeFirestore();
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);
  });

  it('rejects non-admin users across all oauthClients.* management and consent procedures', async () => {
    const nonAdminCaller = appRouter.createCaller(
      makeTestContext({isAdmin: false}),
    );

    await expect(nonAdminCaller.oauthClients.list()).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      nonAdminCaller.oauthClients.create({
        name: 'Unauthorized App',
        grantTypes: ['client_credentials'],
        redirectUris: [],
      }),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});
    await expect(
      nonAdminCaller.oauthClients.rotateSecret({clientId: 'bk_client_123'}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});
    await expect(
      nonAdminCaller.oauthClients.revokeTokens({clientId: 'bk_client_123'}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});
    await expect(
      nonAdminCaller.oauthClients.delete({clientId: 'bk_client_123'}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});
  });

  it('allows platform administrators to register clients, inspect consent context, approve PKCE codes, rotate secrets, and delete clients', async () => {
    const adminCaller = appRouter.createCaller(
      makeTestContext({
        isAdmin: true,
        uid: 'admin-uid',
        email: 'admin@bookish.test',
      }),
    );

    const created = await adminCaller.oauthClients.create({
      name: 'Email Receipt Workflow',
      description: 'Stages online book purchases',
      grantTypes: ['client_credentials', 'authorization_code'],
      redirectUris: ['https://hooks.example.com/callback'],
    });
    expect(created.client.name).toBe('Email Receipt Workflow');
    expect(created.client.scopes).toEqual(['staging:read', 'staging:write']);
    expect(created.clientSecret).toMatch(/^bk_cs_/);

    const challenge = computePkceS256Challenge(
      'verifierWithAtLeastFortyThreeValidCharacters123456',
    );
    const context = await adminCaller.oauthClients.getAuthorizeContext({
      clientId: created.client.id,
      redirectUri: 'https://hooks.example.com/callback',
      responseType: 'code',
      scope: 'staging:read',
      state: 'csrf-token-1',
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
    });
    expect(context.client.name).toBe('Email Receipt Workflow');
    expect(context.requestedScopes[0]?.scope).toBe('staging:read');

    const approved = await adminCaller.oauthClients.approveAuthorization({
      clientId: created.client.id,
      redirectUri: 'https://hooks.example.com/callback',
      responseType: 'code',
      scope: 'staging:write',
      state: 'csrf-token-1',
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
    });
    expect(approved.redirectTo).toContain(
      'https://hooks.example.com/callback?code=bk_code_',
    );

    const rotated = await adminCaller.oauthClients.rotateSecret({
      clientId: created.client.id,
    });
    expect(rotated.clientSecret).not.toBe(created.clientSecret);

    const deleted = await adminCaller.oauthClients.delete({
      clientId: created.client.id,
    });
    expect(deleted).toEqual({
      id: created.client.id,
      deleted: true,
    });
  });
});
