import * as firestoreAdmin from 'firebase-admin/firestore';
import {
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
  validateIncomingApiData,
} from '../../../schemas/common';
import {
  oauthClientSummarySchema,
  storedOauthAuthCodeDocSchema,
  storedOauthClientDocBaseSchema,
  storedOauthClientDocSchema,
  storedOauthTokenDocSchema,
  type OauthClientSummary,
  type StoredOauthAuthCodeDoc,
  type StoredOauthClientDoc,
  type StoredOauthTokenDoc,
} from '../../../schemas/oauth';
import {normalizeFirestoreTimestamp} from '../book';

function stripUndefinedFields(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) {
      clean[key] = value;
    }
  }
  return clean;
}

function normalizeTimestampField(value: unknown): unknown {
  if (value === undefined || value === null) {
    return undefined;
  }
  return normalizeFirestoreTimestamp(value);
}

export const oauthClientDocConverter = {
  fromFirestore(
    docId: string,
    raw: Record<string, unknown>,
    documentPath = `/oauthClients/${docId}`,
  ): StoredOauthClientDoc {
    const candidate = stripUndefinedFields({
      ...raw,
      id: docId,
      createdAt: normalizeTimestampField(raw.createdAt),
      updatedAt: normalizeTimestampField(raw.updatedAt),
      lastUsedAt: normalizeTimestampField(raw.lastUsedAt),
    });
    return validateFirestoreReadPayload(storedOauthClientDocSchema, candidate, {
      entity: 'StoredOauthClientDoc',
      documentPath,
      operation: 'read',
    });
  },

  toFirestoreWrite(
    docId: string,
    doc: StoredOauthClientDoc,
    operation: 'create' | 'upsert' = 'create',
    documentPath = `/oauthClients/${docId}`,
  ): Record<string, unknown> {
    const payload = stripUndefinedFields({
      ...doc,
      id: docId,
    });
    validateFirestoreWritePayload(storedOauthClientDocSchema, payload, {
      entity: 'StoredOauthClientDoc',
      documentPath,
      operation,
    });
    return payload;
  },

  toUpdatePayload(
    docId: string,
    patch: Partial<StoredOauthClientDoc>,
    documentPath = `/oauthClients/${docId}`,
  ): Record<string, unknown> {
    const payload = stripUndefinedFields({...patch});
    validateFirestoreWritePayload(
      storedOauthClientDocBaseSchema.partial(),
      payload,
      {
        entity: 'StoredOauthClientDoc',
        documentPath,
        operation: 'update',
      },
    );
    return payload;
  },

  toPublicSummary(
    client: StoredOauthClientDoc,
    activeTokenCount: number,
  ): OauthClientSummary {
    const candidate = stripUndefinedFields({
      id: client.id,
      name: client.name,
      description: client.description,
      ownerUid: client.ownerUid,
      ownerEmail: client.ownerEmail,
      ownerName: client.ownerName,
      isPublicClient: client.isPublicClient,
      secretPrefix: client.secretPrefix,
      grantTypes: client.grantTypes,
      redirectUris: client.redirectUris,
      scopes: client.scopes,
      status: client.status,
      activeTokenCount,
      createdAt: client.createdAt,
      updatedAt: client.updatedAt,
      lastUsedAt: client.lastUsedAt,
    });
    return validateIncomingApiData(oauthClientSummarySchema, candidate, {
      entity: 'OauthClientSummary',
      documentPath: `/oauthClients/${client.id}`,
      operation: 'read',
    });
  },
};

function toFirestoreTtlTimestamp(ms: number): unknown {
  const timestampCtor = (
    firestoreAdmin as {Timestamp?: {fromMillis?: (value: number) => unknown}}
  ).Timestamp;
  if (typeof timestampCtor?.fromMillis === 'function') {
    return timestampCtor.fromMillis(ms);
  }
  return new Date(ms).toISOString();
}

