import {z} from 'zod';
import {
  decodeBase64UrlUtf8,
  encodeBase64UrlUtf8,
  encodeBooksSyncToken,
  encodeDocIdPageToken,
  encodeOffsetPageToken,
  encodeOpaquePageToken,
} from '../lib/aipTokens';
import {safeIdSchema, type ValidationIssueDetail} from './common';

export {
  decodeBase64UrlUtf8,
  encodeBase64UrlUtf8,
  encodeBooksSyncToken,
  encodeDocIdPageToken,
  encodeOffsetPageToken,
  encodeOpaquePageToken,
};

/**
 * AIP-159 wildcard parent or concrete resource ID (`"libraries/-"` vs `"libraries/{id}"`).
 */
export const libraryIdOrWildcardSchema = z.union([
  safeIdSchema,
  z.literal('-'),
]);

export type LibraryIdOrWildcard = z.infer<typeof libraryIdOrWildcardSchema>;

/**
 * AIP-155 client-supplied idempotency / request correlation identifier.
 */
export const aipRequestIdSchema = z
  .string()
  .trim()
  .min(8, 'requestId must be at least 8 characters')
  .max(128, 'requestId must not exceed 128 characters')
  .regex(
    /^[A-Za-z0-9._:-]+$/,
    'requestId may only contain letters, numbers, dots, underscores, colons, and hyphens',
  );

/**
 * AIP-158 opaque page token input parameter.
 */
export const aipPageTokenSchema = z
  .string()
  .trim()
  .min(1, 'pageToken cannot be empty')
  .max(512, 'pageToken exceeds maximum length');

/**
 * AIP-135 standard deletion confirmation envelope.
 */
export const aipDeleteResponseSchema = z
  .object({
    id: z.string().min(1).max(254),
    deleted: z.literal(true),
  })
  .strict();

export interface AipDeleteResponse {
  id: string;
  deleted: true;
}

/**
 * Decodes and validates an opaque AIP-158 `pageToken` / `syncToken` against a Zod schema.
 * Returns `null` when the token is malformed or fails schema validation.
 */
export function decodeOpaquePageToken<Output>(
  token: string,
  schema: z.ZodType<Output>,
): Output | null {
  const jsonText = decodeBase64UrlUtf8(token);
  if (!jsonText) {
    return null;
  }
  try {
    const raw: unknown = JSON.parse(jsonText);
    const parsed = schema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const docIdCursorPayloadSchema = z
  .object({
    v: z.literal(1),
    docId: safeIdSchema,
  })
  .strict();

export function decodeDocIdPageToken(token: string): string | null {
  // Accept legacy bare safeId tokens seamlessly only if valid docId, preferring encoded v1 tokens
  const decoded = decodeOpaquePageToken(token, docIdCursorPayloadSchema);
  if (decoded) {
    return decoded.docId;
  }
  return null;
}

const offsetCursorPayloadSchema = z
  .object({
    v: z.literal(1),
    offset: z.number().int().min(0).max(1_000_000),
  })
  .strict();

export function decodeOffsetPageToken(token: string): number | null {
  const decoded = decodeOpaquePageToken(token, offsetCursorPayloadSchema);
  return decoded ? decoded.offset : null;
}

export const booksSyncTokenPayloadSchema = z
  .object({
    v: z.literal(1),
    sinceMs: z.number().int().min(0),
    exact: z.boolean().optional(),
    docId: safeIdSchema.optional(),
    sec: z.number().int().min(0).optional(),
    nanos: z.number().int().min(0).max(999_999_999).optional(),
  })
  .strict();

export type BooksSyncTokenPayload = z.infer<typeof booksSyncTokenPayloadSchema>;

export function decodeBooksSyncToken(
  token: string,
): BooksSyncTokenPayload | null {
  return decodeOpaquePageToken(token, booksSyncTokenPayloadSchema);
}

/**
 * Applies an AIP-134 `updateMask` to a partial resource patch.
 * When `updateMask` is provided, only keys listed in `updateMask` are included
 * (and omitted masked keys resolve to `undefined` unless explicitly present as `null`).
 * When `updateMask` is omitted, all defined keys on `patch` are preserved.
 */
export function applyUpdateMask<Patch extends Record<string, unknown>>(
  patch: Patch,
  updateMask?: readonly string[],
): Partial<Patch> {
  if (!updateMask || updateMask.length === 0) {
    const out: Partial<Patch> = {};
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) {
        (out as Record<string, unknown>)[key] = value;
      }
    }
    return out;
  }

  const allowed = new Set(updateMask);
  const masked: Partial<Patch> = {};
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) {
      (masked as Record<string, unknown>)[key] = patch[key];
    }
  }
  return masked;
}

