import {z} from 'zod';
import {hasControlCharacters, safeEmailSchema, safeIdSchema} from './common';
import {stageBookInputItemSchema, storedStagedBookDocSchema} from './staging';

export const OAUTH_SCOPES = ['staging:write'] as const;

export const oauthScopeEnum = z.enum(OAUTH_SCOPES);
export type OauthScope = z.infer<typeof oauthScopeEnum>;

export interface OauthScopeDescriptor {
  scope: OauthScope;
  title: string;
  description: string;
}

export const OAUTH_SCOPE_REGISTRY: Record<OauthScope, OauthScopeDescriptor> = {
  'staging:write': {
    scope: 'staging:write',
    title: 'Discover Editable Libraries & Stage Draft Books',
    description:
      'List non-virtual libraries where you are an Owner or Editor and add draft books to their Staging Queues.',
  },
};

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
): OauthScope[] {
  const trimmed = (rawScope ?? '').trim();
  if (!trimmed) {
    return ['staging:write'];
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
  return unique.length > 0 ? unique : ['staging:write'];
}

/**
 * Stored Firestore document schema for `/oauthClients/{clientId}`.
 * Client secrets are never stored in plaintext—only `scrypt` hash + random salt + display prefix.
 */
export const storedOauthClientDocSchema = z
  .object({
    id: safeIdSchema,
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).optional(),
    ownerUid: safeIdSchema,
    ownerEmail: safeEmailSchema,
    ownerName: z.string().max(200).optional(),
    clientSecretHash: scryptHexSchema,
    clientSecretSalt: saltHexSchema,
    secretPrefix: z.string().min(6).max(24),
    grantTypes: z.array(oauthGrantTypeEnum).min(1).max(2),
    redirectUris: z.array(oauthRedirectUriSchema).max(20),
    scopes: z.array(oauthScopeEnum).min(1).max(10),
    status: oauthClientStatusEnum,
    createdAt: z.string().max(100),
    updatedAt: z.string().max(100),
    lastUsedAt: z.string().max(100).optional(),
  })
  .strict();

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
    secretPrefix: z.string().min(6).max(24),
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
    scope: z.string().trim().max(256).optional().default('staging:write'),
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
 * Public REST API request body for `POST /api/v1/libraries/:libraryId/staged-books`.
 * Directly reuses `stageBookInputItemSchema` from `src/schemas/staging.ts` so external
 * callers and the internal UI share the exact same item contract.
 * (`libraryId` is taken from the URL path and `source: 'api'` is enforced server-side.)
 */
export const publicStageBooksRequestSchema = z
  .object({
    books: z
      .array(stageBookInputItemSchema)
      .min(1, 'At least one book is required')
      .max(50, 'Maximum 50 books per public API request'),
    sourceLabel: z.string().trim().max(300).optional(),
    autoEnrich: z.boolean().optional().default(true),
  })
  .strict();

export type PublicStageBooksRequest = z.input<
  typeof publicStageBooksRequestSchema
>;

export const publicStageBooksResponseSchema = z
  .object({
    staged: z.array(storedStagedBookDocSchema),
    deduplicatedCount: z.number().int().min(0),
    pendingStagedCount: z.number().int().min(0),
  })
  .strict();

export type PublicStageBooksResponse = z.infer<
  typeof publicStageBooksResponseSchema
>;

/**
 * Slim, PII-free summary of a destination library returned by `GET /api/v1/libraries`.
 * Exposes ONLY libraries where the OAuth token's administrator is an `owner` or `editor`,
 * stripping internal `access` maps (collaborator emails), `ownerId` UIDs, and hero artwork.
 */
export const publicStageableLibraryRoleEnum = z.enum(['owner', 'editor']);
export type PublicStageableLibraryRole = z.infer<
  typeof publicStageableLibraryRoleEnum
>;

export const publicStageableLibrarySummarySchema = z
  .object({
    id: safeIdSchema,
    name: z.string().trim().min(1).max(200),
    role: publicStageableLibraryRoleEnum,
    pendingStagedCount: z.number().int().min(0),
  })
  .strict();

export type PublicStageableLibrarySummary = z.infer<
  typeof publicStageableLibrarySummarySchema
>;

export const publicListLibrariesResponseSchema = z
  .object({
    libraries: z.array(publicStageableLibrarySummarySchema),
  })
  .strict();

export type PublicListLibrariesResponse = z.infer<
  typeof publicListLibrariesResponseSchema
>;