export const oauthAuthCodeDocConverter = {
  fromFirestore(
    docId: string,
    raw: Record<string, unknown>,
    documentPath = `/oauthAuthCodes/${docId}`,
  ): StoredOauthAuthCodeDoc {
    const candidate = stripUndefinedFields({
      ...raw,
      id: docId,
      expiresAt: normalizeTimestampField(raw.expiresAt),
      consumedAt: normalizeTimestampField(raw.consumedAt),
      createdAt: normalizeTimestampField(raw.createdAt),
    });
    return validateFirestoreReadPayload(
      storedOauthAuthCodeDocSchema,
      candidate,
      {
        entity: 'StoredOauthAuthCodeDoc',
        documentPath,
        operation: 'read',
      },
    );
  },

  toFirestoreWrite(
    docId: string,
    doc: StoredOauthAuthCodeDoc,
    operation: 'create' | 'upsert' = 'create',
    documentPath = `/oauthAuthCodes/${docId}`,
  ): Record<string, unknown> {
    const ttlMs = doc.expiresAtMs + 24 * 60 * 60 * 1000;
    const payload = stripUndefinedFields({
      ...doc,
      id: docId,
      expiresAt: toFirestoreTtlTimestamp(ttlMs),
    });
    validateFirestoreWritePayload(storedOauthAuthCodeDocSchema, payload, {
      entity: 'StoredOauthAuthCodeDoc',
      documentPath,
      operation,
    });
    return payload;
  },

  toUpdatePayload(
    docId: string,
    patch: Partial<StoredOauthAuthCodeDoc>,
    documentPath = `/oauthAuthCodes/${docId}`,
  ): Record<string, unknown> {
    const payload = stripUndefinedFields({...patch});
    validateFirestoreWritePayload(
      storedOauthAuthCodeDocSchema.partial(),
      payload,
      {
        entity: 'StoredOauthAuthCodeDoc',
        documentPath,
        operation: 'update',
      },
    );
    return payload;
  },
};

export const oauthTokenDocConverter = {
  fromFirestore(
    docId: string,
    raw: Record<string, unknown>,
    documentPath = `/oauthTokens/${docId}`,
  ): StoredOauthTokenDoc {
    const candidate = stripUndefinedFields({
      ...raw,
      id: docId,
      expiresAt: normalizeTimestampField(raw.expiresAt),
      consumedAt: normalizeTimestampField(raw.consumedAt),
      revokedAt: normalizeTimestampField(raw.revokedAt),
      createdAt: normalizeTimestampField(raw.createdAt),
    });
    return validateFirestoreReadPayload(storedOauthTokenDocSchema, candidate, {
      entity: 'StoredOauthTokenDoc',
      documentPath,
      operation: 'read',
    });
  },

  toFirestoreWrite(
    docId: string,
    doc: StoredOauthTokenDoc,
    operation: 'create' | 'upsert' = 'create',
    documentPath = `/oauthTokens/${docId}`,
  ): Record<string, unknown> {
    const ttlMs = doc.expiresAtMs + 7 * 24 * 60 * 60 * 1000;
    const isActive = doc.active ?? (!doc.revokedAt && !doc.consumedAt);
    const payload = stripUndefinedFields({
      ...doc,
      id: docId,
      active: isActive,
      expiresAt: toFirestoreTtlTimestamp(ttlMs),
    });
    validateFirestoreWritePayload(storedOauthTokenDocSchema, payload, {
      entity: 'StoredOauthTokenDoc',
      documentPath,
      operation,
    });
    return payload;
  },

  toUpdatePayload(
    docId: string,
    patch: Partial<StoredOauthTokenDoc>,
    documentPath = `/oauthTokens/${docId}`,
  ): Record<string, unknown> {
    const payload = stripUndefinedFields({...patch});
    validateFirestoreWritePayload(
      storedOauthTokenDocSchema.partial(),
      payload,
      {
        entity: 'StoredOauthTokenDoc',
        documentPath,
        operation: 'update',
      },
    );
    return payload;
  },
};
