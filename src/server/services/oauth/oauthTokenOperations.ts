import {
  areAllScopesReadOnlyKnowledge,
  doesGrantedScopesSatisfy,
  doesGrantedScopesSatisfyAny,
  oauthRevokeRequestBodySchema,
  oauthTokenRequestBodySchema,
  parseOauthScopeString,
  pkceCodeVerifierSchema,
  type OauthGrantType,
  type OauthScope,
  type StoredOauthClientDoc,
  type StoredOauthTokenDoc,
} from '../../../schemas/oauth';
import {safeIdSchema} from '../../../schemas/common';
import {type AuthUser, getAllowlistPermissions} from '../../auth';
import {getAdminDb} from '../firebaseAdmin';
import {
  oauthAuthCodeDocConverter,
  oauthClientDocConverter,
  oauthTokenDocConverter,
} from './oauthConverters';
import {
  generateOauthGrantId,
  generateOpaqueToken,
  parseBasicAuthClientCredentials,
  sha256Hex,
  verifyOauthClientSecret,
  verifyPkceS256Challenge,
} from './oauthCrypto';
import {
  buildBearerWwwAuthenticateHeader,
  OauthProtocolError,
} from './oauthErrors';

export const ACCESS_TOKEN_TTL_SECONDS = 3600;
export const ACCESS_TOKEN_TTL_MS = ACCESS_TOKEN_TTL_SECONDS * 1000;
export const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
export const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const FIRESTORE_BATCH_CHUNK_SIZE = 400;

export interface OauthTokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  scope: string;
  refresh_token?: string;
}

export interface VerifiedOauthAccessContext {
  user: AuthUser;
  client: StoredOauthClientDoc;
  token: StoredOauthTokenDoc;
  hasAiPlan: boolean;
}

async function assertPrincipalPermissionsForGrant(params: {
  email: string;
  scopes: readonly OauthScope[];
  grantType: OauthGrantType;
  surface: 'token_endpoint' | 'bearer';
  resourceMetadataUrl?: string;
}): Promise<{
  isAdmin: boolean;
  hasAiPlan: boolean;
}> {
  const perms = await getAllowlistPermissions(params.email);
  const requiresAdmin =
    params.grantType === 'client_credentials' ||
    !areAllScopesReadOnlyKnowledge(params.scopes);
  if (!perms.isAppAllowed || (requiresAdmin && !perms.isAdmin)) {
    if (params.surface === 'bearer') {
      throw new OauthProtocolError({
        error: 'invalid_token',
        errorDescription: requiresAdmin
          ? 'Token owner no longer holds active administrator permissions.'
          : 'Token owner no longer holds active account access.',
        statusCode: 401,
        wwwAuthenticate: buildBearerWwwAuthenticateHeader({
          error: 'invalid_token',
          description: 'Token owner is no longer authorized',
          resourceMetadataUrl: params.resourceMetadataUrl,
        }),
      });
    }
    throw new OauthProtocolError({
      error: 'invalid_grant',
      errorDescription: requiresAdmin
        ? 'OAuth principal no longer holds active administrator permissions.'
        : 'OAuth principal no longer holds active account access.',
      statusCode: 400,
    });
  }
  return {
    isAdmin: Boolean(perms.isAdmin),
    hasAiPlan: Boolean(perms.hasAiPlan || perms.isAdmin),
  };
}

function resolveRequestedScopes(
  rawScope: string | undefined,
  allowedScopes: OauthScope[],
): OauthScope[] {
  const defaultScopes: readonly OauthScope[] = allowedScopes.includes(
    'staging:write',
  )
    ? ['staging:write']
    : allowedScopes;
  let requested: OauthScope[];
  try {
    requested = parseOauthScopeString(rawScope, defaultScopes);
  } catch (err) {
    throw new OauthProtocolError({
      error: 'invalid_scope',
      errorDescription:
        err instanceof Error ? err.message : 'Invalid OAuth scope parameter.',
      statusCode: 400,
    });
  }
  for (const scope of requested) {
    if (!doesGrantedScopesSatisfy(allowedScopes, scope)) {
      throw new OauthProtocolError({
        error: 'invalid_scope',
        errorDescription: `Requested scope '${scope}' is not granted for this client.`,
        statusCode: 400,
      });
    }
  }
  return requested;
}

