// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest';
import * as allowlistServiceModule from '../../auth/allowlistService';
import type {AuthUser} from '../../auth/types';
import {createFakeFirestore} from '../../testing/fakeFirestore';
import * as adminModule from '../firebaseAdmin';
import {
  computePkceS256Challenge,
  OauthProtocolError,
  OauthService,
  sha256Hex,
} from './index';

const ADMIN_USER: AuthUser = {
  uid: 'admin-uid-1',
  email: 'ada@example.com',
  displayName: 'Ada Lovelace',
  name: 'Ada Lovelace',
};

function toBasicAuthHeader(clientId: string, clientSecret: string): string {
  const encoded = Buffer.from(
    `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`,
  ).toString('base64');
  return `Basic ${encoded}`;
}

describe('OauthService', () => {
  let db: FirebaseFirestore.Firestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    const created = createFakeFirestore();
    db = created.db;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);
    vi.spyOn(
      allowlistServiceModule,
      'getAllowlistPermissions',
    ).mockResolvedValue({
      isAppAllowed: true,
      isAdmin: true,
      hasAiPlan: true,
    });
  });

  it('creates OAuth clients with hashed secrets and omits secret hashes from list summaries', async () => {
    const created = await OauthService.createClient(ADMIN_USER, {
      name: 'Email Purchase Scanner',
      description: 'Pushes online book orders to Staging Queue',
      grantTypes: ['client_credentials', 'authorization_code'],
      redirectUris: ['https://hooks.example.com/oauth/callback'],
    });

    expect(created.client.id).toMatch(/^bk_client_/);
    expect(created.clientSecret).toMatch(/^bk_cs_/);
    expect(created.client.secretPrefix).toBe(created.clientSecret.slice(0, 12));
    expect(created.client.scopes).toEqual(['staging:read', 'staging:write']);
    expect(created.client.activeTokenCount).toBe(0);

    // Raw Firestore document must never contain plaintext secret
    const storedSnap = await db.doc(`oauthClients/${created.client.id}`).get();
    const storedDoc = storedSnap.data();
    expect(storedDoc).toBeDefined();
    expect(JSON.stringify(storedDoc)).not.toContain(created.clientSecret);
    expect(typeof storedDoc?.clientSecretHash).toBe('string');
    expect(typeof storedDoc?.clientSecretSalt).toBe('string');

    // Public list summary must never expose clientSecretHash or clientSecretSalt
    const listed = await OauthService.listClients(ADMIN_USER.uid);
    expect(listed.clients).toHaveLength(1);
    expect(listed.clients[0]?.id).toBe(created.client.id);
    expect('clientSecretHash' in (listed.clients[0] ?? {})).toBe(false);
    expect('clientSecretSalt' in (listed.clients[0] ?? {})).toBe(false);
  });

  it('mints and verifies client_credentials Bearer tokens and enforces RFC 6749 client auth rules', async () => {
    const {client, clientSecret} = await OauthService.createClient(ADMIN_USER, {
      name: 'Headless Order Worker',
      grantTypes: ['client_credentials'],
      redirectUris: [],
    });

    // Rejects simultaneous Basic Auth + body client credentials
    await expect(
      OauthService.exchangeToken({
        authorizationHeader: toBasicAuthHeader(client.id, clientSecret),
        body: {
          grant_type: 'client_credentials',
          client_id: client.id,
          client_secret: clientSecret,
        },
      }),
    ).rejects.toMatchObject({
      error: 'invalid_request',
      statusCode: 400,
    });

    // Rejects wrong client secret with 401 invalid_client
    await expect(
      OauthService.exchangeToken({
        authorizationHeader: toBasicAuthHeader(client.id, 'bk_cs_wrong_secret'),
        body: {
          grant_type: 'client_credentials',
        },
      }),
    ).rejects.toMatchObject({
      error: 'invalid_client',
      statusCode: 401,
    });

    // Succeeds via HTTP Basic Auth
    const tokenRes = await OauthService.exchangeToken({
      authorizationHeader: toBasicAuthHeader(client.id, clientSecret),
      body: {
        grant_type: 'client_credentials',
        scope: 'staging:write',
      },
      nowMs: 1_700_000_000_000,
    });

    expect(tokenRes.access_token).toMatch(/^bk_at_/);
    expect(tokenRes.token_type).toBe('Bearer');
    expect(tokenRes.expires_in).toBe(3600);
    expect(tokenRes.scope).toBe('staging:write');
    expect(tokenRes.refresh_token).toBeUndefined();

    // Stored token document is keyed by SHA-256 digest, never plaintext
    const storedTokenSnap = await db
      .doc(`oauthTokens/${sha256Hex(tokenRes.access_token)}`)
      .get();
    const storedToken = storedTokenSnap.data();
    expect(storedToken).toBeDefined();
    expect(JSON.stringify(storedToken)).not.toContain(tokenRes.access_token);

    // Bearer verification succeeds before expiry and fails after expiry
    const verified = await OauthService.verifyBearerAccessToken({
      authorizationHeader: `Bearer ${tokenRes.access_token}`,
      requiredScope: 'staging:write',
      nowMs: 1_700_000_000_000 + 60_000,
    });
    expect(verified.user.uid).toBe(ADMIN_USER.uid);
    expect(verified.user.email).toBe(ADMIN_USER.email);
    expect(verified.client.id).toBe(client.id);

    await expect(
      OauthService.verifyBearerAccessToken({
        authorizationHeader: `Bearer ${tokenRes.access_token}`,
        requiredScope: 'staging:write',
        nowMs: 1_700_000_000_000 + 3_600_001,
      }),
    ).rejects.toMatchObject({
      error: 'invalid_token',
      statusCode: 401,
    });
  });

  it('enforces PKCE S256, exact redirect_uri matching, single-use authorization codes, and refresh token replay revocation', async () => {
    const redirectUri = 'https://workflow.example.com/oauth/callback';
    const {client, clientSecret} = await OauthService.createClient(ADMIN_USER, {
      name: 'Zapier Workflow Connector',
      grantTypes: ['authorization_code'],
      redirectUris: [redirectUri],
    });

    const codeVerifier =
      'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk_validVerifier43Chars';
    const codeChallenge = computePkceS256Challenge(codeVerifier);

    // Mismatched redirect_uri is rejected before rendering consent
    await expect(
      OauthService.getAuthorizeContext(
        {
          clientId: client.id,
          redirectUri: 'https://evil.example.com/callback',
          responseType: 'code',
          scope: 'staging:write',
          state: 'state-123',
          codeChallenge,
          codeChallengeMethod: 'S256',
        },
        ADMIN_USER.uid,
      ),
    ).rejects.toThrow(/redirect_uri/);

    const approved = await OauthService.approveAuthorization(
      ADMIN_USER,
      {
        clientId: client.id,
        redirectUri,
        responseType: 'code',
        scope: 'staging:write',
        state: 'state-123',
        codeChallenge,
        codeChallengeMethod: 'S256',
      },
      1_700_000_000_000,
    );

    const parsedCallback = new URL(approved.redirectTo);
    expect(parsedCallback.origin + parsedCallback.pathname).toBe(redirectUri);
    expect(parsedCallback.searchParams.get('state')).toBe('state-123');
    const authCode = parsedCallback.searchParams.get('code') ?? '';
    expect(authCode).toMatch(/^bk_code_/);

    // Wrong PKCE verifier fails without consuming the code
    await expect(
      OauthService.exchangeToken({
        authorizationHeader: toBasicAuthHeader(client.id, clientSecret),
        body: {
          grant_type: 'authorization_code',
          code: authCode,
          redirect_uri: redirectUri,
          code_verifier:
            'wrongVerifierWithAtLeastFortyThreeValidCharacters123456',
        },
        nowMs: 1_700_000_010_000,
      }),
    ).rejects.toMatchObject({
      error: 'invalid_grant',
      statusCode: 400,
    });

    // Valid PKCE verifier exchanges code for access + refresh token
    const exchanged = await OauthService.exchangeToken({
      authorizationHeader: toBasicAuthHeader(client.id, clientSecret),
      body: {
        grant_type: 'authorization_code',
        code: authCode,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      },
      nowMs: 1_700_000_020_000,
    });
    expect(exchanged.access_token).toMatch(/^bk_at_/);
    expect(exchanged.refresh_token).toMatch(/^bk_rt_/);

    // Replaying the consumed authorization code fails immediately
    await expect(
      OauthService.exchangeToken({
        authorizationHeader: toBasicAuthHeader(client.id, clientSecret),
        body: {
          grant_type: 'authorization_code',
          code: authCode,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
        },
        nowMs: 1_700_000_025_000,
      }),
    ).rejects.toMatchObject({
      error: 'invalid_grant',
      statusCode: 400,
    });

    // Refresh token rotation issues a fresh access + refresh token pair
    const rotated = await OauthService.exchangeToken({
      body: {
        grant_type: 'refresh_token',
        client_id: client.id,
        client_secret: clientSecret,
        refresh_token: exchanged.refresh_token,
      },
      nowMs: 1_700_001_000_000,
    });
    expect(rotated.access_token).toMatch(/^bk_at_/);
    expect(rotated.refresh_token).toMatch(/^bk_rt_/);
    expect(rotated.refresh_token).not.toBe(exchanged.refresh_token);

    // Replaying the already-consumed first refresh_token triggers grant-family revocation!
    await expect(
      OauthService.exchangeToken({
        body: {
          grant_type: 'refresh_token',
          client_id: client.id,
          client_secret: clientSecret,
          refresh_token: exchanged.refresh_token,
        },
        nowMs: 1_700_001_005_000,
      }),
    ).rejects.toThrow(OauthProtocolError);

    // Both the original and rotated access tokens are now revoked
    await expect(
      OauthService.verifyBearerAccessToken({
        authorizationHeader: `Bearer ${rotated.access_token}`,
        requiredScope: 'staging:write',
        nowMs: 1_700_001_010_000,
      }),
    ).rejects.toMatchObject({
      error: 'invalid_token',
      statusCode: 401,
    });
  });

  it('supports secret rotation, RFC 7009 revocation, client token revocation, admin demotion checks, and client deletion', async () => {
    const {client, clientSecret} = await OauthService.createClient(ADMIN_USER, {
      name: 'Lifecycle Client',
      grantTypes: ['client_credentials'],
      redirectUris: [],
    });

    const firstToken = await OauthService.exchangeToken({
      authorizationHeader: toBasicAuthHeader(client.id, clientSecret),
      body: {grant_type: 'client_credentials'},
    });

    // Rotate secret -> old secret is immediately rejected, new secret works
    const rotatedSecret = await OauthService.rotateClientSecret(
      client.id,
      ADMIN_USER.uid,
    );
    expect(rotatedSecret.clientSecret).not.toBe(clientSecret);

    await expect(
      OauthService.exchangeToken({
        authorizationHeader: toBasicAuthHeader(client.id, clientSecret),
        body: {grant_type: 'client_credentials'},
      }),
    ).rejects.toMatchObject({error: 'invalid_client', statusCode: 401});

    const secondToken = await OauthService.exchangeToken({
      authorizationHeader: toBasicAuthHeader(
        client.id,
        rotatedSecret.clientSecret,
      ),
      body: {grant_type: 'client_credentials'},
    });

    // RFC 7009 revoke single token
    await OauthService.revokeToken({
      authorizationHeader: toBasicAuthHeader(
        client.id,
        rotatedSecret.clientSecret,
      ),
      body: {token: firstToken.access_token},
    });

    await expect(
      OauthService.verifyBearerAccessToken({
        authorizationHeader: `Bearer ${firstToken.access_token}`,
        requiredScope: 'staging:write',
      }),
    ).rejects.toMatchObject({error: 'invalid_token', statusCode: 401});

    // Second token still valid until admin demotes or revokes client tokens
    const stillValid = await OauthService.verifyBearerAccessToken({
      authorizationHeader: `Bearer ${secondToken.access_token}`,
      requiredScope: 'staging:write',
    });
    expect(stillValid.client.id).toBe(client.id);

    // If token owner loses admin status, live re-verification immediately blocks Bearer access
    vi.spyOn(
      allowlistServiceModule,
      'getAllowlistPermissions',
    ).mockResolvedValueOnce({
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: false,
    });
    await expect(
      OauthService.verifyBearerAccessToken({
        authorizationHeader: `Bearer ${secondToken.access_token}`,
        requiredScope: 'staging:write',
      }),
    ).rejects.toMatchObject({error: 'invalid_token', statusCode: 401});

    // Revoke all client tokens
    const revokedAll = await OauthService.revokeClientTokens(
      client.id,
      ADMIN_USER.uid,
    );
    expect(revokedAll.revokedCount).toBe(1);

    // Delete client cleans up client and token documents
    await OauthService.deleteClient(client.id, ADMIN_USER.uid);
    const afterDelete = await OauthService.listClients(ADMIN_USER.uid);
    expect(afterDelete.clients).toHaveLength(0);
  });

  it('supports RFC 7591 public PKCE-only DCR, non-admin allowlisted read-only OAuth grants, refresh rotation, and user grant revocation', async () => {
    // Rejects staging scopes on public DCR
    await expect(
      OauthService.registerDynamicPublicClient({
        client_name: 'Bad Write Agent',
        redirect_uris: ['http://127.0.0.1:49000/callback'],
        scope: 'staging:write',
      }),
    ).rejects.toMatchObject({error: 'invalid_scope', statusCode: 400});

    // Registers public PKCE client for read-only knowledge scopes
    const registered = await OauthService.registerDynamicPublicClient({
      client_name: 'Cursor Knowledge MCP',
      redirect_uris: ['http://127.0.0.1:49000/callback'],
    });
    expect(registered.token_endpoint_auth_method).toBe('none');
    expect(registered.scope).toBe('libraries:read reading:read');

    const regularUser: AuthUser = {
      uid: 'reader-regular',
      email: 'reader@bookish.test',
      displayName: 'Regular Reader',
      name: 'Regular Reader',
    };
    vi.spyOn(
      allowlistServiceModule,
      'getAllowlistPermissions',
    ).mockResolvedValue({
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: false,
    });

    const verifier = 'publicPkceVerifierRegularUserWithPlentyOfLength123456';
    const challenge = computePkceS256Challenge(verifier);
    const ctx = await OauthService.getAuthorizeContext(
      {
        clientId: registered.client_id,
        redirectUri: 'http://127.0.0.1:49000/callback',
        responseType: 'code',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
      },
      regularUser.uid,
      false,
    );
    expect(ctx.isReadOnly).toBe(true);
    expect(ctx.client.isPublicClient).toBe(true);
    expect(ctx.requestedScopes.map(s => s.scope)).toEqual([
      'libraries:read',
      'reading:read',
    ]);

    const approved = await OauthService.approveAuthorization(
      regularUser,
      {
        clientId: registered.client_id,
        redirectUri: 'http://127.0.0.1:49000/callback',
        responseType: 'code',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
      },
      Date.now(),
      false,
    );
    const code = new URL(approved.redirectTo).searchParams.get('code')!;

    // Exchange authorization_code with client_id only (no client_secret)
    const token = await OauthService.exchangeToken({
      body: {
        grant_type: 'authorization_code',
        client_id: registered.client_id,
        code,
        redirect_uri: 'http://127.0.0.1:49000/callback',
        code_verifier: verifier,
      },
    });
    expect(token.access_token).toMatch(/^bk_at_/);
    expect(token.refresh_token).toMatch(/^bk_rt_/);

    // Public PKCE token verifies for non-admin allowlisted user on read-only scopes
    const verified = await OauthService.verifyBearerAccessToken({
      authorizationHeader: `Bearer ${token.access_token}`,
      requiredScope: 'reading:read',
    });
    expect(verified.user.uid).toBe(regularUser.uid);

    // List & revoke connected grant from user profile
    const grants = await OauthService.listUserConnectedGrants(regularUser.uid);
    expect(grants.grants).toHaveLength(1);
    expect(grants.grants[0]?.clientName).toBe('Cursor Knowledge MCP');
    await OauthService.revokeUserConnectedGrant(
      regularUser.uid,
      grants.grants[0].grantId,
    );

    await expect(
      OauthService.verifyBearerAccessToken({
        authorizationHeader: `Bearer ${token.access_token}`,
        requiredScope: 'reading:read',
      }),
    ).rejects.toMatchObject({error: 'invalid_token', statusCode: 401});
  });
});
