import type express from 'express';
import {z} from 'zod';
import {
  OAUTH_SCOPE_REGISTRY,
  OAUTH_SCOPES,
  publicListLibrariesResponseSchema,
  publicStageableLibrarySummarySchema,
  publicStageBooksRequestSchema,
  publicStageBooksResponseSchema,
} from '../../schemas/oauth';
import {
  stageBookInputItemSchema,
  storedStagedBookDocSchema,
} from '../../schemas/staging';

export interface OauthAuthorizationServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint: string;
  response_types_supported: string[];
  grant_types_supported: string[];
  token_endpoint_auth_methods_supported: string[];
  revocation_endpoint_auth_methods_supported: string[];
  code_challenge_methods_supported: string[];
  scopes_supported: string[];
  service_documentation: string;
}

export interface ResolvedPublicBaseUrl {
  baseUrl: string;
  fromConfiguredAppUrl: boolean;
}

const PLACEHOLDER_APP_URL_MARKERS = new Set([
  'my_app_url',
  '<app_url>',
  'https://my_app_url',
  'http://my_app_url',
]);

/**
 * Validates `APP_URL` as a canonical HTTP(S) origin, rejecting placeholder strings such as `MY_APP_URL`.
 */
export function parseValidatedAppUrl(
  rawValue: string | undefined,
): string | null {
  const trimmed = (rawValue || '').trim();
  if (!trimmed || PLACEHOLDER_APP_URL_MARKERS.has(trimmed.toLowerCase())) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (!parsed.hostname || parsed.hostname.toLowerCase() === 'my_app_url') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Resolves the canonical public base URL of this book(ish) instance, preferring validated `APP_URL`
 * first to prevent Host-header cache poisoning, and falling back to Express 5 `req.host` / `req.protocol`
 * (which strictly honor `app.set('trust proxy', ...)`) only when `APP_URL` is unset.
 */
export function resolvePublicBaseUrlWithSource(
  req: express.Request,
): ResolvedPublicBaseUrl {
  const configuredOrigin = parseValidatedAppUrl(process.env.APP_URL);
  if (configuredOrigin) {
    return {baseUrl: configuredOrigin, fromConfiguredAppUrl: true};
  }

  // Express 5 `req.host` (unlike `req.get('host')`) respects `trust proxy` and includes port.
  const expressHost = typeof req.host === 'string' ? req.host.trim() : '';
  const safeHost = expressHost.replace(/[^A-Za-z0-9.:[\]-]/g, '');

  if (safeHost) {
    const protocol =
      req.protocol === 'https' || req.protocol === 'http'
        ? req.protocol
        : 'http';
    return {
      baseUrl: `${protocol}://${safeHost}`,
      fromConfiguredAppUrl: false,
    };
  }

  return {
    baseUrl: 'http://localhost:3000',
    fromConfiguredAppUrl: false,
  };
}

/**
 * Convenience wrapper returning only the canonical base URL string.
 */
export function resolvePublicBaseUrl(req: express.Request): string {
  return resolvePublicBaseUrlWithSource(req).baseUrl;
}

/**
 * Builds RFC 8414 OAuth 2.0 Authorization Server Metadata (`/.well-known/oauth-authorization-server`).
 */
export function buildOauthAuthorizationServerMetadata(
  baseUrl: string,
): OauthAuthorizationServerMetadata {
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  return {
    issuer: normalizedBase,
    authorization_endpoint: `${normalizedBase}/oauth/authorize`,
    token_endpoint: `${normalizedBase}/api/oauth/token`,
    revocation_endpoint: `${normalizedBase}/api/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: [
      'authorization_code',
      'client_credentials',
      'refresh_token',
    ],
    token_endpoint_auth_methods_supported: [
      'client_secret_basic',
      'client_secret_post',
    ],
    revocation_endpoint_auth_methods_supported: [
      'client_secret_basic',
      'client_secret_post',
    ],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: [...OAUTH_SCOPES],
    service_documentation: `${normalizedBase}/developers`,
  };
}

function stripJsonSchemaDialect(
  schema: Record<string, unknown>,
): Record<string, unknown> {
  const copy = {...schema};
  delete copy.$schema;
  return copy;
}

/**
 * Generates the live OpenAPI 3.1.0 specification directly from the shared Zod v4
 * staging & OAuth schemas so external workflows and code generators stay 100% synchronized
 * with the internal tRPC staging pipeline.
 */
export function buildPublicStagingOpenApiSpec(
  baseUrl: string,
): Record<string, unknown> {
  const normalizedBase = baseUrl.replace(/\/+$/, '');

  const rawItemSchema = stripJsonSchemaDialect(
    z.toJSONSchema(stageBookInputItemSchema, {
      target: 'draft-2020-12',
      unrepresentable: 'any',
      io: 'input',
    }),
  );

  const stageBookDraftItemSchema: Record<string, unknown> = {
    ...rawItemSchema,
    description:
      'Candidate draft book to stage for curator review. Provide at least a non-empty `isbn` or `title` (when only `isbn` is provided, catalog enrichment resolves title, author, and cover art automatically).',
    anyOf: [{required: ['isbn']}, {required: ['title']}],
  };

  const rawRequestSchema = stripJsonSchemaDialect(
    z.toJSONSchema(publicStageBooksRequestSchema, {
      target: 'draft-2020-12',
      unrepresentable: 'any',
      io: 'input',
    }),
  );
  const requestProperties = {
    ...((rawRequestSchema.properties as Record<string, unknown>) || {}),
    books: {
      type: 'array',
      minItems: 1,
      maxItems: 50,
      items: {$ref: '#/components/schemas/StageBookDraftItem'},
      description: '1 to 50 draft books to stage into the target library.',
    },
  };

  const stagedBookSchema = stripJsonSchemaDialect(
    z.toJSONSchema(storedStagedBookDocSchema, {
      target: 'draft-2020-12',
      unrepresentable: 'any',
    }),
  );

  const rawResponseSchema = stripJsonSchemaDialect(
    z.toJSONSchema(publicStageBooksResponseSchema, {
      target: 'draft-2020-12',
      unrepresentable: 'any',
    }),
  );
  const responseProperties = {
    ...((rawResponseSchema.properties as Record<string, unknown>) || {}),
    staged: {
      type: 'array',
      items: {$ref: '#/components/schemas/StagedBook'},
    },
  };

  const stageableLibrarySchema = stripJsonSchemaDialect(
    z.toJSONSchema(publicStageableLibrarySummarySchema, {
      target: 'draft-2020-12',
      unrepresentable: 'any',
    }),
  );

  const rawListLibrariesResponseSchema = stripJsonSchemaDialect(
    z.toJSONSchema(publicListLibrariesResponseSchema, {
      target: 'draft-2020-12',
      unrepresentable: 'any',
    }),
  );
  const listLibrariesProperties = {
    ...((rawListLibrariesResponseSchema.properties as Record<
      string,
      unknown
    >) || {}),
    libraries: {
      type: 'array',
      items: {$ref: '#/components/schemas/StageableLibrarySummary'},
      description:
        'Non-virtual libraries where the token owner is an Owner or Editor.',
    },
  };

  const scopeMap: Record<string, string> = {
    'staging:write': OAUTH_SCOPE_REGISTRY['staging:write'].description,
  };

  return {
    openapi: '3.1.0',
    info: {
      title: 'book(ish) Public Staging API',
      version: '1.1.0',
      description:
        'OAuth 2.0–authenticated public API for discovering editable destination libraries (`GET /api/v1/libraries`) and submitting draft books into a library Staging Queue for human review (`POST /api/v1/libraries/{libraryId}/staged-books`).',
    },
    externalDocs: {
      description:
        'Getting Started Walkthrough & Agent Markdown Guide (/developers, /api/v1/guide.md, /llms.txt)',
      url: `${normalizedBase}/developers`,
    },
    servers: [
      {
        url: normalizedBase,
        description: 'book(ish) Gateway',
      },
    ],
    components: {
      securitySchemes: {
        bookishOauth2: {
          type: 'oauth2',
          description:
            'OAuth 2.0 authentication supporting Client Credentials (headless workers) and Authorization Code with mandatory S256 PKCE (3-legged workflow connectors).',
          flows: {
            clientCredentials: {
              tokenUrl: `${normalizedBase}/api/oauth/token`,
              scopes: scopeMap,
            },
            authorizationCode: {
              authorizationUrl: `${normalizedBase}/oauth/authorize`,
              tokenUrl: `${normalizedBase}/api/oauth/token`,
              refreshUrl: `${normalizedBase}/api/oauth/token`,
              scopes: scopeMap,
            },
          },
        },
      },
      schemas: {
        StageableLibrarySummary: stageableLibrarySchema,
        ListStageableLibrariesResponse: {
          ...rawListLibrariesResponseSchema,
          properties: listLibrariesProperties,
        },
        StageBookDraftItem: stageBookDraftItemSchema,
        StageBooksRequest: {
          ...rawRequestSchema,
          properties: requestProperties,
        },
        StagedBook: stagedBookSchema,
        StageBooksResponse: {
          ...rawResponseSchema,
          properties: responseProperties,
        },
        ApiErrorResponse: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {type: 'string'},
            error_description: {type: 'string'},
            issues: {
              type: 'array',
              items: {
                type: 'object',
                required: ['path', 'message'],
                properties: {
                  path: {type: 'string'},
                  message: {type: 'string'},
                },
              },
            },
          },
        },
      },
    },
    paths: {
      '/api/v1/libraries': {
        get: {
          operationId: 'listStageableLibraries',
          summary: 'List editable destination libraries',
          description:
            'Returns slim summaries (`id`, `name`, `role`, `pendingStagedCount`) of all non-virtual libraries where the OAuth 2.0 token owner is an `owner` or `editor`. Use this endpoint to resolve a target `{libraryId}` by human name or to populate a library selector.',
          security: [{bookishOauth2: ['staging:write']}],
          responses: {
            '200': {
              description:
                'List of libraries eligible for staging draft books.',
              content: {
                'application/json': {
                  schema: {
                    $ref: '#/components/schemas/ListStageableLibrariesResponse',
                  },
                },
              },
            },
            '401': {
              description:
                'Missing, expired, or revoked OAuth 2.0 Bearer access token.',
              headers: {
                'WWW-Authenticate': {
                  schema: {type: 'string'},
                  description: 'RFC 6750 Bearer challenge header.',
                },
              },
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/ApiErrorResponse'},
                },
              },
            },
            '403': {
              description:
                'Insufficient OAuth scope (`staging:write` required) or administrator status revoked.',
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/ApiErrorResponse'},
                },
              },
            },
            '429': {
              description:
                'Per-client sliding-window rate limit exceeded (`Retry-After` header included).',
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/ApiErrorResponse'},
                },
              },
            },
          },
        },
      },
      '/api/v1/libraries/{libraryId}/staged-books': {
        post: {
          operationId: 'stageLibraryBooks',
          summary: 'Stage draft books into a library for review',
          description:
            'Submits 1–50 draft books into the target library Staging Queue (`source: "api"`). Requires an OAuth 2.0 Bearer access token with `staging:write` scope and Owner or Editor access to `{libraryId}`.',
          security: [{bookishOauth2: ['staging:write']}],
          parameters: [
            {
              name: 'libraryId',
              in: 'path',
              required: true,
              description: 'Target non-virtual book(ish) library identifier.',
              schema: {
                type: 'string',
                minLength: 1,
                maxLength: 128,
              },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  $ref: '#/components/schemas/StageBooksRequest',
                },
              },
            },
          },
          responses: {
            '201': {
              description:
                'Draft books staged (or deduplicated idempotently via `sourceExternalId`).',
              content: {
                'application/json': {
                  schema: {
                    $ref: '#/components/schemas/StageBooksResponse',
                  },
                },
              },
            },
            '400': {
              description:
                'Validation error (malformed payload, unknown field, or virtual library target).',
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/ApiErrorResponse'},
                },
              },
            },
            '401': {
              description:
                'Missing, expired, or revoked OAuth 2.0 Bearer access token.',
              headers: {
                'WWW-Authenticate': {
                  schema: {type: 'string'},
                  description: 'RFC 6750 Bearer challenge header.',
                },
              },
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/ApiErrorResponse'},
                },
              },
            },
            '403': {
              description:
                'Insufficient OAuth scope (`staging:write` required) or caller is not an Owner/Editor of `{libraryId}`.',
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/ApiErrorResponse'},
                },
              },
            },
            '404': {
              description: 'Target library not found.',
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/ApiErrorResponse'},
                },
              },
            },
            '429': {
              description:
                'Per-client sliding-window rate limit exceeded (`Retry-After` header included).',
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/ApiErrorResponse'},
                },
              },
            },
          },
        },
      },
    },
  };
}
