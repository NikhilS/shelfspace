import {TRPCError} from '@trpc/server';
import {
  approveOauthAuthorizationInputSchema,
  createOauthClientInputSchema,
  doesGrantedScopesSatisfy,
  getOauthAuthorizeContextInputSchema,
  OAUTH_SCOPE_REGISTRY,
  parseOauthScopeString,
  type ApproveOauthAuthorizationInput,
  type CreateOauthClientInput,
  type GetOauthAuthorizeContextInput,
  type OauthClientSummary,
  type OauthScopeDescriptor,
  type StoredOauthAuthCodeDoc,
  type StoredOauthClientDoc,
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
import {AUTH_CODE_TTL_MS} from './oauthTokenOperations';

const FIRESTORE_BATCH_CHUNK_SIZE = 400;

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
  };
  requestedScopes: OauthScopeDescriptor[];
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
    scopes: ['staging:read', 'staging:write'],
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

export async function getOauthAuthorizeContext(
  rawInput: GetOauthAuthorizeContextInput,
  callerUid: string,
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
  assertOauthClientOwnership(client, callerUid);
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

  let parsedScopes;
  try {
    parsedScopes = parseOauthScopeString(input.scope);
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

  return {
    client: {
      id: client.id,
      name: client.name,
      ...(client.description ? {description: client.description} : {}),
      ownerEmail: client.ownerEmail,
    },
    requestedScopes: parsedScopes.map(s => OAUTH_SCOPE_REGISTRY[s]),
    redirectUri: input.redirectUri,
    ...(input.state ? {state: input.state} : {}),
  };
}

export async function approveOauthAuthorization(
  adminUser: AuthUser,
  rawInput: ApproveOauthAuthorizationInput,
  nowMs = Date.now(),
): Promise<ApproveOauthAuthorizationResult> {
  const input = approveOauthAuthorizationInputSchema.parse(rawInput);
  const context = await getOauthAuthorizeContext(input, adminUser.uid);
  const db = getAdminDb();
  const nowIso = new Date(nowMs).toISOString();
  const {rawToken: rawCode, tokenHash: codeHash} =
    generateOpaqueToken('bk_code');

  const userName = adminUser.displayName || adminUser.name;
  const authCodeDoc: StoredOauthAuthCodeDoc = {
    id: codeHash,
    clientId: context.client.id,
    userId: adminUser.uid,
    userEmail: adminUser.email.trim().toLowerCase(),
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
