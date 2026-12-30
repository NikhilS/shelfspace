import {TRPCError} from '@trpc/server';
import {
  approveOauthAuthorizationInputSchema,
  areAllScopesReadOnlyKnowledge,
  createOauthClientInputSchema,
  doesGrantedScopesSatisfy,
  dynamicClientRegistrationRequestSchema,
  dynamicClientRegistrationResponseSchema,
  getOauthAuthorizeContextInputSchema,
  OAUTH_SCOPE_REGISTRY,
  parseOauthScopeString,
  READ_ONLY_KNOWLEDGE_SCOPES,
  userConnectedGrantSummarySchema,
  type ApproveOauthAuthorizationInput,
  type CreateOauthClientInput,
  type DynamicClientRegistrationResponse,
  type GetOauthAuthorizeContextInput,
  type OauthClientSummary,
  type OauthScope,
  type OauthScopeDescriptor,
  type StoredOauthAuthCodeDoc,
  type StoredOauthClientDoc,
  type UserConnectedGrantSummary,
} from '../../../schemas/oauth';
import {assertSafeDocId} from '../book';
import {getAdminDb} from '../firebaseAdmin';
import type {AuthUser} from '../../auth';
import {
  oauthAuthCodeDocConverter,
  oauthClientDocConverter,
  oauthTokenDocConverter,
} from './oauthConverters';
import {
  generateOauthClientId,
  generateOauthClientSecret,
  generateOpaqueToken,
} from './oauthCrypto';
import {OauthProtocolError} from './oauthErrors';
import {AUTH_CODE_TTL_MS, revokeGrantFamily} from './oauthTokenOperations';

const FIRESTORE_BATCH_CHUNK_SIZE = 400;
const PUBLIC_DCR_OWNER_UID = 'public_dcr';
const PUBLIC_DCR_OWNER_EMAIL = 'dcr@bookish.internal';

export interface CreateOauthClientResult {
  client: OauthClientSummary;
  clientSecret: string;
}

export interface RotateOauthClientSecretResult {
  client: OauthClientSummary;
  clientSecret: string;
}

export interface OauthAuthorizeContextResult {
  client: {
    id: string;
    name: string;
    description?: string;
    ownerEmail: string;
    isPublicClient: boolean;
  };
  requestedScopes: OauthScopeDescriptor[];
  isReadOnly: boolean;
  redirectUri: string;
  state?: string;
}

export interface ApproveOauthAuthorizationResult {
  redirectTo: string;
}

