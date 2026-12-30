import {z} from 'zod';
import {aipPageTokenSchema, aipRequestIdSchema} from './aip';
import {hasControlCharacters, safeEmailSchema, safeIdSchema} from './common';
import {stageBookInputItemSchema, storedStagedBookDocSchema} from './staging';

export const OAUTH_SCOPES = [
  'libraries:read',
  'reading:read',
  'staging:read',
  'staging:write',
] as const;

export const oauthScopeEnum = z.enum(OAUTH_SCOPES);
export type OauthScope = z.infer<typeof oauthScopeEnum>;

export const READ_ONLY_KNOWLEDGE_SCOPES: readonly OauthScope[] = [
  'libraries:read',
  'reading:read',
];

export interface OauthScopeDescriptor {
  scope: OauthScope;
  title: string;
  description: string;
  readOnly?: boolean;
}

export const OAUTH_SCOPE_REGISTRY: Record<OauthScope, OauthScopeDescriptor> = {
  'libraries:read': {
    scope: 'libraries:read',
    title: 'Read Owned Libraries & Books',
    description:
      'Read books, metadata, and synopses in non-virtual libraries you own or can edit (excludes viewer-only shelves and collaborator details).',
    readOnly: true,
  },
  'reading:read': {
    scope: 'reading:read',
    title: 'Read Personal Reading History, Reviews & Taste Profile',
    description:
      'Read your reading statuses, star ratings, reading dates, personal written notes/reviews, taste profile, and thematic reading clusters.',
    readOnly: true,
  },
  'staging:read': {
    scope: 'staging:read',
    title: 'Inspect Editable Libraries & Staged Book Queue',
    description:
      'Read slim summaries of non-virtual editable libraries and inspect draft books in their Staging Queues.',
    readOnly: true,
  },
  'staging:write': {
    scope: 'staging:write',
    title: 'Discover Editable Libraries & Stage Draft Books',
    description:
      'Includes staging:read plus adding draft books into editable library Staging Queues.',
    readOnly: false,
  },
};

export function isReadOnlyKnowledgeScope(scope: string): boolean {
  return scope === 'libraries:read' || scope === 'reading:read';
}

export function areAllScopesReadOnlyKnowledge(
  scopes: readonly string[],
): boolean {
  return scopes.length > 0 && scopes.every(isReadOnlyKnowledgeScope);
}

/**
 * Evaluates whether a token's granted scopes satisfy a required scope
 * (`staging:write` automatically implies `staging:read`).
 */
export function doesGrantedScopesSatisfy(
  grantedScopes: readonly string[],
  requiredScope: OauthScope,
): boolean {
  if (grantedScopes.includes(requiredScope)) {
    return true;
  }
  if (
    requiredScope === 'staging:read' &&
    grantedScopes.includes('staging:write')
  ) {
    return true;
  }
  return false;
}

/**
 * Evaluates whether a token's granted scopes satisfy at least one of `requiredScopes`.
 */
export function doesGrantedScopesSatisfyAny(
  grantedScopes: readonly string[],
  requiredScopes: readonly OauthScope[],
): boolean {
  return requiredScopes.some(req =>
    doesGrantedScopesSatisfy(grantedScopes, req),
  );
}

export const oauthGrantTypeEnum = z.enum([
  'authorization_code',
  'client_credentials',
]);
export type OauthGrantType = z.infer<typeof oauthGrantTypeEnum>;

export const oauthTokenEndpointGrantTypeEnum = z.enum([
  'authorization_code',
  'client_credentials',
  'refresh_token',
]);
export type OauthTokenEndpointGrantType = z.infer<
  typeof oauthTokenEndpointGrantTypeEnum
>;

export const oauthClientStatusEnum = z.enum(['active', 'revoked']);
export type OauthClientStatus = z.infer<typeof oauthClientStatusEnum>;

export const oauthTokenTypeEnum = z.enum(['access', 'refresh']);
export type OauthTokenType = z.infer<typeof oauthTokenTypeEnum>;

/**
 * Validates OAuth 2.0 redirect URIs per RFC 6749 §3.1.2 & RFC 8252:
 * - Requires HTTPS, except HTTP loopback (`localhost`, `127.0.0.1`, `[::1]`) for local scripts/CLIs.
 * - Forbids URL fragments (`#...`), embedded credentials, and control characters.
 */
