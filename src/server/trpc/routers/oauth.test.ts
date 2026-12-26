// @vitest-environment node
import type express from 'express';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth/types';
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

describe('oauthApiRouter (adminProcedure RBAC)', () => {
  let db: FirebaseFirestore.Firestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    const created = createFakeFirestore();
    db = created.db;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);
  });

  it('rejects non-admin users across all oauth.* management and consent procedures', async () => {
    const nonAdminCaller = appRouter.createCaller(
      makeTestContext({isAdmin: false}),
    );

    await expect(nonAdminCaller.oauth.listClients()).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      nonAdminCaller.oauth.createClient({
        name: 'Unauthorized App',
        grantTypes: ['client_credentials'],
        redirectUris: [],
      }),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});
    await expect(
      nonAdminCaller.oauth.rotateClientSecret({clientId: 'bk_client_123'}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});
    await expect(
      nonAdminCaller.oauth.revokeClientTokens({clientId: 'bk_client_123'}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});
    await expect(
      nonAdminCaller.oauth.deleteClient({clientId: 'bk_client_123'}),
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

    const created = await adminCaller.oauth.createClient({
      name: 'Email Receipt Workflow',
      description: 'Stages online book purchases',
      grantTypes: ['client_credentials', 'authorization_code'],
      redirectUris: ['https://hooks.example.com/callback'],
    });
    expect(created.client.name).toBe('Email Receipt Workflow');
    expect(created.clientSecret).toMatch(/^bk_cs_/);

    const challenge = computePkceS256Challenge(
      'verifierWithAtLeastFortyThreeValidCharacters123456',
    );
    const context = await adminCaller.oauth.getAuthorizeContext({
      clientId: created.client.id,
      redirectUri: 'https://hooks.example.com/callback',
      responseType: 'code',
      scope: 'staging:write',
      state: 'csrf-token-1',
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
    });
    expect(context.client.name).toBe('Email Receipt Workflow');
    expect(context.requestedScopes[0]?.scope).toBe('staging:write');

    const approved = await adminCaller.oauth.approveAuthorization({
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
    expect(approved.redirectTo).toContain('state=csrf-token-1');

    const rotated = await adminCaller.oauth.rotateClientSecret({
      clientId: created.client.id,
    });
    expect(rotated.clientSecret).not.toBe(created.clientSecret);

    await adminCaller.oauth.deleteClient({clientId: created.client.id});
    const listAfter = await adminCaller.oauth.listClients();
    expect(listAfter.clients).toHaveLength(0);
    const snapAfter = await db.doc(`oauthClients/${created.client.id}`).get();
    expect(snapAfter.exists).toBe(false);
  });

  it('strictly isolates OAuth clients across adminA and adminB on all 6 RPCs', async () => {
    const adminA = appRouter.createCaller(
      makeTestContext({
        isAdmin: true,
        uid: 'admin-a-uid',
        email: 'admin-a@bookish.test',
      }),
    );
    const adminB = appRouter.createCaller(
      makeTestContext({
        isAdmin: true,
        uid: 'admin-b-uid',
        email: 'admin-b@bookish.test',
      }),
    );

    const {client: clientA} = await adminA.oauth.createClient({
      name: 'Admin A Automation',
      grantTypes: ['client_credentials', 'authorization_code'],
      redirectUris: ['https://a.example.com/callback'],
    });
    const {client: clientB} = await adminB.oauth.createClient({
      name: 'Admin B Automation',
      grantTypes: ['client_credentials'],
      redirectUris: [],
    });

    // 1. listClients returns only the caller's own clients
    const listedA = await adminA.oauth.listClients();
    expect(listedA.clients.map(c => c.id)).toEqual([clientA.id]);
    const listedB = await adminB.oauth.listClients();
    expect(listedB.clients.map(c => c.id)).toEqual([clientB.id]);

    // 2. rotateClientSecret rejects cross-admin access
    await expect(
      adminB.oauth.rotateClientSecret({clientId: clientA.id}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});

    // 3. revokeClientTokens rejects cross-admin access
    await expect(
      adminB.oauth.revokeClientTokens({clientId: clientA.id}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});

    // 4. deleteClient rejects cross-admin access
    await expect(
      adminB.oauth.deleteClient({clientId: clientA.id}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});

    const challenge = computePkceS256Challenge(
      'crossAdminChallengeVerifierAtLeast43CharactersLong1234',
    );
    // 5. getAuthorizeContext rejects cross-admin consent phishing
    await expect(
      adminB.oauth.getAuthorizeContext({
        clientId: clientA.id,
        redirectUri: 'https://a.example.com/callback',
        responseType: 'code',
        scope: 'staging:write',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
      }),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});

    // 6. approveAuthorization rejects cross-admin code issuance
    await expect(
      adminB.oauth.approveAuthorization({
        clientId: clientA.id,
        redirectUri: 'https://a.example.com/callback',
        responseType: 'code',
        scope: 'staging:write',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
      }),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});

    // Original clientA remains intact
    const snapA = await db.doc(`oauthClients/${clientA.id}`).get();
    expect(snapA.exists).toBe(true);
  });
});
