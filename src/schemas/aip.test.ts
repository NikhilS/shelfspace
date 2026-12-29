// @vitest-environment node
import {describe, expect, it} from 'vitest';
import {
  aipErrorEnvelopeSchema,
  applyUpdateMask,
  buildAipErrorEnvelope,
  decodeBase64UrlUtf8,
  decodeBooksSyncToken,
  decodeDocIdPageToken,
  decodeOffsetPageToken,
  encodeBase64UrlUtf8,
  encodeBooksSyncToken,
  encodeDocIdPageToken,
  encodeOffsetPageToken,
  mapHttpStatusToAipStatus,
  mapTrpcCodeToAipStatus,
  mapTrpcCodeToHttpStatus,
} from './aip';

describe('Google AIP primitives (src/schemas/aip.ts)', () => {
  it('round-trips arbitrary UTF-8 strings via isomorphic base64url without padding', () => {
    const samples = [
      '{"v":1,"offset":0}',
      '{"v":1,"docId":"book_123"}',
      '{"v":1,"title":"Søren Kierkegaard — Œuvres"}',
    ];
    for (const sample of samples) {
      const encoded = encodeBase64UrlUtf8(sample);
      expect(encoded).not.toContain('=');
      expect(encoded).not.toContain('+');
      expect(encoded).not.toContain('/');
      expect(decodeBase64UrlUtf8(encoded)).toBe(sample);
    }

    expect(decodeBase64UrlUtf8('')).toBeNull();
    expect(decodeBase64UrlUtf8('a')).toBeNull();
    expect(decodeBase64UrlUtf8('***invalid***')).toBeNull();
  });

  it('encodes and decodes docId, offset, and composite books.sync opaque tokens', () => {
    const docToken = encodeDocIdPageToken('book_abc123');
    expect(decodeDocIdPageToken(docToken)).toBe('book_abc123');
    expect(decodeDocIdPageToken('not-a-valid-token!')).toBeNull();

    const offsetToken = encodeOffsetPageToken(50);
    expect(decodeOffsetPageToken(offsetToken)).toBe(50);

    const syncToken = encodeBooksSyncToken({
      sinceMs: 1735689600123,
      exact: true,
      docId: 'book_99',
      sec: 1735689600,
      nanos: 123000000,
    });
    expect(decodeBooksSyncToken(syncToken)).toEqual({
      v: 1,
      sinceMs: 1735689600123,
      exact: true,
      docId: 'book_99',
      sec: 1735689600,
      nanos: 123000000,
    });
  });

  it('applies AIP-134 updateMask strictly to masked fields including explicit null clears', () => {
    const patch = {
      title: 'Piranesi',
      series: null,
      author: 'Ignored When Unmasked',
      isbn: undefined,
    };

    expect(applyUpdateMask(patch, ['title', 'series'])).toEqual({
      title: 'Piranesi',
      series: null,
    });

    expect(applyUpdateMask(patch)).toEqual({
      title: 'Piranesi',
      series: null,
      author: 'Ignored When Unmasked',
    });
  });

  it('constructs schema-valid AIP-193 structured error envelopes and status mappings', () => {
    expect(mapTrpcCodeToHttpStatus('BAD_REQUEST')).toBe(400);
    expect(mapTrpcCodeToHttpStatus('TOO_MANY_REQUESTS')).toBe(429);
    expect(mapTrpcCodeToHttpStatus('SERVICE_UNAVAILABLE')).toBe(503);

    expect(mapTrpcCodeToAipStatus('FORBIDDEN')).toBe('PERMISSION_DENIED');
    expect(mapTrpcCodeToAipStatus('CONFLICT')).toBe('ALREADY_EXISTS');
    expect(mapHttpStatusToAipStatus(429)).toBe('RESOURCE_EXHAUSTED');

    const envelope = buildAipErrorEnvelope({
      code: 400,
      message: 'Invalid request payload.',
      reason: 'SCHEMA_VALIDATION_FAILED',
      fieldViolations: [{field: 'books.0.isbn', description: 'Invalid ISBN'}],
      retryDelaySeconds: 15,
    });

    expect(aipErrorEnvelopeSchema.parse(envelope)).toEqual({
      error: {
        code: 400,
        status: 'INVALID_ARGUMENT',
        message: 'Invalid request payload.',
        details: [
          {
            '@type': 'ErrorInfo',
            reason: 'SCHEMA_VALIDATION_FAILED',
            domain: 'bookish.api',
          },
          {
            '@type': 'BadRequest',
            fieldViolations: [
              {field: 'books.0.isbn', description: 'Invalid ISBN'},
            ],
          },
          {
            '@type': 'RetryInfo',
            retryDelaySeconds: 15,
          },
        ],
      },
    });
  });
});