async function countActiveTokensByClient(
  db: FirebaseFirestore.Firestore,
  clientIds: readonly string[],
  nowMs: number,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const uniqueIds = Array.from(new Set(clientIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return counts;
  }

  const tokensCol = db.collection('oauthTokens');
  await Promise.all(
    uniqueIds.map(async clientId => {
      const aggSnap = await tokensCol
        .where('clientId', '==', clientId)
        .where('active', '==', true)
        .where('expiresAtMs', '>', nowMs)
        .count()
        .get();
      counts.set(clientId, aggSnap.data().count);
    }),
  );
  return counts;
}

export async function createOauthClient(
  adminUser: AuthUser,
  rawInput: CreateOauthClientInput,
): Promise<CreateOauthClientResult> {
  const input = createOauthClientInputSchema.parse(rawInput);
  const db = getAdminDb();
  const nowIso = new Date().toISOString();
  const clientId = generateOauthClientId();
  const {rawSecret, secretPrefix, salt, secretHash} =
    await generateOauthClientSecret();

  const uniqueGrants = Array.from(new Set(input.grantTypes));
  const uniqueRedirects = uniqueGrants.includes('authorization_code')
    ? Array.from(new Set(input.redirectUris))
    : [];
  const uniqueScopes = Array.from(new Set(input.scopes));

  const ownerName = adminUser.displayName || adminUser.name;
  const clientDoc: StoredOauthClientDoc = {
    id: clientId,
    name: input.name,
    ...(input.description ? {description: input.description} : {}),
    ownerUid: adminUser.uid,
    ownerEmail: adminUser.email.trim().toLowerCase(),
    ...(ownerName ? {ownerName} : {}),
    clientSecretHash: secretHash,
    clientSecretSalt: salt,
    secretPrefix,
    grantTypes: uniqueGrants,
    redirectUris: uniqueRedirects,
    scopes: uniqueScopes,
    status: 'active',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await db
    .collection('oauthClients')
    .doc(clientId)
    .set(oauthClientDocConverter.toFirestoreWrite(clientId, clientDoc));

  return {
    client: oauthClientDocConverter.toPublicSummary(clientDoc, 0),
    clientSecret: rawSecret,
  };
}

export async function listOauthClients(ownerUid: string): Promise<{
  clients: OauthClientSummary[];
}> {
  const db = getAdminDb();
  const nowMs = Date.now();
  const clientsSnap = await db
    .collection('oauthClients')
    .where('ownerUid', '==', ownerUid)
    .get();

  const ownedClients: StoredOauthClientDoc[] = [];
  for (const doc of clientsSnap.docs) {
    const parsed = oauthClientDocConverter.fromFirestore(doc.id, doc.data());
    if (parsed.ownerUid === ownerUid) {
      ownedClients.push(parsed);
    }
  }

  const activeCounts = await countActiveTokensByClient(
    db,
    ownedClients.map(c => c.id),
    nowMs,
  );
  const clients = ownedClients.map(parsed =>
    oauthClientDocConverter.toPublicSummary(
      parsed,
      activeCounts.get(parsed.id) ?? 0,
    ),
  );

  clients.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {clients};
}

function assertOauthClientOwnership(
  client: StoredOauthClientDoc,
  callerUid: string,
): void {
  if (!callerUid || client.ownerUid !== callerUid) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message:
        'You do not have permission to manage or authorize this OAuth client.',
    });
  }
}

export async function rotateOauthClientSecret(
  rawClientId: string,
  callerUid: string,
): Promise<RotateOauthClientSecretResult> {
  const clientId = assertSafeDocId(rawClientId, 'clientId');
  const db = getAdminDb();
  const ref = db.collection('oauthClients').doc(clientId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'OAuth client not found.',
    });
  }

  const existing = oauthClientDocConverter.fromFirestore(
    snap.id,
    snap.data() || {},
  );
  assertOauthClientOwnership(existing, callerUid);
  const {rawSecret, secretPrefix, salt, secretHash} =
    await generateOauthClientSecret();
  const nowIso = new Date().toISOString();

  await ref.update(
    oauthClientDocConverter.toUpdatePayload(clientId, {
      clientSecretHash: secretHash,
      clientSecretSalt: salt,
      secretPrefix,
      status: 'active',
      updatedAt: nowIso,
    }),
  );

  const updated: StoredOauthClientDoc = {
    ...existing,
    clientSecretHash: secretHash,
    clientSecretSalt: salt,
    secretPrefix,
    status: 'active',
    updatedAt: nowIso,
  };

  const activeCounts = await countActiveTokensByClient(
    db,
    [clientId],
    Date.now(),
  );
  return {
    client: oauthClientDocConverter.toPublicSummary(
      updated,
      activeCounts.get(clientId) ?? 0,
    ),
    clientSecret: rawSecret,
  };
}

export async function revokeOauthClientTokens(
  rawClientId: string,
  callerUid: string,
): Promise<{revokedCount: number}> {
  const clientId = assertSafeDocId(rawClientId, 'clientId');
  const db = getAdminDb();
  const clientSnap = await db.collection('oauthClients').doc(clientId).get();
  if (!clientSnap.exists) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'OAuth client not found.',
    });
  }
  const existing = oauthClientDocConverter.fromFirestore(
    clientSnap.id,
    clientSnap.data() || {},
  );
  assertOauthClientOwnership(existing, callerUid);

  const tokensSnap = await db
    .collection('oauthTokens')
    .where('clientId', '==', clientId)
    .get();
  const nowIso = new Date().toISOString();
  const refsToRevoke: FirebaseFirestore.DocumentReference[] = [];

  for (const doc of tokensSnap.docs) {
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

  return {revokedCount: refsToRevoke.length};
}

