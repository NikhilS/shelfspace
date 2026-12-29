const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const BASE64URL_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE64URL_ALPHABET.length; i++) {
  BASE64URL_LOOKUP[BASE64URL_ALPHABET.charCodeAt(i)] = i;
}

/**
 * Encodes UTF-8 text as unpadded RFC 4648 §5 base64url (isomorphic across Node 24,
 * browser DOM, and WebWorkers without `node:buffer` or runtime `zod` imports).
 */
export function encodeBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? (bytes[i + 1] ?? 0) : 0;
    const b2 = hasB2 ? (bytes[i + 2] ?? 0) : 0;

    out += BASE64URL_ALPHABET[(b0 >> 2) & 0x3f];
    out += BASE64URL_ALPHABET[((b0 & 0x03) << 4) | ((b1 >> 4) & 0x0f)];
    if (hasB1) {
      out += BASE64URL_ALPHABET[((b1 & 0x0f) << 2) | ((b2 >> 6) & 0x03)];
    }
    if (hasB2) {
      out += BASE64URL_ALPHABET[b2 & 0x3f];
    }
  }
  return out;
}

/**
 * Decodes an unpadded or padded base64url string back into UTF-8 text.
 * Returns `null` when the token contains invalid characters or truncated framing.
 */
export function decodeBase64UrlUtf8(token: string): string | null {
  const trimmed = token.trim().replace(/=+$/, '');
  if (!trimmed || trimmed.length % 4 === 1) {
    return null;
  }

  const byteLength = Math.floor((trimmed.length * 3) / 4);
  const out = new Uint8Array(byteLength);
  let outIdx = 0;

  for (let i = 0; i < trimmed.length; i += 4) {
    const c0 = trimmed.charCodeAt(i);
    const c1 = trimmed.charCodeAt(i + 1);
    if (
      c0 >= 128 ||
      c1 >= 128 ||
      BASE64URL_LOOKUP[c0] < 0 ||
      BASE64URL_LOOKUP[c1] < 0
    ) {
      return null;
    }
    const v0 = BASE64URL_LOOKUP[c0] ?? 0;
    const v1 = BASE64URL_LOOKUP[c1] ?? 0;
    out[outIdx++] = ((v0 << 2) | (v1 >> 4)) & 0xff;

    if (i + 2 < trimmed.length) {
      const c2 = trimmed.charCodeAt(i + 2);
      if (c2 >= 128 || BASE64URL_LOOKUP[c2] < 0) {
        return null;
      }
      const v2 = BASE64URL_LOOKUP[c2] ?? 0;
      out[outIdx++] = (((v1 & 0x0f) << 4) | (v2 >> 2)) & 0xff;

      if (i + 3 < trimmed.length) {
        const c3 = trimmed.charCodeAt(i + 3);
        if (c3 >= 128 || BASE64URL_LOOKUP[c3] < 0) {
          return null;
        }
        const v3 = BASE64URL_LOOKUP[c3] ?? 0;
        out[outIdx++] = (((v2 & 0x03) << 6) | v3) & 0xff;
      }
    }
  }

  try {
    return new TextDecoder('utf-8', {fatal: true}).decode(
      out.subarray(0, outIdx),
    );
  } catch {
    return null;
  }
}

export function encodeOpaquePageToken(
  payload: Record<string, unknown>,
): string {
  return encodeBase64UrlUtf8(JSON.stringify(payload));
}

export function encodeDocIdPageToken(docId: string): string {
  return encodeOpaquePageToken({v: 1, docId});
}

export function encodeOffsetPageToken(offset: number): string {
  return encodeOpaquePageToken({v: 1, offset: Math.max(0, Math.floor(offset))});
}

export interface BooksSyncTokenInput {
  sinceMs: number;
  exact?: boolean;
  docId?: string;
  sec?: number;
  nanos?: number;
}

/**
 * Encodes a Firestore incremental `books.sync` cursor into a single opaque token
 * without pulling runtime `zod` into client bundles.
 */
export function encodeBooksSyncToken(payload: BooksSyncTokenInput): string {
  return encodeOpaquePageToken({
    v: 1,
    sinceMs: Math.max(0, Math.floor(payload.sinceMs)),
    ...(payload.exact ? {exact: true} : {}),
    ...(payload.docId ? {docId: payload.docId} : {}),
    ...(payload.sec !== undefined ? {sec: payload.sec} : {}),
    ...(payload.nanos !== undefined ? {nanos: payload.nanos} : {}),
  });
}