/**
 * Canonical Google RPC / AIP-193 status codes.
 */
export const AIP_STATUS_CODES = [
  'INVALID_ARGUMENT',
  'FAILED_PRECONDITION',
  'OUT_OF_RANGE',
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'NOT_FOUND',
  'ABORTED',
  'ALREADY_EXISTS',
  'RESOURCE_EXHAUSTED',
  'CANCELLED',
  'INTERNAL',
  'UNIMPLEMENTED',
  'UNAVAILABLE',
  'DEADLINE_EXCEEDED',
] as const;

export const aipStatusCodeEnum = z.enum(AIP_STATUS_CODES);
export type AipStatusCode = z.infer<typeof aipStatusCodeEnum>;

export interface AipFieldViolation {
  field: string;
  description: string;
}

export interface AipErrorDetail {
  '@type': 'BadRequest' | 'RetryInfo' | 'ErrorInfo';
  reason?: string;
  domain?: string;
  retryDelaySeconds?: number;
  fieldViolations?: AipFieldViolation[];
}

export interface AipErrorEnvelope {
  error: {
    code: number;
    status: AipStatusCode;
    message: string;
    details?: AipErrorDetail[];
  };
}

export const aipFieldViolationSchema = z
  .object({
    field: z.string(),
    description: z.string(),
  })
  .strict();

export const aipErrorDetailSchema = z
  .object({
    '@type': z.enum(['BadRequest', 'RetryInfo', 'ErrorInfo']),
    reason: z.string().optional(),
    domain: z.string().optional(),
    retryDelaySeconds: z.number().int().nonnegative().optional(),
    fieldViolations: z.array(aipFieldViolationSchema).optional(),
  })
  .strict();

export const aipErrorEnvelopeSchema = z
  .object({
    error: z
      .object({
        code: z.number().int().min(400).max(599),
        status: aipStatusCodeEnum,
        message: z.string(),
        details: z.array(aipErrorDetailSchema).optional(),
      })
      .strict(),
  })
  .strict();

/**
 * Maps an HTTP status code to its canonical Google AIP-193 RPC status string.
 */
export function mapHttpStatusToAipStatus(httpStatus: number): AipStatusCode {
  switch (httpStatus) {
    case 400:
    case 413:
    case 415:
    case 422:
      return 'INVALID_ARGUMENT';
    case 401:
      return 'UNAUTHENTICATED';
    case 403:
      return 'PERMISSION_DENIED';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'ALREADY_EXISTS';
    case 412:
      return 'FAILED_PRECONDITION';
    case 429:
      return 'RESOURCE_EXHAUSTED';
    case 499:
      return 'CANCELLED';
    case 501:
      return 'UNIMPLEMENTED';
    case 502:
    case 503:
      return 'UNAVAILABLE';
    case 504:
      return 'DEADLINE_EXCEEDED';
    default:
      return httpStatus >= 400 && httpStatus < 500
        ? 'INVALID_ARGUMENT'
        : 'INTERNAL';
  }
}

/**
 * Maps a tRPC error code to its standard HTTP status integer.
 */