/**
 * Extracts and verifies OAuth client credentials from HTTP Basic Auth or form/JSON body
 * per RFC 6749 §2.3.1 (forbidding simultaneous conflicting Basic + body credentials).
 * When `allowPublicClient` is true, public PKCE clients registered with
 * `token_endpoint_auth_method: "none"` authenticate by `client_id` alone.
 */
export async function authenticateOauthClient(
  db: FirebaseFirestore.Firestore,
  authorizationHeader: string | undefined,
  bodyClientId: string | undefined,
  bodyClientSecret: string | undefined,
  options?: {allowPublicClient?: boolean},
): Promise<StoredOauthClientDoc> {
  const basic = parseBasicAuthClientCredentials(authorizationHeader);
  if (basic.present && !basic.valid) {
    throw new OauthProtocolError({
      error: 'invalid_client',
      errorDescription: 'Malformed HTTP Basic Authorization header.',
      statusCode: 401,
      wwwAuthenticate: 'Basic realm="book(ish) OAuth 2.0"',
    });
  }

  const hasBodyCreds = Boolean(bodyClientId || bodyClientSecret);
  if (basic.present && hasBodyCreds) {
    throw new OauthProtocolError({
      error: 'invalid_request',
      errorDescription:
        'Client credentials must not be sent in both Authorization header and request body.',
      statusCode: 400,
    });
  }

  const rawClientId = basic.present ? basic.credentials.clientId : bodyClientId;
  const rawClientSecret = basic.present
    ? basic.credentials.clientSecret
    : bodyClientSecret;

  const parsedId = safeIdSchema.safeParse(rawClientId);
  if (!parsedId.success) {
    throw new OauthProtocolError({
      error: 'invalid_client',
      errorDescription: 'Missing or invalid OAuth client credentials.',
      statusCode: 401,
      wwwAuthenticate: 'Basic realm="book(ish) OAuth 2.0"',
    });
  }

  const isUnauthenticatedPublicAttempt =
    Boolean(options?.allowPublicClient) && !basic.present && !rawClientSecret;
  if (!rawClientSecret && !isUnauthenticatedPublicAttempt) {
    throw new OauthProtocolError({
      error: 'invalid_client',
      errorDescription: 'Missing or invalid OAuth client credentials.',
      statusCode: 401,
      wwwAuthenticate: 'Basic realm="book(ish) OAuth 2.0"',
    });
  }

  const clientSnap = await db
    .collection('oauthClients')
    .doc(parsedId.data)
    .get();
  if (!clientSnap.exists) {
    throw new OauthProtocolError({
      error: 'invalid_client',
      errorDescription: 'Invalid OAuth client credentials.',
      statusCode: 401,
      wwwAuthenticate: 'Basic realm="book(ish) OAuth 2.0"',
    });
  }

  const client = oauthClientDocConverter.fromFirestore(
    clientSnap.id,
    clientSnap.data() || {},
  );
  if (client.status !== 'active') {
    throw new OauthProtocolError({
      error: 'invalid_client',
      errorDescription: 'OAuth client has been revoked.',
      statusCode: 401,
      wwwAuthenticate: 'Basic realm="book(ish) OAuth 2.0"',
    });
  }

  if (client.isPublicClient === true) {
    if (!options?.allowPublicClient || basic.present || rawClientSecret) {
      throw new OauthProtocolError({
        error: 'invalid_client',
        errorDescription:
          'Public PKCE OAuth clients must not present client secrets or use confidential grants.',
        statusCode: 401,
        wwwAuthenticate: 'Basic realm="book(ish) OAuth 2.0"',
      });
    }
    return client;
  }

  if (
    !rawClientSecret ||
    !client.clientSecretSalt ||
    !client.clientSecretHash
  ) {
    throw new OauthProtocolError({
      error: 'invalid_client',
      errorDescription: 'Invalid OAuth client credentials.',
      statusCode: 401,
      wwwAuthenticate: 'Basic realm="book(ish) OAuth 2.0"',
    });
  }

  const secretValid = await verifyOauthClientSecret(
    rawClientSecret,
    client.clientSecretSalt,
    client.clientSecretHash,
  );
  if (!secretValid) {
    throw new OauthProtocolError({
      error: 'invalid_client',
      errorDescription: 'Invalid OAuth client credentials.',
      statusCode: 401,
      wwwAuthenticate: 'Basic realm="book(ish) OAuth 2.0"',
    });
  }

  return client;
}

