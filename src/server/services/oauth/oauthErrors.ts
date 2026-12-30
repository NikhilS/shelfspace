export type OauthErrorCode =
  | 'invalid_request'
  | 'invalid_client'
  | 'invalid_client_metadata'
  | 'invalid_grant'
  | 'unauthorized_client'
  | 'unsupported_grant_type'
  | 'invalid_scope'
  | 'invalid_token'
  | 'insufficient_scope';

export class OauthProtocolError extends Error {
  readonly error: OauthErrorCode;
  readonly errorDescription: string;
  readonly statusCode: 400 | 401 | 403;
  readonly wwwAuthenticate?: string;

  constructor(options: {
    error: OauthErrorCode;
    errorDescription: string;
    statusCode?: 400 | 401 | 403;
    wwwAuthenticate?: string;
  }) {
    super(options.errorDescription);
    this.name = 'OauthProtocolError';
    this.error = options.error;
    this.errorDescription = options.errorDescription;
    this.statusCode =
      options.statusCode ??
      (options.error === 'invalid_client' || options.error === 'invalid_token'
        ? 401
        : options.error === 'insufficient_scope'
          ? 403
          : 400);
    this.wwwAuthenticate = options.wwwAuthenticate;
  }

  toJsonBody(): {error: OauthErrorCode; error_description: string} {
    return {
      error: this.error,
      error_description: this.errorDescription,
    };
  }
}

export function buildBearerWwwAuthenticateHeader(options?: {
  error?: 'invalid_request' | 'invalid_token' | 'insufficient_scope';
  description?: string;
  scope?: string;
  resourceMetadataUrl?: string;
}): string {
  const parts = ['Bearer realm="book(ish) Public API"'];
  if (options?.resourceMetadataUrl) {
    const safeUrl = options.resourceMetadataUrl
      .replace(/["\\\r\n]/g, '')
      .trim();
    if (safeUrl) {
      parts.push(`resource_metadata="${safeUrl}"`);
    }
  }
  if (options?.error) {
    parts.push(`error="${options.error}"`);
  }
  if (options?.description) {
    const safeDesc = options.description.replace(/["\\\r\n]/g, ' ').trim();
    if (safeDesc) {
      parts.push(`error_description="${safeDesc}"`);
    }
  }
  if (options?.scope) {
    parts.push(`scope="${options.scope}"`);
  }
  return parts.join(', ');
}