export function mapTrpcCodeToHttpStatus(trpcCode: string): number {
  switch (trpcCode) {
    case 'BAD_REQUEST':
    case 'PARSE_ERROR':
      return 400;
    case 'UNAUTHORIZED':
      return 401;
    case 'FORBIDDEN':
      return 403;
    case 'NOT_FOUND':
      return 404;
    case 'TIMEOUT':
      return 504;
    case 'CONFLICT':
      return 409;
    case 'PRECONDITION_FAILED':
      return 412;
    case 'PAYLOAD_TOO_LARGE':
      return 413;
    case 'UNPROCESSABLE_CONTENT':
      return 422;
    case 'TOO_MANY_REQUESTS':
      return 429;
    case 'CLIENT_CLOSED_REQUEST':
      return 499;
    case 'NOT_IMPLEMENTED':
      return 501;
    case 'BAD_GATEWAY':
    case 'SERVICE_UNAVAILABLE':
      return 503;
    case 'GATEWAY_TIMEOUT':
      return 504;
    default:
      return 500;
  }
}

/**
 * Maps a tRPC error code directly to its canonical Google AIP-193 RPC status string.
 */
export function mapTrpcCodeToAipStatus(trpcCode: string): AipStatusCode {
  switch (trpcCode) {
    case 'BAD_REQUEST':
    case 'PARSE_ERROR':
    case 'PAYLOAD_TOO_LARGE':
    case 'UNPROCESSABLE_CONTENT':
      return 'INVALID_ARGUMENT';
    case 'UNAUTHORIZED':
      return 'UNAUTHENTICATED';
    case 'FORBIDDEN':
      return 'PERMISSION_DENIED';
    case 'NOT_FOUND':
      return 'NOT_FOUND';
    case 'CONFLICT':
      return 'ALREADY_EXISTS';
    case 'PRECONDITION_FAILED':
      return 'FAILED_PRECONDITION';
    case 'TOO_MANY_REQUESTS':
      return 'RESOURCE_EXHAUSTED';
    case 'CLIENT_CLOSED_REQUEST':
      return 'CANCELLED';
    case 'NOT_IMPLEMENTED':
      return 'UNIMPLEMENTED';
    case 'BAD_GATEWAY':
    case 'SERVICE_UNAVAILABLE':
      return 'UNAVAILABLE';
    case 'TIMEOUT':
    case 'GATEWAY_TIMEOUT':
      return 'DEADLINE_EXCEEDED';
    default:
      return 'INTERNAL';
  }
}

/**
 * Converts Zod/SchemaValidation issues into AIP-193 `BadRequest.fieldViolations`.
 */
export function mapValidationIssuesToFieldViolations(
  issues: ReadonlyArray<Pick<ValidationIssueDetail, 'path' | 'message'>>,
): AipFieldViolation[] {
  return issues.map(issue => ({
    field: issue.path || '<root>',
    description: issue.message,
  }));
}

/**
 * Builds a structured Google AIP-193 JSON error response body.
 */
export function buildAipErrorEnvelope(params: {
  code: number;
  status?: AipStatusCode;
  message: string;
  fieldViolations?: readonly AipFieldViolation[];
  retryDelaySeconds?: number;
  reason?: string;
}): AipErrorEnvelope {
  const details: AipErrorDetail[] = [];

  if (params.reason) {
    details.push({
      '@type': 'ErrorInfo',
      reason: params.reason,
      domain: 'bookish.api',
    });
  }

  if (params.fieldViolations && params.fieldViolations.length > 0) {
    details.push({
      '@type': 'BadRequest',
      fieldViolations: [...params.fieldViolations],
    });
  }

  if (
    typeof params.retryDelaySeconds === 'number' &&
    params.retryDelaySeconds >= 0
  ) {
    details.push({
      '@type': 'RetryInfo',
      retryDelaySeconds: Math.ceil(params.retryDelaySeconds),
    });
  }

  return {
    error: {
      code: params.code,
      status: params.status ?? mapHttpStatusToAipStatus(params.code),
      message: params.message,
      ...(details.length > 0 ? {details} : {}),
    },
  };
}