export async function revokeGrantFamily(
  db: FirebaseFirestore.Firestore,
  grantId: string,
  nowIso = new Date().toISOString(),
): Promise<number> {
  const snap = await db
    .collection('oauthTokens')
    .where('grantId', '==', grantId)
    .get();
  if (snap.empty) {
    return 0;
  }

  const refsToRevoke: FirebaseFirestore.DocumentReference[] = [];
  for (const doc of snap.docs) {
    const token = oauthTokenDocConverter.fromFirestore(doc.id, doc.data());
    if (!token.revokedAt) {
      refsToRevoke.push(doc.ref);
    }
  }

  for (let i = 0; i < refsToRevoke.length; i += FIRESTORE_BATCH_CHUNK_SIZE) {
    const batch = db.batch();
    const slice = refsToRevoke.slice(i, i + FIRESTORE_BATCH_CHUNK_SIZE);
    for (const ref of slice) {
      batch.update(
        ref,
        oauthTokenDocConverter.toUpdatePayload(ref.id, {
          revokedAt: nowIso,
          active: false,
        }),
      );
    }
    await batch.commit();
  }

  return refsToRevoke.length;
}

async function touchClientLastUsed(
  db: FirebaseFirestore.Firestore,
  clientId: string,
  nowIso: string,
): Promise<void> {
  const ref = db.collection('oauthClients').doc(clientId);
  await ref.update(
    oauthClientDocConverter.toUpdatePayload(clientId, {
      lastUsedAt: nowIso,
      updatedAt: nowIso,
    }),
  );
}

/**
 * RFC 6749 Token Endpoint (`POST /api/oauth/token`):
 * Supports `client_credentials`, `authorization_code` (with mandatory PKCE `S256`),
 * and `refresh_token` (with single-use rotation and replay family revocation).
 */