export async function deleteOauthClient(
  rawClientId: string,
  callerUid: string,
): Promise<{deleted: true}> {
  const clientId = assertSafeDocId(rawClientId, 'clientId');
  const db = getAdminDb();
  const clientRef = db.collection('oauthClients').doc(clientId);
  const clientSnap = await clientRef.get();
  if (!clientSnap.exists) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'OAuth client not found.',
    });
  }
  const existing = oauthClientDocConverter.fromFirestore(
    clientSnap.id,
    clientSnap.data() || {},
  );
  assertOauthClientOwnership(existing, callerUid);

  const [tokensSnap, codesSnap] = await Promise.all([
    db.collection('oauthTokens').where('clientId', '==', clientId).get(),
    db.collection('oauthAuthCodes').where('clientId', '==', clientId).get(),
  ]);

  const refsToDelete: FirebaseFirestore.DocumentReference[] = [
    ...tokensSnap.docs.map(d => d.ref),
    ...codesSnap.docs.map(d => d.ref),
    clientRef,
  ];

  for (let i = 0; i < refsToDelete.length; i += FIRESTORE_BATCH_CHUNK_SIZE) {
    const batch = db.batch();
    const slice = refsToDelete.slice(i, i + FIRESTORE_BATCH_CHUNK_SIZE);
    for (const ref of slice) {
      batch.delete(ref);
    }
    await batch.commit();
  }

  return {deleted: true};
}

/**
 * RFC 7591 Dynamic Client Registration for public PKCE-only MCP/agent clients.
 * Strictly restricted to `token_endpoint_auth_method: "none"`, `authorization_code`
 * (plus optional `refresh_token`), and read-only knowledge scopes.
 */
export async function registerDynamicPublicOauthClient(
  rawInput: unknown,
  nowMs = Date.now(),
): Promise<DynamicClientRegistrationResponse> {
  const parsed = dynamicClientRegistrationRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new OauthProtocolError({
      error: 'invalid_client_metadata',
      errorDescription:
        parsed.error.issues[0]?.message ||
        'Invalid RFC 7591 dynamic client registration metadata.',
      statusCode: 400,
    });
  }

  const data = parsed.data;
  const uniqueGrantTypes = Array.from(new Set(data.grant_types));
  if (!uniqueGrantTypes.includes('authorization_code')) {
    throw new OauthProtocolError({
      error: 'invalid_client_metadata',
      errorDescription:
        'Dynamic clients must include authorization_code in grant_types.',
      statusCode: 400,
    });
  }

  let requestedScopes: OauthScope[];
  try {
    requestedScopes = parseOauthScopeString(
      data.scope,
      READ_ONLY_KNOWLEDGE_SCOPES,
    );
  } catch (err) {
    throw new OauthProtocolError({
      error: 'invalid_scope',
      errorDescription:
        err instanceof Error ? err.message : 'Unsupported OAuth scope.',
      statusCode: 400,
    });
  }

  if (!areAllScopesReadOnlyKnowledge(requestedScopes)) {
    throw new OauthProtocolError({
      error: 'invalid_scope',
      errorDescription:
        'Dynamic client registration is restricted to read-only knowledge scopes (libraries:read, reading:read).',
      statusCode: 400,
    });
  }

  const uniqueRedirects = Array.from(new Set(data.redirect_uris));
  const db = getAdminDb();
  const nowIso = new Date(nowMs).toISOString();
  const clientId = generateOauthClientId();

  const clientDoc: StoredOauthClientDoc = {
    id: clientId,
    name: data.client_name,
    ownerUid: PUBLIC_DCR_OWNER_UID,
    ownerEmail: PUBLIC_DCR_OWNER_EMAIL,
    isPublicClient: true,
    grantTypes: ['authorization_code'],
    redirectUris: uniqueRedirects,
    scopes: requestedScopes,
    status: 'active',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await db
    .collection('oauthClients')
    .doc(clientId)
    .set(oauthClientDocConverter.toFirestoreWrite(clientId, clientDoc));

  return dynamicClientRegistrationResponseSchema.parse({
    client_id: clientId,
    client_id_issued_at: Math.floor(nowMs / 1000),
    client_name: data.client_name,
    redirect_uris: uniqueRedirects,
    grant_types: uniqueGrantTypes,
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope: requestedScopes.join(' '),
  });
}