export function isSafeOauthRedirectUri(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || hasControlCharacters(trimmed) || trimmed.includes('#')) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.hash !== ''
    ) {
      return false;
    }
    if (parsed.protocol === 'https:') {
      return Boolean(parsed.hostname);
    }
    if (parsed.protocol === 'http:') {
      const host = parsed.hostname.toLowerCase();
      return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    }
    return false;
  } catch {
    return false;
  }
}

export const oauthRedirectUriSchema = z
  .string()
  .trim()
  .min(8, 'Redirect URI is too short')
  .max(2048, 'Redirect URI exceeds maximum length of 2048 characters')
  .refine(isSafeOauthRedirectUri, {
    message:
      'Redirect URI must use HTTPS (or HTTP localhost loopback) without fragments or embedded credentials',
  });

export const sha256HexSchema = z
  .string()
  .regex(
    /^[a-f0-9]{64}$/,
    'Expected 64-character lowercase hex SHA-256 digest',
  );

export const scryptHexSchema = z
  .string()
  .regex(
    /^[a-f0-9]{128}$/,
    'Expected 128-character lowercase hex scrypt digest',
  );

export const saltHexSchema = z
  .string()
  .regex(/^[a-f0-9]{32,64}$/, 'Expected lowercase hex cryptographic salt');

export const pkceCodeChallengeSchema = z
  .string()
  .trim()
  .min(43, 'PKCE code_challenge must be at least 43 characters')
  .max(128, 'PKCE code_challenge must not exceed 128 characters')
  .regex(
    /^[A-Za-z0-9_-]+$/,
    'PKCE code_challenge must be unpadded base64url characters',
  );

export const pkceCodeVerifierSchema = z
  .string()
  .trim()
  .min(43, 'PKCE code_verifier must be at least 43 characters')
  .max(128, 'PKCE code_verifier must not exceed 128 characters')
  .regex(
    /^[A-Za-z0-9._~-]+$/,
    'PKCE code_verifier contains invalid characters (RFC 7636 §4.1)',
  );

/**
 * Parses a space-delimited OAuth 2.0 `scope` parameter and validates every requested
 * scope against `OAUTH_SCOPES`. Defaults to `['staging:write']` when omitted/blank.
 */
export function parseOauthScopeString(
  rawScope: string | undefined | null,
  defaultScopes: readonly OauthScope[] = ['staging:write'],
): OauthScope[] {
  const trimmed = (rawScope ?? '').trim();
  if (!trimmed) {
    return [...defaultScopes];
  }
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const unique: OauthScope[] = [];
  for (const token of tokens) {
    const parsed = oauthScopeEnum.safeParse(token);
    if (!parsed.success) {
      throw new Error(`Unsupported OAuth scope: ${token}`);
    }
    if (!unique.includes(parsed.data)) {
      unique.push(parsed.data);
    }
  }
  return unique.length > 0 ? unique : [...defaultScopes];
}

/**
 * Stored Firestore document schema for `/oauthClients/{clientId}`.
 * Confidential clients store only `scrypt` hash + random salt + display prefix.
 * Public PKCE clients (RFC 7591 DCR) set `isPublicClient: true` and omit secrets.
 */
export const storedOauthClientDocBaseSchema = z
  .object({
    id: safeIdSchema,
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).optional(),
    ownerUid: safeIdSchema,
    ownerEmail: safeEmailSchema,
    ownerName: z.string().max(200).optional(),
    isPublicClient: z.boolean().optional(),
    clientSecretHash: scryptHexSchema.optional(),
    clientSecretSalt: saltHexSchema.optional(),
    secretPrefix: z.string().min(6).max(24).optional(),
    grantTypes: z.array(oauthGrantTypeEnum).min(1).max(2),
    redirectUris: z.array(oauthRedirectUriSchema).max(20),
    scopes: z.array(oauthScopeEnum).min(1).max(10),
    status: oauthClientStatusEnum,
    createdAt: z.string().max(100),
    updatedAt: z.string().max(100),
    lastUsedAt: z.string().max(100).optional(),
  })
  .strict();

