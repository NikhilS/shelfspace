import crypto from 'node:crypto';
import {promisify} from 'node:util';

const scryptAsync = promisify(crypto.scrypt);
const SCRYPT_KEY_LENGTH = 64;

export type OpaqueTokenPrefix = 'bk_code' | 'bk_at' | 'bk_rt';

export interface GeneratedClientSecret {
  rawSecret: string;
  secretPrefix: string;
  salt: string;
  secretHash: string;
}

export interface GeneratedOpaqueToken {
  rawToken: string;
  tokenHash: string;
}

export interface BasicClientCredentials {
  clientId: string;
  clientSecret: string;
}

export function generateOauthClientId(): string {
  return `bk_client_${crypto.randomBytes(12).toString('hex')}`;
}

export function generateOauthGrantId(): string {
  return `grant_${crypto.randomBytes(16).toString('hex')}`;
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export async function generateOauthClientSecret(): Promise<GeneratedClientSecret> {
  const rawSecret = `bk_cs_${crypto.randomBytes(32).toString('base64url')}`;
  const secretPrefix = rawSecret.slice(0, 12);
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(
    rawSecret,
    salt,
    SCRYPT_KEY_LENGTH,
  )) as Buffer;
  return {
    rawSecret,
    secretPrefix,
    salt,
    secretHash: derived.toString('hex'),
  };
}

export async function verifyOauthClientSecret(
  rawSecret: string,
  saltHex: string,
  expectedHashHex: string,
): Promise<boolean> {
  if (!rawSecret || !saltHex || !expectedHashHex) {
    return false;
  }
  try {
    const expectedBuf = Buffer.from(expectedHashHex, 'hex');
    if (expectedBuf.length !== SCRYPT_KEY_LENGTH) {
      return false;
    }
    const derived = (await scryptAsync(
      rawSecret,
      saltHex,
      SCRYPT_KEY_LENGTH,
    )) as Buffer;
    if (derived.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(derived, expectedBuf);
  } catch {
    return false;
  }
}

export function generateOpaqueToken(
  prefix: OpaqueTokenPrefix,
): GeneratedOpaqueToken {
  const rawToken = `${prefix}_${crypto.randomBytes(32).toString('base64url')}`;
  return {
    rawToken,
    tokenHash: sha256Hex(rawToken),
  };
}

export function computePkceS256Challenge(codeVerifier: string): string {
  return crypto
    .createHash('sha256')
    .update(codeVerifier, 'ascii')
    .digest('base64url');
}

export function verifyPkceS256Challenge(
  codeVerifier: string,
  expectedChallenge: string,
): boolean {
  if (!codeVerifier || !expectedChallenge) {
    return false;
  }
  const actualChallenge = computePkceS256Challenge(codeVerifier);
  const actualBuf = Buffer.from(actualChallenge, 'utf8');
  const expectedBuf = Buffer.from(expectedChallenge, 'utf8');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function safeFormUrlDecode(part: string): string {
  try {
    return decodeURIComponent(part.replace(/\+/g, '%20'));
  } catch {
    return part;
  }
}

/**
 * Parses HTTP Basic client authentication per RFC 6749 §2.3.1.
 * Returns `null` when no Basic header is supplied; throws an error indicator via `{ invalid: true }`
 * when a Basic header is present but malformed.
 */
export function parseBasicAuthClientCredentials(
  authorizationHeader: string | undefined,
):
  | {present: false}
  | {present: true; valid: false}
  | {present: true; valid: true; credentials: BasicClientCredentials} {
  if (!authorizationHeader) {
    return {present: false};
  }
  const trimmed = authorizationHeader.trim();
  if (!/^Basic\s+/i.test(trimmed)) {
    return {present: false};
  }
  const encoded = trimmed.replace(/^Basic\s+/i, '').trim();
  if (!encoded || !/^[A-Za-z0-9+/=]+$/.test(encoded)) {
    return {present: true, valid: false};
  }
  let decoded: string;
  try {
    decoded = Buffer.from(encoded, 'base64').toString('utf8');
  } catch {
    return {present: true, valid: false};
  }
  const colonIdx = decoded.indexOf(':');
  if (colonIdx <= 0) {
    return {present: true, valid: false};
  }
  const rawClientId = decoded.slice(0, colonIdx);
  const rawClientSecret = decoded.slice(colonIdx + 1);
  const clientId = safeFormUrlDecode(rawClientId).trim();
  const clientSecret = safeFormUrlDecode(rawClientSecret).trim();
  if (!clientId || !clientSecret) {
    return {present: true, valid: false};
  }
  return {
    present: true,
    valid: true,
    credentials: {clientId, clientSecret},
  };
}