export async function exchangeOauthToken(params: {
  authorizationHeader?: string;
  body: unknown;
  nowMs?: number;
}): Promise<OauthTokenResponse> {
  const parsedBody = oauthTokenRequestBodySchema.safeParse(params.body);
  if (!parsedBody.success) {
    throw new OauthProtocolError({
      error: 'invalid_request',
      errorDescription:
        parsedBody.error.issues[0]?.message || 'Malformed token request body.',
      statusCode: 400,
    });
  }

  const body = parsedBody.data;
  const db = getAdminDb();
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const client = await authenticateOauthClient(
    db,
    params.authorizationHeader,
    body.client_id,
    body.client_secret,
    {allowPublicClient: body.grant_type !== 'client_credentials'},
  );

  if (body.grant_type === 'client_credentials') {
    if (
      client.isPublicClient === true ||
      !client.grantTypes.includes('client_credentials')
    ) {
      throw new OauthProtocolError({
        error: 'unauthorized_client',
        errorDescription:
          'This OAuth client is not authorized for client_credentials grant.',
        statusCode: 400,
      });
    }

    const scopes = resolveRequestedScopes(body.scope, client.scopes);
    await assertPrincipalPermissionsForGrant({
      email: client.ownerEmail,
      scopes,
      grantType: 'client_credentials',
      surface: 'token_endpoint',
    });
    const grantId = generateOauthGrantId();
    const {rawToken: accessToken, tokenHash} = generateOpaqueToken('bk_at');

    const tokenDoc: StoredOauthTokenDoc = {
      id: tokenHash,
      tokenType: 'access',
      grantId,
      grantType: 'client_credentials',
      clientId: client.id,
      userId: client.ownerUid,
      userEmail: client.ownerEmail,
      ...(client.ownerName ? {userName: client.ownerName} : {}),
      scopes,
      expiresAtMs: nowMs + ACCESS_TOKEN_TTL_MS,
      createdAt: nowIso,
    };

    await db
      .collection('oauthTokens')
      .doc(tokenHash)
      .set(oauthTokenDocConverter.toFirestoreWrite(tokenHash, tokenDoc));
    await touchClientLastUsed(db, client.id, nowIso);

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      scope: scopes.join(' '),
    };
  }

  if (body.grant_type === 'authorization_code') {
    if (!client.grantTypes.includes('authorization_code')) {
      throw new OauthProtocolError({
        error: 'unauthorized_client',
        errorDescription:
          'This OAuth client is not authorized for authorization_code grant.',
        statusCode: 400,
      });
    }

    if (!body.code || !body.redirect_uri || !body.code_verifier) {
      throw new OauthProtocolError({
        error: 'invalid_request',
        errorDescription:
          'code, redirect_uri, and code_verifier are required for authorization_code grant.',
        statusCode: 400,
      });
    }

    const parsedVerifier = pkceCodeVerifierSchema.safeParse(body.code_verifier);
    if (!parsedVerifier.success) {
      throw new OauthProtocolError({
        error: 'invalid_request',
        errorDescription: 'Malformed PKCE code_verifier.',
        statusCode: 400,
      });
    }

    const codeHash = sha256Hex(body.code);
    const codeRef = db.collection('oauthAuthCodes').doc(codeHash);

    const consumedAuthCode = await db.runTransaction(async tx => {
      const snap = await tx.get(codeRef);
      if (!snap.exists) {
        throw new OauthProtocolError({
          error: 'invalid_grant',
          errorDescription: 'Invalid or unknown authorization code.',
          statusCode: 400,
        });
      }

      const authCode = oauthAuthCodeDocConverter.fromFirestore(
        snap.id,
        snap.data() || {},
      );

      if (authCode.consumedAt) {
        throw new OauthProtocolError({
          error: 'invalid_grant',
          errorDescription: 'Authorization code has already been used.',
          statusCode: 400,
        });
      }
      if (authCode.clientId !== client.id) {
        throw new OauthProtocolError({
          error: 'invalid_grant',
          errorDescription: 'Authorization code was not issued to this client.',
          statusCode: 400,
        });
      }
      if (authCode.redirectUri !== body.redirect_uri) {
        throw new OauthProtocolError({
          error: 'invalid_grant',
          errorDescription:
            'redirect_uri does not match the original authorization request.',
          statusCode: 400,
        });
      }
      if (authCode.expiresAtMs <= nowMs) {
        throw new OauthProtocolError({
          error: 'invalid_grant',
          errorDescription: 'Authorization code has expired.',
          statusCode: 400,
        });
      }
      if (
        !verifyPkceS256Challenge(parsedVerifier.data, authCode.codeChallenge)
      ) {
        throw new OauthProtocolError({
          error: 'invalid_grant',
          errorDescription: 'PKCE code_verifier verification failed.',
          statusCode: 400,
        });
      }

      tx.update(
        codeRef,
        oauthAuthCodeDocConverter.toUpdatePayload(codeHash, {
          consumedAt: nowIso,
        }),
      );
      return authCode;
    });

    await assertPrincipalPermissionsForGrant({
      email: consumedAuthCode.userEmail,
      scopes: consumedAuthCode.scopes,
      grantType: 'authorization_code',
      surface: 'token_endpoint',
    });

    const grantId = generateOauthGrantId();
    const {rawToken: accessToken, tokenHash: accessHash} =
      generateOpaqueToken('bk_at');
    const {rawToken: refreshToken, tokenHash: refreshHash} =
      generateOpaqueToken('bk_rt');

    const accessDoc: StoredOauthTokenDoc = {
      id: accessHash,
      tokenType: 'access',
      grantId,
      grantType: 'authorization_code',
      clientId: client.id,
      userId: consumedAuthCode.userId,
      userEmail: consumedAuthCode.userEmail,
      ...(consumedAuthCode.userName
        ? {userName: consumedAuthCode.userName}
        : {}),
      scopes: consumedAuthCode.scopes,
      expiresAtMs: nowMs + ACCESS_TOKEN_TTL_MS,
      createdAt: nowIso,
    };

    const refreshDoc: StoredOauthTokenDoc = {
      id: refreshHash,
      tokenType: 'refresh',
      grantId,
      grantType: 'authorization_code',
      clientId: client.id,
      userId: consumedAuthCode.userId,
      userEmail: consumedAuthCode.userEmail,
      ...(consumedAuthCode.userName
        ? {userName: consumedAuthCode.userName}
        : {}),
      scopes: consumedAuthCode.scopes,
      expiresAtMs: nowMs + REFRESH_TOKEN_TTL_MS,
      createdAt: nowIso,
    };

    const batch = db.batch();
    batch.set(
      db.collection('oauthTokens').doc(accessHash),
      oauthTokenDocConverter.toFirestoreWrite(accessHash, accessDoc),
    );
    batch.set(
      db.collection('oauthTokens').doc(refreshHash),
      oauthTokenDocConverter.toFirestoreWrite(refreshHash, refreshDoc),
    );
    await batch.commit();
    await touchClientLastUsed(db, client.id, nowIso);

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: consumedAuthCode.scopes.join(' '),
    };
  }

  // `grant_type === 'refresh_token'`
  if (!client.grantTypes.includes('authorization_code')) {
    throw new OauthProtocolError({
      error: 'unauthorized_client',
      errorDescription:
        'This OAuth client is not authorized for refresh_token rotation.',
      statusCode: 400,
    });
  }
  if (!body.refresh_token) {
    throw new OauthProtocolError({
      error: 'invalid_request',
      errorDescription: 'refresh_token is required.',
      statusCode: 400,
    });
  }

  const refreshHash = sha256Hex(body.refresh_token);
  const refreshRef = db.collection('oauthTokens').doc(refreshHash);

  let replayGrantIdToRevoke: string | null = null;
  let existingRefresh: StoredOauthTokenDoc | null = null;

  await db.runTransaction(async tx => {
    const snap = await tx.get(refreshRef);
    if (!snap.exists) {
      throw new OauthProtocolError({
        error: 'invalid_grant',
        errorDescription: 'Invalid refresh token.',
        statusCode: 400,
      });
    }
    const tokenDoc = oauthTokenDocConverter.fromFirestore(
      snap.id,
      snap.data() || {},
    );
    if (tokenDoc.tokenType !== 'refresh' || tokenDoc.clientId !== client.id) {
      throw new OauthProtocolError({
        error: 'invalid_grant',
        errorDescription: 'Invalid refresh token for this client.',
        statusCode: 400,
      });
    }
    if (tokenDoc.revokedAt) {
      throw new OauthProtocolError({
        error: 'invalid_grant',
        errorDescription: 'Refresh token has been revoked.',
        statusCode: 400,
      });
    }
    if (tokenDoc.consumedAt) {
      replayGrantIdToRevoke = tokenDoc.grantId;
      return;
    }
    if (tokenDoc.expiresAtMs <= nowMs) {
      throw new OauthProtocolError({
        error: 'invalid_grant',
        errorDescription: 'Refresh token has expired.',
        statusCode: 400,
      });
    }

    tx.update(
      refreshRef,
      oauthTokenDocConverter.toUpdatePayload(refreshHash, {
        consumedAt: nowIso,
        active: false,
      }),
    );
    existingRefresh = tokenDoc;
  });

  if (replayGrantIdToRevoke) {
    await revokeGrantFamily(db, replayGrantIdToRevoke, nowIso);
    throw new OauthProtocolError({
      error: 'invalid_grant',
      errorDescription:
        'Refresh token replay detected; grant session has been revoked.',
      statusCode: 400,
    });
  }

  if (!existingRefresh) {
    throw new OauthProtocolError({
      error: 'invalid_grant',
      errorDescription: 'Invalid refresh token.',
      statusCode: 400,
    });
  }

  const verifiedRefresh: StoredOauthTokenDoc = existingRefresh;
  const scopes = body.scope
    ? resolveRequestedScopes(body.scope, verifiedRefresh.scopes)
    : verifiedRefresh.scopes;
  await assertPrincipalPermissionsForGrant({
    email: verifiedRefresh.userEmail,
    scopes,
    grantType: 'authorization_code',
    surface: 'token_endpoint',
  });

  const {rawToken: nextAccess, tokenHash: nextAccessHash} =
    generateOpaqueToken('bk_at');
  const {rawToken: nextRefresh, tokenHash: nextRefreshHash} =
    generateOpaqueToken('bk_rt');

  const nextAccessDoc: StoredOauthTokenDoc = {
    id: nextAccessHash,
    tokenType: 'access',
    grantId: verifiedRefresh.grantId,
    grantType: 'authorization_code',
    clientId: client.id,
    userId: verifiedRefresh.userId,
    userEmail: verifiedRefresh.userEmail,
    ...(verifiedRefresh.userName ? {userName: verifiedRefresh.userName} : {}),
    scopes,
    expiresAtMs: nowMs + ACCESS_TOKEN_TTL_MS,
    createdAt: nowIso,
  };

  const nextRefreshDoc: StoredOauthTokenDoc = {
    id: nextRefreshHash,
    tokenType: 'refresh',
    grantId: verifiedRefresh.grantId,
    grantType: 'authorization_code',
    clientId: client.id,
    userId: verifiedRefresh.userId,
    userEmail: verifiedRefresh.userEmail,
    ...(verifiedRefresh.userName ? {userName: verifiedRefresh.userName} : {}),
    scopes,
    expiresAtMs: nowMs + REFRESH_TOKEN_TTL_MS,
    createdAt: nowIso,
  };

  const batch = db.batch();
  batch.set(
    db.collection('oauthTokens').doc(nextAccessHash),
    oauthTokenDocConverter.toFirestoreWrite(nextAccessHash, nextAccessDoc),
  );
  batch.set(
    db.collection('oauthTokens').doc(nextRefreshHash),
    oauthTokenDocConverter.toFirestoreWrite(nextRefreshHash, nextRefreshDoc),
  );
  await batch.commit();
  await touchClientLastUsed(db, client.id, nowIso);

  return {
    access_token: nextAccess,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: nextRefresh,
    scope: scopes.join(' '),
  };
}