export const storedOauthClientDocSchema = storedOauthClientDocBaseSchema.refine(
  doc =>
    doc.isPublicClient === true ||
    Boolean(doc.clientSecretHash && doc.clientSecretSalt && doc.secretPrefix),
  {
    message:
      'Confidential OAuth clients require clientSecretHash, clientSecretSalt, and secretPrefix',
  },
);

export type StoredOauthClientDoc = z.infer<typeof storedOauthClientDocSchema>;

/**
 * Stored Firestore document schema for `/oauthAuthCodes/{codeHash}`.
 * Single-use, short-lived (5 minute) authorization codes bound to PKCE `S256`.
 */
export const storedOauthAuthCodeDocSchema = z
  .object({
    id: sha256HexSchema,
    clientId: safeIdSchema,
    userId: safeIdSchema,
    userEmail: safeEmailSchema,
    userName: z.string().max(200).optional(),
    redirectUri: oauthRedirectUriSchema,
    scopes: z.array(oauthScopeEnum).min(1).max(10),
    codeChallenge: pkceCodeChallengeSchema,
    codeChallengeMethod: z.literal('S256'),
    expiresAtMs: z.number().int().positive(),
    expiresAt: z.string().max(100).optional(),
    consumedAt: z.string().max(100).optional(),
    createdAt: z.string().max(100),
  })
  .strict();

export type StoredOauthAuthCodeDoc = z.infer<
  typeof storedOauthAuthCodeDocSchema
>;

/**
 * Stored Firestore document schema for `/oauthTokens/{tokenHash}`.
 * Keyed by SHA-256 hex digest of high-entropy opaque access (`bk_at_...`) or refresh (`bk_rt_...`) tokens.
 */
export const storedOauthTokenDocSchema = z
  .object({
    id: sha256HexSchema,
    tokenType: oauthTokenTypeEnum,
    grantId: safeIdSchema,
    grantType: oauthGrantTypeEnum,
    clientId: safeIdSchema,
    userId: safeIdSchema,
    userEmail: safeEmailSchema,
    userName: z.string().max(200).optional(),
    scopes: z.array(oauthScopeEnum).min(1).max(10),
    active: z.boolean().optional(),
    expiresAtMs: z.number().int().positive(),
    expiresAt: z.string().max(100).optional(),
    consumedAt: z.string().max(100).optional(),
    revokedAt: z.string().max(100).optional(),
    createdAt: z.string().max(100),
  })
  .strict();

export type StoredOauthTokenDoc = z.infer<typeof storedOauthTokenDocSchema>;

/**
 * Sanitized OAuth client DTO returned to Admin UI (never exposes `clientSecretHash` or `clientSecretSalt`).
 */
export const oauthClientSummarySchema = z
  .object({
    id: safeIdSchema,
    name: z.string().min(1).max(120),
    description: z.string().max(500).optional(),
    ownerUid: safeIdSchema,
    ownerEmail: safeEmailSchema,
    ownerName: z.string().max(200).optional(),
    isPublicClient: z.boolean().optional(),
    secretPrefix: z.string().min(6).max(24).optional(),
    grantTypes: z.array(oauthGrantTypeEnum).min(1).max(2),
    redirectUris: z.array(oauthRedirectUriSchema).max(20),
    scopes: z.array(oauthScopeEnum).min(1).max(10),
    status: oauthClientStatusEnum,
    activeTokenCount: z.number().int().min(0),
    createdAt: z.string().max(100),
    updatedAt: z.string().max(100),
    lastUsedAt: z.string().max(100).optional(),
  })
  .strict();

export type OauthClientSummary = z.infer<typeof oauthClientSummarySchema>;

export const userConnectedGrantSummarySchema = z
  .object({
    grantId: safeIdSchema,
    clientId: safeIdSchema,
    clientName: z.string().min(1).max(120),
    isPublicClient: z.boolean(),
    scopes: z.array(oauthScopeEnum).min(1).max(10),
    createdAt: z.string().max(100),
    expiresAtMs: z.number().int().positive(),
  })
  .strict();

export type UserConnectedGrantSummary = z.infer<
  typeof userConnectedGrantSummarySchema
>;

export const revokeUserGrantInputSchema = z
  .object({
    grantId: safeIdSchema,
  })
  .strict();