export async function listUserConnectedGrants(
  userId: string,
  nowMs = Date.now(),
): Promise<{grants: UserConnectedGrantSummary[]}> {
  const safeUserId = assertSafeDocId(userId, 'userId');
  const db = getAdminDb();
  const tokensSnap = await db
    .collection('oauthTokens')
    .where('userId', '==', safeUserId)
    .get();

  const byGrantId = new Map<
    string,
    {
      grantId: string;
      clientId: string;
      scopes: Set<OauthScope>;
      createdAt: string;
      expiresAtMs: number;
    }
  >();

  for (const doc of tokensSnap.docs) {
    const token = oauthTokenDocConverter.fromFirestore(doc.id, doc.data());
    if (token.revokedAt || token.consumedAt || token.expiresAtMs <= nowMs) {
      continue;
    }
    const existing = byGrantId.get(token.grantId);
    if (!existing) {
      byGrantId.set(token.grantId, {
        grantId: token.grantId,
        clientId: token.clientId,
        scopes: new Set(token.scopes),
        createdAt: token.createdAt,
        expiresAtMs: token.expiresAtMs,
      });
    } else {
      for (const s of token.scopes) {
        existing.scopes.add(s);
      }
      if (token.createdAt < existing.createdAt) {
        existing.createdAt = token.createdAt;
      }
      if (token.expiresAtMs > existing.expiresAtMs) {
        existing.expiresAtMs = token.expiresAtMs;
      }
    }
  }

  if (byGrantId.size === 0) {
    return {grants: []};
  }

  const uniqueClientIds = Array.from(
    new Set(Array.from(byGrantId.values()).map(g => g.clientId)),
  );
  const clientMetaMap = new Map<
    string,
    {name: string; isPublicClient: boolean}
  >();

  await Promise.all(
    uniqueClientIds.map(async clientId => {
      const snap = await db.collection('oauthClients').doc(clientId).get();
      if (!snap.exists) {
        clientMetaMap.set(clientId, {
          name: 'Connected Application',
          isPublicClient: false,
        });
        return;
      }
      const client = oauthClientDocConverter.fromFirestore(
        snap.id,
        snap.data() || {},
      );
      clientMetaMap.set(clientId, {
        name: client.name,
        isPublicClient: Boolean(client.isPublicClient),
      });
    }),
  );

  const grants: UserConnectedGrantSummary[] = Array.from(
    byGrantId.values(),
  ).map(entry => {
    const meta = clientMetaMap.get(entry.clientId) ?? {
      name: 'Connected Application',
      isPublicClient: false,
    };
    return userConnectedGrantSummarySchema.parse({
      grantId: entry.grantId,
      clientId: entry.clientId,
      clientName: meta.name,
      isPublicClient: meta.isPublicClient,
      scopes: Array.from(entry.scopes),
      createdAt: entry.createdAt,
      expiresAtMs: entry.expiresAtMs,
    });
  });

  grants.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {grants};
}

export async function revokeUserConnectedGrant(
  userId: string,
  rawGrantId: string,
  nowIso = new Date().toISOString(),
): Promise<{grantId: string; revokedCount: number}> {
  const safeUserId = assertSafeDocId(userId, 'userId');
  const grantId = assertSafeDocId(rawGrantId, 'grantId');
  const db = getAdminDb();

  const snap = await db
    .collection('oauthTokens')
    .where('grantId', '==', grantId)
    .get();
  if (snap.empty) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Connected application session not found.',
    });
  }

  const belongsToUser = snap.docs.every(doc => {
    const token = oauthTokenDocConverter.fromFirestore(doc.id, doc.data());
    return token.userId === safeUserId;
  });
  if (!belongsToUser) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Connected application session not found.',
    });
  }

  const revokedCount = await revokeGrantFamily(db, grantId, nowIso);
  return {grantId, revokedCount};
}