/**
 * RFC 7009 Token Revocation Endpoint (`POST /api/oauth/revoke`).
 */
export async function revokeOauthToken(params: {
  authorizationHeader?: string;
  body: unknown;
  nowMs?: number;
}): Promise<void> {
  const parsedBody = oauthRevokeRequestBodySchema.safeParse(params.body);
  if (!parsedBody.success) {
    throw new OauthProtocolError({
      error: 'invalid_request',
      errorDescription:
        parsedBody.error.issues[0]?.message ||
        'Malformed revocation request body.',
      statusCode: 400,
    });
  }

  const body = parsedBody.data;
  const db = getAdminDb();
  const nowIso = new Date(params.nowMs ?? Date.now()).toISOString();

  const client = await authenticateOauthClient(
    db,
    params.authorizationHeader,
    body.client_id,
    body.client_secret,
    {allowPublicClient: true},
  );

  const tokenHash = sha256Hex(body.token);
  const tokenRef = db.collection('oauthTokens').doc(tokenHash);
  const snap = await tokenRef.get();
  if (!snap.exists) {
    return;
  }

  const tokenDoc = oauthTokenDocConverter.fromFirestore(
    snap.id,
    snap.data() || {},
  );
  if (tokenDoc.clientId !== client.id) {
    // Per RFC 7009 §2.2, do not reveal existence of tokens belonging to other clients
    return;
  }

  if (tokenDoc.tokenType === 'refresh') {
    await revokeGrantFamily(db, tokenDoc.grantId, nowIso);
    return;
  }

  if (!tokenDoc.revokedAt) {
    await tokenRef.update(
      oauthTokenDocConverter.toUpdatePayload(tokenHash, {
        revokedAt: nowIso,
        active: false,
      }),
    );
  }
}