export const createOauthClientInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Application name is required').max(120),
    description: z.string().trim().max(500).optional(),
    grantTypes: z
      .array(oauthGrantTypeEnum)
      .min(1, 'Select at least one OAuth 2.0 grant flow')
      .max(2),
    redirectUris: z
      .array(oauthRedirectUriSchema)
      .max(20)
      .optional()
      .default([]),
    scopes: z
      .array(oauthScopeEnum)
      .min(1)
      .max(10)
      .optional()
      .default(['staging:read', 'staging:write']),
  })
  .strict()
  .refine(
    data =>
      !data.grantTypes.includes('authorization_code') ||
      data.redirectUris.length > 0,
    {
      message:
        'At least one Redirect URI is required when Authorization Code flow is enabled',
      path: ['redirectUris'],
    },
  );

export type CreateOauthClientInput = z.input<
  typeof createOauthClientInputSchema
>;

/**
 * RFC 7591 Dynamic Client Registration request for public PKCE-only MCP/agent clients.
 * Restricted strictly to `token_endpoint_auth_method: "none"`, `authorization_code` +
 * optional `refresh_token`, and read-only knowledge scopes (`libraries:read`, `reading:read`).
 */
export const dynamicClientRegistrationRequestSchema = z
  .object({
    client_name: z.string().trim().min(1).max(120),
    redirect_uris: z.array(oauthRedirectUriSchema).min(1).max(10),
    grant_types: z
      .array(z.enum(['authorization_code', 'refresh_token']))
      .min(1)
      .max(2)
      .optional()
      .default(['authorization_code', 'refresh_token']),
    response_types: z
      .array(z.literal('code'))
      .min(1)
      .max(1)
      .optional()
      .default(['code']),
    token_endpoint_auth_method: z.literal('none').optional().default('none'),
    scope: z.string().trim().max(256).optional(),
  })
  .strict();

export type DynamicClientRegistrationRequest = z.input<
  typeof dynamicClientRegistrationRequestSchema
>;

export const dynamicClientRegistrationResponseSchema = z
  .object({
    client_id: safeIdSchema,
    client_id_issued_at: z.number().int().positive(),
    client_name: z.string().min(1).max(120),
    redirect_uris: z.array(oauthRedirectUriSchema).min(1).max(10),
    grant_types: z.array(z.enum(['authorization_code', 'refresh_token'])),
    response_types: z.array(z.literal('code')),
    token_endpoint_auth_method: z.literal('none'),
    scope: z.string().min(1).max(256),
  })
  .strict();

export type DynamicClientRegistrationResponse = z.infer<
  typeof dynamicClientRegistrationResponseSchema
>;

export const rotateOauthClientSecretInputSchema = z
  .object({
    clientId: safeIdSchema,
  })
  .strict();

export const revokeOauthClientTokensInputSchema = z
  .object({
    clientId: safeIdSchema,
  })
  .strict();

export const deleteOauthClientInputSchema = z
  .object({
    clientId: safeIdSchema,
  })
  .strict();

export const getOauthAuthorizeContextInputSchema = z
  .object({
    clientId: safeIdSchema,
    redirectUri: oauthRedirectUriSchema,
    responseType: z.literal('code'),
    scope: z.string().trim().max(256).optional(),
    state: z.string().max(512).optional(),
    codeChallenge: pkceCodeChallengeSchema,
    codeChallengeMethod: z.literal('S256'),
  })
  .strict();

export type GetOauthAuthorizeContextInput = z.input<
  typeof getOauthAuthorizeContextInputSchema
>;

export const approveOauthAuthorizationInputSchema =
  getOauthAuthorizeContextInputSchema;

export type ApproveOauthAuthorizationInput = z.input<
  typeof approveOauthAuthorizationInputSchema
>;

/**
 * Form/JSON body schema for `POST /api/oauth/token` (RFC 6749 + RFC 7636).
 * Client credentials may be provided either via HTTP Basic `Authorization` header
 * or in `client_id` / `client_secret` body fields.
 */
