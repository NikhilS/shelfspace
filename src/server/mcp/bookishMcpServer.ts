import express from 'express';
import {TRPCError} from '@trpc/server';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {z} from 'zod';
import {
  publicBookOrderByEnum,
  publicKnowledgeViewEnum,
  publicReadingStateOrderByEnum,
  publicSearchScopeEnum,
} from '../../schemas/agentKnowledge';
import {
  buildAipErrorEnvelope,
  mapTrpcCodeToAipStatus,
  mapTrpcCodeToHttpStatus,
} from '../../schemas/aip';
import {bookStatusEnum} from '../../schemas/readingState';
import {
  createKeyedRateLimiter,
  type RateLimitStore,
} from '../middleware/securityGateway';
import {resolvePublicBaseUrl} from '../routes/openapiSpec';
import {
  AgentKnowledgeService,
  type AgentKnowledgeContext,
} from '../services/agent-knowledge';
import {OauthProtocolError, OauthService} from '../services/oauth';

const READ_ONLY_TOOL_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export interface McpRouterOptions {
  maxRequestsPerMinute?: number;
  rateLimitStore?: RateLimitStore;
}

function toJsonToolResult(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(data),
      },
    ],
  };
}

function toToolErrorResult(err: unknown) {
  const message =
    err instanceof TRPCError
      ? err.message
      : err instanceof Error
        ? err.message
        : 'Unexpected error while reading book(ish) knowledge base.';
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({error: message}),
      },
    ],
  };
}

function applyMcpCorsHeaders(res: express.Response): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version',
  );
  res.setHeader(
    'Access-Control-Expose-Headers',
    'WWW-Authenticate, Mcp-Session-Id, X-RateLimit-Limit, X-RateLimit-Remaining, Retry-After',
  );
}

/**
 * Instantiates a fresh, stateless, strictly read-only MCP Server scoped to the
 * authenticated OAuth principal and granted read-only scopes.
 */
