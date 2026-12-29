import type express from 'express';
import {z} from 'zod';
import {aipErrorEnvelopeSchema} from '../../schemas/aip';
import {
  OAUTH_SCOPE_REGISTRY,
  OAUTH_SCOPES,
  publicBatchCreateStagedBooksRequestSchema,
  publicBatchCreateStagedBooksResponseSchema,
  publicCreateStagedBookRequestSchema,
  publicListLibrariesResponseSchema,
  publicListStagedBooksResponseSchema,
  publicStageableLibrarySummarySchema,
  publicStagedBookResourceSchema,
} from '../../schemas/oauth';
import {stageBookInputItemSchema} from '../../schemas/staging';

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

export function resolvePublicBaseUrlWithSource(
  req: express.Request,
): ResolvedPublicBaseUrl {
  const configuredOrigin = parseValidatedAppUrl(process.env.APP_URL);
  if (configuredOrigin) {
    return {baseUrl: configuredOrigin, fromConfiguredAppUrl: true};
  }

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

export function resolvePublicBaseUrl(req: express.Request): string {
  return resolvePublicBaseUrlWithSource(req).baseUrl;
}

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

  const rawCreateRequestSchema = stripJsonSchemaDialect(
    z.toJSONSchema(publicCreateStagedBookRequestSchema, {
      target: 'draft-2020-12',
      unrepresentable: 'any',
      io: 'input',
    }),
  );
  const createRequestProperties = {
    ...((rawCreateRequestSchema.properties as Record<string, unknown>) || {}),
    book: {$ref: '#/components/schemas/StageBookDraftItem'},
  };

  const rawBatchRequestSchema = stripJsonSchemaDialect(
    z.toJSONSchema(publicBatchCreateStagedBooksRequestSchema, {
      target: 'draft-2020-12',
      unrepresentable: 'any',
      io: 'input',
    }),
  );
  const batchRequestProperties = {
    ...((rawBatchRequestSchema.properties as Record<string, unknown>) || {}),
    books: {
      type: 'array',
      minItems: 1,
      maxItems: 50,
      items: {$ref: '#/components/schemas/StageBookDraftItem'},
      description: '1 to 50 draft books to stage into the target library.',
    },
  };

  const stagedBookSchema = stripJsonSchemaDialect(
    z.toJSONSchema(publicStagedBookResourceSchema, {
      target: 'draft-2020-12',
      unrepresentable: 'any',
    }),
  );

  const rawBatchResponseSchema = stripJsonSchemaDialect(
    z.toJSONSchema(publicBatchCreateStagedBooksResponseSchema, {
      target: 'draft-2020-12',
      unrepresentable: 'any',
    }),
  );
  const batchResponseProperties = {
    ...((rawBatchResponseSchema.properties as Record<string, unknown>) || {}),
    stagedBooks: {
      type: 'array',
      items: {$ref: '#/components/schemas/StagedBook'},
    },
  };

  const rawListStagedBooksResponseSchema = stripJsonSchemaDialect(
    z.toJSONSchema(publicListStagedBooksResponseSchema, {
      target: 'draft-2020-12',
      unrepresentable: 'any',
    }),
  );
  const listStagedBooksProperties = {
    ...((rawListStagedBooksResponseSchema.properties as Record<
      string,
      unknown
    >) || {}),
    stagedBooks: {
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

  const aipErrorSchema = stripJsonSchemaDialect(
    z.toJSONSchema(aipErrorEnvelopeSchema, {
      target: 'draft-2020-12',
      unrepresentable: 'any',
    }),
  );

  const scopeMap: Record<string, string> = {
    'staging:read': OAUTH_SCOPE_REGISTRY['staging:read'].description,
    'staging:write': OAUTH_SCOPE_REGISTRY['staging:write'].description,
  };

  const libraryIdPathParam = {
    name: 'libraryId',
    in: 'path',
    required: true,
    description: 'Target non-virtual book(ish) library identifier.',
    schema: {
      type: 'string',
      minLength: 1,
      maxLength: 128,
    },
  };

  const standardErrorResponses = {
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
          schema: {$ref: '#/components/schemas/AipErrorEnvelope'},
        },
      },
    },
    '403': {
      description:
        'Insufficient OAuth scope or library Owner/Editor permission.',
      content: {
        'application/json': {
          schema: {$ref: '#/components/schemas/AipErrorEnvelope'},
        },
      },
    },
    '429': {
      description:
        'Per-client sliding-window rate limit exceeded (`Retry-After` header included).',
      content: {
        'application/json': {
          schema: {$ref: '#/components/schemas/AipErrorEnvelope'},
        },
      },
    },
  };

  return {
    openapi: '3.1.0',
    info: {
      title: 'book(ish) Public Staging API (Google AIP v2.0)',
      version: '2.0.0',
      description:
        'Google AIP–compliant OAuth 2.0 REST API for discovering editable destination libraries (`GET /api/v1/libraries`, `GET /api/v1/libraries/{libraryId}`), inspecting staged drafts (`GET /api/v1/libraries/{libraryId}/stagedBooks`), and staging draft books for human review (`POST /api/v1/libraries/{libraryId}/stagedBooks` and `POST /api/v1/libraries/{libraryId}/stagedBooks:batchCreate`).',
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
        CreateStagedBookRequest: {
          ...rawCreateRequestSchema,
          properties: createRequestProperties,
        },
        BatchCreateStagedBooksRequest: {
          ...rawBatchRequestSchema,
          properties: batchRequestProperties,
        },
        StagedBook: stagedBookSchema,
        ListStagedBooksResponse: {
          ...rawListStagedBooksResponseSchema,
          properties: listStagedBooksProperties,
        },
        BatchCreateStagedBooksResponse: {
          ...rawBatchResponseSchema,
          properties: batchResponseProperties,
        },
        AipErrorEnvelope: aipErrorSchema,
      },
    },
    paths: {
      '/api/v1/libraries': {
        get: {
          operationId: 'listLibraries',
          summary: 'List editable destination libraries (AIP-132)',
          description:
            'Returns paginated AIP-122 summaries (`name`, `id`, `displayName`, `role`, `pendingStagedCount`) of all non-virtual libraries where the OAuth 2.0 token owner is an `owner` or `editor`.',
          security: [{bookishOauth2: ['staging:read']}],
          parameters: [
            {
              name: 'pageSize',
              in: 'query',
              required: false,
              schema: {type: 'integer', minimum: 1, maximum: 100, default: 50},
            },
            {
              name: 'pageToken',
              in: 'query',
              required: false,
              schema: {type: 'string'},
            },
          ],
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
            ...standardErrorResponses,
          },
        },
      },
      '/api/v1/libraries/{libraryId}': {
        get: {
          operationId: 'getLibrary',
          summary: 'Get an editable destination library summary (AIP-131)',
          security: [{bookishOauth2: ['staging:read']}],
          parameters: [libraryIdPathParam],
          responses: {
            '200': {
              description: 'Stageable library summary.',
              content: {
                'application/json': {
                  schema: {
                    $ref: '#/components/schemas/StageableLibrarySummary',
                  },
                },
              },
            },
            '404': {
              description: 'Target library not found.',
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/AipErrorEnvelope'},
                },
              },
            },
            ...standardErrorResponses,
          },
        },
      },
      '/api/v1/libraries/{libraryId}/stagedBooks': {
        get: {
          operationId: 'listStagedBooks',
          summary: 'List staged book drafts in a library (AIP-132)',
          security: [{bookishOauth2: ['staging:read']}],
          parameters: [
            libraryIdPathParam,
            {
              name: 'status',
              in: 'query',
              required: false,
              schema: {
                type: 'string',
                enum: ['all', 'pending', 'approved', 'rejected'],
                default: 'all',
              },
            },
            {
              name: 'pageSize',
              in: 'query',
              required: false,
              schema: {type: 'integer', minimum: 1, maximum: 200, default: 50},
            },
            {
              name: 'pageToken',
              in: 'query',
              required: false,
              schema: {type: 'string'},
            },
          ],
          responses: {
            '200': {
              description: 'Paginated staged book drafts.',
              content: {
                'application/json': {
                  schema: {
                    $ref: '#/components/schemas/ListStagedBooksResponse',
                  },
                },
              },
            },
            ...standardErrorResponses,
          },
        },
        post: {
          operationId: 'createStagedBook',
          summary: 'Stage a single draft book into a library (AIP-133)',
          security: [{bookishOauth2: ['staging:write']}],
          parameters: [libraryIdPathParam],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  $ref: '#/components/schemas/CreateStagedBookRequest',
                },
              },
            },
          },
          responses: {
            '201': {
              description:
                'Staged book draft resource created (or deduplicated).',
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/StagedBook'},
                },
              },
            },
            '400': {
              description: 'Invalid request payload.',
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/AipErrorEnvelope'},
                },
              },
            },
            ...standardErrorResponses,
          },
        },
      },
      '/api/v1/libraries/{libraryId}/stagedBooks:batchCreate': {
        post: {
          operationId: 'batchCreateStagedBooks',
          summary: 'Batch stage 1–50 draft books into a library (AIP-233)',
          description:
            'Submits 1–50 draft books into the target library Staging Queue (`source: "api"`). Requires an OAuth 2.0 Bearer access token with `staging:write` scope and Owner or Editor access to `{libraryId}`.',
          security: [{bookishOauth2: ['staging:write']}],
          parameters: [libraryIdPathParam],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  $ref: '#/components/schemas/BatchCreateStagedBooksRequest',
                },
              },
            },
          },
          responses: {
            '201': {
              description:
                'Batch staged book drafts created (or deduplicated).',
              content: {
                'application/json': {
                  schema: {
                    $ref: '#/components/schemas/BatchCreateStagedBooksResponse',
                  },
                },
              },
            },
            '400': {
              description: 'Invalid request payload.',
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/AipErrorEnvelope'},
                },
              },
            },
            ...standardErrorResponses,
          },
        },
      },
    },
  };
}