export const oauthTokenRequestBodySchema = z
  .object({
    grant_type: oauthTokenEndpointGrantTypeEnum,
    client_id: z.string().trim().max(128).optional(),
    client_secret: z.string().trim().max(256).optional(),
    code: z.string().trim().max(256).optional(),
    redirect_uri: z.string().trim().max(2048).optional(),
    code_verifier: z.string().trim().max(256).optional(),
    refresh_token: z.string().trim().max(256).optional(),
    scope: z.string().trim().max(256).optional(),
  })
  .strict();

export type OauthTokenRequestBody = z.infer<typeof oauthTokenRequestBodySchema>;

export const oauthRevokeRequestBodySchema = z
  .object({
    token: z.string().trim().min(1).max(256),
    token_type_hint: z.enum(['access_token', 'refresh_token']).optional(),
    client_id: z.string().trim().max(128).optional(),
    client_secret: z.string().trim().max(256).optional(),
  })
  .strict();

export type OauthRevokeRequestBody = z.infer<
  typeof oauthRevokeRequestBodySchema
>;

/**
 * Public REST API v1 (Google AIP-121..233) request & response contracts.
 * Every returned resource includes its canonical AIP-122 relative resource `name`
 * (`"libraries/{libraryId}"` or `"libraries/{libraryId}/stagedBooks/{stagedBookId}"`).
 */
export const publicCreateStagedBookRequestSchema = z
  .object({
    book: stageBookInputItemSchema,
    sourceLabel: z.string().trim().max(300).optional(),
    autoEnrich: z.boolean().optional().default(true),
    requestId: aipRequestIdSchema.optional(),
  })
  .strict();

export type PublicCreateStagedBookRequest = z.input<
  typeof publicCreateStagedBookRequestSchema
>;

export const publicBatchCreateStagedBooksRequestSchema = z
  .object({
    books: z
      .array(stageBookInputItemSchema)
      .min(1, 'At least one book is required')
      .max(50, 'Maximum 50 books per public API request'),
    sourceLabel: z.string().trim().max(300).optional(),
    autoEnrich: z.boolean().optional().default(true),
    requestId: aipRequestIdSchema.optional(),
  })
  .strict();

export type PublicBatchCreateStagedBooksRequest = z.input<
  typeof publicBatchCreateStagedBooksRequestSchema
>;

export const publicStagedBookResourceSchema = z
  .object({
    name: z
      .string()
      .regex(
        /^libraries\/[a-zA-Z0-9_-]+\/stagedBooks\/[a-zA-Z0-9_-]+$/,
        'Expected AIP-122 resource name libraries/{libraryId}/stagedBooks/{stagedBookId}',
      ),
    id: safeIdSchema,
    title: z.string().max(500),
    author: z.string().max(500),
    isbn: z.string().max(64).optional(),
    coverUrl: z.string().max(2048).optional(),
    publishedDate: z.string().max(100).optional(),
    pageCount: z.number().int().min(1).max(50000).nullable().optional(),
    primaryGenre: z.string().max(200).nullable().optional(),
    subgenres: z.array(z.string().max(200)).max(50).optional(),
    series: z.string().max(300).nullable().optional(),
    format: z.enum(['physical', 'digital']).optional(),
    synopsis: z.string().max(50000).nullable().optional(),
    targetReadingStatus: storedStagedBookDocSchema.shape.targetReadingStatus,
    status: storedStagedBookDocSchema.shape.status,
    source: storedStagedBookDocSchema.shape.source,
    sourceLabel: z.string().max(300).optional(),
    sourceExternalId: z.string().max(256).optional(),
    enrichmentStatus: storedStagedBookDocSchema.shape.enrichmentStatus,
    duplicateMatch: storedStagedBookDocSchema.shape.duplicateMatch,
    promotedBookId: safeIdSchema.optional(),
    resolvedAt: z.string().max(100).optional(),
    createdAt: z.string().max(100),
    updatedAt: z.string().max(100),
  })
  .strict();

export type PublicStagedBookResource = z.infer<
  typeof publicStagedBookResourceSchema
>;