export async function getOauthAuthorizeContext(
  rawInput: GetOauthAuthorizeContextInput,
  callerUid: string,
  callerIsAdmin = true,
): Promise<OauthAuthorizeContextResult> {
  const input = getOauthAuthorizeContextInputSchema.parse(rawInput);
  const db = getAdminDb();
  const snap = await db.collection('oauthClients').doc(input.clientId).get();
  if (!snap.exists) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'OAuth application is not registered.',
    });
  }

  const client = oauthClientDocConverter.fromFirestore(
    snap.id,
    snap.data() || {},
  );
  if (client.status !== 'active') {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'This OAuth application has been revoked.',
    });
  }
  if (!client.grantTypes.includes('authorization_code')) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message:
        'This OAuth application does not have Authorization Code flow enabled.',
    });
  }
  if (!client.redirectUris.includes(input.redirectUri)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message:
        'The requested redirect_uri does not match any registered Redirect URI for this application.',
    });
  }

  const defaultScopes: readonly OauthScope[] = client.isPublicClient
    ? client.scopes
    : areAllScopesReadOnlyKnowledge(client.scopes)
      ? client.scopes
      : ['staging:write'];

  let parsedScopes: OauthScope[];
  try {
    parsedScopes = parseOauthScopeString(input.scope, defaultScopes);
  } catch (err) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message:
        err instanceof Error
          ? err.message
          : 'Unsupported OAuth scope requested.',
    });
  }

  for (const s of parsedScopes) {
    if (!doesGrantedScopesSatisfy(client.scopes, s)) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `Scope '${s}' is not permitted for this OAuth application.`,
      });
    }
  }

  const isReadOnly = areAllScopesReadOnlyKnowledge(parsedScopes);
  if (!isReadOnly) {
    if (!callerIsAdmin) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message:
          'Administrator permissions are required to authorize staging scopes.',
      });
    }
    assertOauthClientOwnership(client, callerUid);
  }

  return {
    client: {
      id: client.id,
      name: client.name,
      ...(client.description ? {description: client.description} : {}),
      ownerEmail: client.ownerEmail,
      isPublicClient: Boolean(client.isPublicClient),
    },
    requestedScopes: parsedScopes.map(s => OAUTH_SCOPE_REGISTRY[s]),
    isReadOnly,
    redirectUri: input.redirectUri,
    ...(input.state ? {state: input.state} : {}),
  };
}

export async function approveOauthAuthorization(
  user: AuthUser,
  rawInput: ApproveOauthAuthorizationInput,
  nowMs = Date.now(),
  callerIsAdmin = true,
): Promise<ApproveOauthAuthorizationResult> {
  const input = approveOauthAuthorizationInputSchema.parse(rawInput);
  const context = await getOauthAuthorizeContext(
    input,
    user.uid,
    callerIsAdmin,
  );
  const db = getAdminDb();
  const nowIso = new Date(nowMs).toISOString();
  const {rawToken: rawCode, tokenHash: codeHash} =
    generateOpaqueToken('bk_code');

  const userName = user.displayName || user.name;
  const authCodeDoc: StoredOauthAuthCodeDoc = {
    id: codeHash,
    clientId: context.client.id,
    userId: user.uid,
    userEmail: user.email.trim().toLowerCase(),
    ...(userName ? {userName} : {}),
    redirectUri: context.redirectUri,
    scopes: context.requestedScopes.map(s => s.scope),
    codeChallenge: input.codeChallenge,
    codeChallengeMethod: 'S256',
    expiresAtMs: nowMs + AUTH_CODE_TTL_MS,
    createdAt: nowIso,
  };

  await db
    .collection('oauthAuthCodes')
    .doc(codeHash)
    .set(oauthAuthCodeDocConverter.toFirestoreWrite(codeHash, authCodeDoc));

  const callbackUrl = new URL(context.redirectUri);
  callbackUrl.searchParams.set('code', rawCode);
  if (input.state) {
    callbackUrl.searchParams.set('state', input.state);
  }

  return {
    redirectTo: callbackUrl.toString(),
  };
}