export function createBookishMcpServer(ctx: AgentKnowledgeContext): McpServer {
  const server = new McpServer({
    name: 'bookish-personal-knowledge',
    version: '1.0.0',
  });

  server.registerTool(
    'get_reader_profile',
    {
      title: 'Get Reader Profile',
      description:
        'Start here to understand the user as a reader. Returns a compact (~2–4 KB) profile with owned library/book counts, reading stats, currently reading books, recent manual finishes, all-time favorites, recency-aware taste signals (genres, subgenres, authors, active series, disliked genres/authors), and thematic clusters.',
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async () => {
      try {
        const profile = await AgentKnowledgeService.getReaderProfile(ctx);
        return toJsonToolResult(profile);
      } catch (err) {
        return toToolErrorResult(err);
      }
    },
  );

  server.registerTool(
    'search_personal_books',
    {
      title: 'Search Personal Books',
      description:
        'Fast accent-folded Unicode and ISBN search across the user owned libraries and/or personal reading history. Use this to check if the user owns or has read a specific title, author, series, or ISBN without scanning entire libraries.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe('Title, author, series, genre, or ISBN to search for.'),
        scope: publicSearchScopeEnum
          .optional()
          .describe('Search scope: "all" (default), "owned", or "read".'),
        libraryId: z
          .string()
          .trim()
          .min(1)
          .max(128)
          .optional()
          .describe(
            'Optional non-virtual libraryId to restrict search, or "-" (default) for all editable libraries.',
          ),
        pageSize: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe('Maximum matches to return (1–50, default 20).'),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async args => {
      try {
        const result = await AgentKnowledgeService.searchPersonalBooks(
          ctx,
          args.libraryId ?? '-',
          {
            query: args.query,
            ...(args.scope ? {scope: args.scope} : {}),
            ...(args.pageSize ? {pageSize: args.pageSize} : {}),
          },
        );
        return toJsonToolResult(result);
      } catch (err) {
        return toToolErrorResult(err);
      }
    },
  );

  server.registerTool(
    'list_owned_libraries',
    {
      title: 'List Owned Libraries',
      description:
        'Lists non-virtual libraries where the user is an Owner or Editor (with bookCount and role). Excludes viewer-only shared shelves and virtual reading lists.',
      inputSchema: {
        pageSize: z.number().int().min(1).max(100).optional(),
        pageToken: z.string().max(1024).optional(),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async args => {
      try {
        const result = await AgentKnowledgeService.listOwnedLibraries(
          ctx,
          args,
        );
        return toJsonToolResult(result);
      } catch (err) {
        return toToolErrorResult(err);
      }
    },
  );

  server.registerTool(
    'list_owned_books',
    {
      title: 'List Owned Books',
      description:
        'Lists books owned by the user in a specific editable library or across all editable libraries (libraryId="-"). Defaults to compact BASIC view; pass view="FULL" only when synopses/bios are needed.',
      inputSchema: {
        libraryId: z
          .string()
          .trim()
          .min(1)
          .max(128)
          .optional()
          .describe(
            'Editable library ID or "-" (default) across all owned/editable libraries.',
          ),
        view: publicKnowledgeViewEnum.optional(),
        author: z.string().trim().min(1).max(200).optional(),
        primaryGenre: z.string().trim().min(1).max(200).optional(),
        series: z.string().trim().min(1).max(200).optional(),
        isbn: z.string().trim().min(4).max(64).optional(),
        format: z.enum(['physical', 'digital']).optional(),
        readingStatus: bookStatusEnum.optional(),
        orderBy: publicBookOrderByEnum.optional(),
        pageSize: z.number().int().min(1).max(100).optional(),
        pageToken: z.string().max(1024).optional(),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async args => {
      try {
        const {libraryId, ...query} = args;
        const result = await AgentKnowledgeService.listOwnedBooks(
          ctx,
          libraryId ?? '-',
          query,
        );
        return toJsonToolResult(result);
      } catch (err) {
        return toToolErrorResult(err);
      }
    },
  );

  server.registerTool(
    'get_book',
    {
      title: 'Get Owned Book Details',
      description:
        'Fetches full metadata for a single owned book (synopsis, authorBio, story geography/era metadata, plus the user reading status, rating, and personal review when reading:read is granted).',
      inputSchema: {
        libraryId: z.string().trim().min(1).max(128),
        bookId: z.string().trim().min(1).max(128),
        view: publicKnowledgeViewEnum.optional(),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async args => {
      try {
        const result = await AgentKnowledgeService.getOwnedBook(
          ctx,
          args.libraryId,
          args.bookId,
          args.view ? {view: args.view} : undefined,
        );
        return toJsonToolResult(result);
      } catch (err) {
        return toToolErrorResult(err);
      }
    },
  );

  server.registerTool(
    'list_reading_history',
    {
      title: 'List Reading History & Reviews',
      description:
        'Lists the user personal reading states (want_to_read, reading, finished, abandoned), star ratings, dates, ownership status, and personal written reviews. Use view="FULL" to read complete reviewText.',
      inputSchema: {
        status: z
          .enum(['all', 'want_to_read', 'reading', 'finished', 'abandoned'])
          .optional(),
        minRating: z.number().int().min(1).max(5).optional(),
        hasReview: z.boolean().optional(),
        ownership: z.enum(['all', 'owned', 'unowned']).optional(),
        finishedAfter: z
          .string()
          .trim()
          .min(4)
          .max(100)
          .optional()
          .describe(
            'ISO date lower bound (e.g. "2026-01-01"). Automatically excludes undated/bulk-marked reads.',
          ),
        finishedBefore: z.string().trim().min(4).max(100).optional(),
        view: publicKnowledgeViewEnum.optional(),
        orderBy: publicReadingStateOrderByEnum.optional(),
        pageSize: z.number().int().min(1).max(100).optional(),
        pageToken: z.string().max(1024).optional(),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async args => {
      try {
        const result = await AgentKnowledgeService.listReadingStates(ctx, args);
        return toJsonToolResult(result);
      } catch (err) {
        return toToolErrorResult(err);
      }
    },
  );

  server.registerTool(
    'get_reading_themes',
    {
      title: 'Get Reading Themes (Constellation)',
      description:
        'Returns the user precomputed thematic reading clusters (cluster names, thematic theses, and member books) without raw layout coordinates or vector embeddings.',
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async () => {
      try {
        const result = await AgentKnowledgeService.getReadingConstellation(ctx);
        return toJsonToolResult(result);
      } catch (err) {
        return toToolErrorResult(err);
      }
    },
  );

  server.registerResource(
    'reading-profile',
    'bookish://me/reading-profile',
    {
      title: 'Personal Reader Profile',
      description:
        'Compact personal reading profile, currently reading books, recent finishes, taste signals, and themes.',
      mimeType: 'application/json',
    },
    async uri => {
      const profile = await AgentKnowledgeService.getReaderProfile(ctx);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(profile),
          },
        ],
      };
    },
  );

  server.registerResource(
    'currently-reading',
    'bookish://me/currently-reading',
    {
      title: 'Currently Reading Shelf',
      description: 'Books the user is actively reading right now.',
      mimeType: 'application/json',
    },
    async uri => {
      const reading = await AgentKnowledgeService.listReadingStates(ctx, {
        status: 'reading',
        view: 'BASIC',
        pageSize: 50,
      });
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(reading),
          },
        ],
      };
    },
  );

  server.registerResource(
    'themes',
    'bookish://me/themes',
    {
      title: 'Reading Themes & Constellation Clusters',
      description:
        'Precomputed thematic clusters across the user reading history.',
      mimeType: 'application/json',
    },
    async uri => {
      const themes = await AgentKnowledgeService.getReadingConstellation(ctx);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(themes),
          },
        ],
      };
    },
  );

  return server;
}

/**
 * Mounts the stateless Streamable HTTP Remote MCP endpoint at `POST /mcp`.
 * Protected by OAuth 2.1 Bearer tokens (`libraries:read` and/or `reading:read`),
 * emitting RFC 9728 `WWW-Authenticate: Bearer resource_metadata=...` challenges on 401/403.
 */
export function createMcpRouter(
  options: McpRouterOptions = {},
): express.Router {
  const router = express.Router();

  const mcpClientLimiter = createKeyedRateLimiter({
    windowMs: 60_000,
    maxRequests: options.maxRequestsPerMinute ?? 60,
    keyPrefix: 'mcp-client',
    store: options.rateLimitStore,
  });

  router.options('/mcp', (_req, res) => {
    applyMcpCorsHeaders(res);
    res.status(204).end();
  });

  router.all('/mcp', (req, res, next) => {
    applyMcpCorsHeaders(res);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      res.status(405).json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message:
            'Method Not Allowed: book(ish) MCP server runs in stateless Streamable HTTP mode (use POST /mcp).',
        },
        id: null,
      });
      return;
    }

    void (async () => {
      const baseUrl = resolvePublicBaseUrl(req);
      const resourceMetadataUrl = `${baseUrl}/.well-known/oauth-protected-resource`;

      let verifiedOauth;
      try {
        verifiedOauth = await OauthService.verifyBearerAccessToken({
          authorizationHeader: req.headers.authorization,
          requiredScope: ['libraries:read', 'reading:read'],
          resourceMetadataUrl,
          defaultScopeChallenge: 'libraries:read reading:read',
        });
      } catch (err) {
        if (err instanceof OauthProtocolError) {
          if (err.wwwAuthenticate) {
            res.setHeader('WWW-Authenticate', err.wwwAuthenticate);
          }
          res.status(err.statusCode).json(
            buildAipErrorEnvelope({
              code: err.statusCode,
              message: err.errorDescription || err.error,
              reason: err.error,
            }),
          );
          return;
        }
        if (err instanceof TRPCError) {
          const code = mapTrpcCodeToHttpStatus(err.code);
          res.status(code).json(
            buildAipErrorEnvelope({
              code,
              status: mapTrpcCodeToAipStatus(err.code),
              message:
                code >= 500
                  ? 'Authentication service temporarily unavailable.'
                  : err.message,
            }),
          );
          return;
        }
        throw err;
      }

      const clientQuota = await mcpClientLimiter.consume(
        verifiedOauth.client.id,
        res,
      );
      if (!clientQuota.allowed) {
        res.status(429).json(
          buildAipErrorEnvelope({
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message:
              'MCP client rate limit exceeded. Wait for Retry-After seconds before retrying.',
            retryDelaySeconds: clientQuota.retryAfterSeconds ?? 1,
            reason: 'RATE_LIMIT_EXCEEDED',
          }),
        );
        return;
      }

      const mcpServer = createBookishMcpServer({
        user: verifiedOauth.user,
        grantedScopes: verifiedOauth.token.scopes,
      });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });

      res.on('close', () => {
        void transport.close().catch(() => {});
        void mcpServer.close().catch(() => {});
      });

      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    })().catch(next);
  });

  return router;
}