/**
 * RFC 6750 Bearer Access Token Verifier for the Public REST API & Remote MCP Server.
 * Strictly requires `bk_at_...` OAuth tokens (rejecting Firebase ID tokens),
 * enforces optional single or any-of required scopes, and re-verifies live principal permissions.
 */
export async function verifyBearerAccessToken(params: {
  authorizationHeader: string | undefined;
  requiredScope?: OauthScope | readonly OauthScope[];
  resourceMetadataUrl?: string;
  defaultScopeChallenge?: string;
  nowMs?: number;
}): Promise<VerifiedOauthAccessContext> {
  const header = (params.authorizationHeader || '').trim();
  if (!header) {
    throw new OauthProtocolError({
      error: 'invalid_token',
      errorDescription: 'Missing Authorization Bearer header.',
      statusCode: 401,
      wwwAuthenticate: buildBearerWwwAuthenticateHeader({
        resourceMetadataUrl: params.resourceMetadataUrl,
        scope: params.defaultScopeChallenge,
      }),
    });
  }

  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match) {
    throw new OauthProtocolError({
      error: 'invalid_request',
      errorDescription:
        'Malformed Authorization header; expected Bearer <access_token>.',
      statusCode: 401,
      wwwAuthenticate: buildBearerWwwAuthenticateHeader({
        error: 'invalid_request',
        description: 'Expected Bearer access token',
        resourceMetadataUrl: params.resourceMetadataUrl,
      }),
    });
  }

  const rawToken = match[1].trim();
  if (!rawToken.startsWith('bk_at_') || rawToken.length > 256) {
    throw new OauthProtocolError({
      error: 'invalid_token',
      errorDescription: 'Invalid OAuth 2.0 Bearer access token.',
      statusCode: 401,
      wwwAuthenticate: buildBearerWwwAuthenticateHeader({
        error: 'invalid_token',
        description: 'Invalid OAuth 2.0 Bearer access token',
        resourceMetadataUrl: params.resourceMetadataUrl,
      }),
    });
  }

  const db = getAdminDb();
  const nowMs = params.nowMs ?? Date.now();
  const tokenHash = sha256Hex(rawToken);
  const tokenSnap = await db.collection('oauthTokens').doc(tokenHash).get();

  if (!tokenSnap.exists) {
    throw new OauthProtocolError({
      error: 'invalid_token',
      errorDescription: 'Unknown or expired OAuth access token.',
      statusCode: 401,
      wwwAuthenticate: buildBearerWwwAuthenticateHeader({
        error: 'invalid_token',
        description: 'Unknown or expired OAuth access token',
        resourceMetadataUrl: params.resourceMetadataUrl,
      }),
    });
  }

  const tokenDoc = oauthTokenDocConverter.fromFirestore(
    tokenSnap.id,
    tokenSnap.data() || {},
  );

  if (
    tokenDoc.tokenType !== 'access' ||
    Boolean(tokenDoc.revokedAt) ||
    tokenDoc.expiresAtMs <= nowMs
  ) {
    throw new OauthProtocolError({
      error: 'invalid_token',
      errorDescription: 'OAuth access token is expired or revoked.',
      statusCode: 401,
      wwwAuthenticate: buildBearerWwwAuthenticateHeader({
        error: 'invalid_token',
        description: 'OAuth access token is expired or revoked',
        resourceMetadataUrl: params.resourceMetadataUrl,
      }),
    });
  }

  if (params.requiredScope !== undefined) {
    const requiredList: readonly OauthScope[] = Array.isArray(
      params.requiredScope,
    )
      ? params.requiredScope
      : [params.requiredScope];
    const satisfied =
      requiredList.length === 1
        ? doesGrantedScopesSatisfy(tokenDoc.scopes, requiredList[0])
        : doesGrantedScopesSatisfyAny(tokenDoc.scopes, requiredList);
    if (!satisfied) {
      const scopeChallenge = requiredList.join(' ');
      throw new OauthProtocolError({
        error: 'insufficient_scope',
        errorDescription:
          requiredList.length === 1
            ? `Missing required OAuth scope '${requiredList[0]}'.`
            : `Missing one of required OAuth scopes: ${requiredList.join(', ')}.`,
        statusCode: 403,
        wwwAuthenticate: buildBearerWwwAuthenticateHeader({
          error: 'insufficient_scope',
          description: `Requires scope ${scopeChallenge}`,
          scope: scopeChallenge,
          resourceMetadataUrl: params.resourceMetadataUrl,
        }),
      });
    }
  }

  const clientSnap = await db
    .collection('oauthClients')
    .doc(tokenDoc.clientId)
    .get();
  if (!clientSnap.exists) {
    throw new OauthProtocolError({
      error: 'invalid_token',
      errorDescription:
        'OAuth client associated with this token no longer exists.',
      statusCode: 401,
      wwwAuthenticate: buildBearerWwwAuthenticateHeader({
        error: 'invalid_token',
        description: 'OAuth client no longer exists',
        resourceMetadataUrl: params.resourceMetadataUrl,
      }),
    });
  }

  const clientDoc = oauthClientDocConverter.fromFirestore(
    clientSnap.id,
    clientSnap.data() || {},
  );
  if (clientDoc.status !== 'active') {
    throw new OauthProtocolError({
      error: 'invalid_token',
      errorDescription: 'OAuth client has been revoked.',
      statusCode: 401,
      wwwAuthenticate: buildBearerWwwAuthenticateHeader({
        error: 'invalid_token',
        description: 'OAuth client has been revoked',
        resourceMetadataUrl: params.resourceMetadataUrl,
      }),
    });
  }

  const perms = await assertPrincipalPermissionsForGrant({
    email: tokenDoc.userEmail,
    scopes: tokenDoc.scopes,
    grantType: tokenDoc.grantType,
    surface: 'bearer',
    resourceMetadataUrl: params.resourceMetadataUrl,
  });

  return {
    user: {
      uid: tokenDoc.userId,
      email: tokenDoc.userEmail,
      ...(tokenDoc.userName
        ? {displayName: tokenDoc.userName, name: tokenDoc.userName}
        : {}),
    },
    client: clientDoc,
    token: tokenDoc,
    hasAiPlan: perms.hasAiPlan,
  };
}