export function toPublicStagedBookResource(
  libraryId: string,
  doc: z.infer<typeof storedStagedBookDocSchema>,
): PublicStagedBookResource {
  return publicStagedBookResourceSchema.parse({
    name: `libraries/${libraryId}/stagedBooks/${doc.id}`,
    id: doc.id,
    title: doc.title,
    author: doc.author,
    ...(doc.isbn !== undefined ? {isbn: doc.isbn} : {}),
    ...(doc.coverUrl !== undefined ? {coverUrl: doc.coverUrl} : {}),
    ...(doc.publishedDate !== undefined
      ? {publishedDate: doc.publishedDate}
      : {}),
    ...(doc.pageCount !== undefined ? {pageCount: doc.pageCount} : {}),
    ...(doc.primaryGenre !== undefined ? {primaryGenre: doc.primaryGenre} : {}),
    ...(doc.subgenres !== undefined ? {subgenres: doc.subgenres} : {}),
    ...(doc.series !== undefined ? {series: doc.series} : {}),
    ...(doc.format !== undefined ? {format: doc.format} : {}),
    ...(doc.synopsis !== undefined ? {synopsis: doc.synopsis} : {}),
    ...(doc.targetReadingStatus !== undefined
      ? {targetReadingStatus: doc.targetReadingStatus}
      : {}),
    status: doc.status,
    source: doc.source,
    ...(doc.sourceLabel !== undefined ? {sourceLabel: doc.sourceLabel} : {}),
    ...(doc.sourceExternalId !== undefined
      ? {sourceExternalId: doc.sourceExternalId}
      : {}),
    enrichmentStatus: doc.enrichmentStatus,
    ...(doc.duplicateMatch !== undefined
      ? {duplicateMatch: doc.duplicateMatch}
      : {}),
    ...(doc.promotedBookId !== undefined
      ? {promotedBookId: doc.promotedBookId}
      : {}),
    ...(doc.resolvedAt !== undefined ? {resolvedAt: doc.resolvedAt} : {}),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  });
}

export const publicBatchCreateStagedBooksResponseSchema = z
  .object({
    stagedBooks: z.array(publicStagedBookResourceSchema),
    deduplicatedCount: z.number().int().min(0),
    pendingStagedCount: z.number().int().min(0),
  })
  .strict();

export type PublicBatchCreateStagedBooksResponse = z.infer<
  typeof publicBatchCreateStagedBooksResponseSchema
>;

export const publicListStagedBooksQuerySchema = z
  .object({
    status: z
      .enum(['all', 'pending', 'approved', 'rejected'])
      .optional()
      .default('all'),
    pageSize: z.coerce.number().int().min(1).max(200).optional().default(50),
    pageToken: aipPageTokenSchema.optional(),
  })
  .strict();

export const publicListStagedBooksResponseSchema = z
  .object({
    stagedBooks: z.array(publicStagedBookResourceSchema),
    nextPageToken: z.string().optional(),
  })
  .strict();

export type PublicListStagedBooksResponse = z.infer<
  typeof publicListStagedBooksResponseSchema
>;

/**
 * Slim, PII-free summary of a destination library returned by `GET /api/v1/libraries`
 * and `GET /api/v1/libraries/{libraryId}`. Uses AIP-122 `name` (`"libraries/{id}"`)
 * and `displayName` for the human-readable title.
 */
export const publicStageableLibraryRoleEnum = z.enum(['owner', 'editor']);
export type PublicStageableLibraryRole = z.infer<
  typeof publicStageableLibraryRoleEnum
>;

export const publicStageableLibrarySummarySchema = z
  .object({
    name: z
      .string()
      .regex(
        /^libraries\/[a-zA-Z0-9_-]+$/,
        'Expected AIP-122 resource name libraries/{libraryId}',
      ),
    id: safeIdSchema,
    displayName: z.string().trim().min(1).max(200),
    role: publicStageableLibraryRoleEnum,
    bookCount: z.number().int().min(0).optional(),
    pendingStagedCount: z.number().int().min(0),
  })
  .strict();

export type PublicStageableLibrarySummary = z.infer<
  typeof publicStageableLibrarySummarySchema
>;

export const publicListLibrariesQuerySchema = z
  .object({
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(50),
    pageToken: aipPageTokenSchema.optional(),
  })
  .strict();

export const publicListLibrariesResponseSchema = z
  .object({
    libraries: z.array(publicStageableLibrarySummarySchema),
    nextPageToken: z.string().optional(),
  })
  .strict();

export type PublicListLibrariesResponse = z.infer<
  typeof publicListLibrariesResponseSchema
>;
