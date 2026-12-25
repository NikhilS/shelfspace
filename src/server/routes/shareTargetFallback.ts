import type express from 'express';

const MAX_SHARE_TARGET_BYTES = 20 * 1024 * 1024; // 20 MB total ceiling
const MAX_TEXT_FIELD_BYTES = 8 * 1024; // 8 KB per text field
const MAX_PART_HEADER_BYTES = 4 * 1024;
const ALLOWED_TEXT_FIELDS = new Set(['title', 'text', 'url']);

function extractMultipartBoundary(contentType: string): string | null {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  const boundary = (match?.[1] ?? match?.[2] ?? '').trim();
  if (!boundary || boundary.length > 128) {
    return null;
  }
  return boundary;
}

function parsePartDisposition(headerText: string): {
  fieldName: string | null;
  isFile: boolean;
} {
  const dispLine = headerText
    .split(/\r?\n/)
    .find(line => line.toLowerCase().startsWith('content-disposition:'));
  if (!dispLine) {
    return {fieldName: null, isFile: false};
  }
  const nameMatch = dispLine.match(/\bname="([^"]+)"/i);
  const isFile = /\bfilename=/i.test(dispLine);
  return {
    fieldName: nameMatch ? nameMatch[1].toLowerCase() : null,
    isFile,
  };
}

/**
 * Streaming multipart/form-data extractor that captures ONLY small text fields
 * (`title`, `text`, `url`) while discarding binary file parts on the fly so large
 * shared images never accumulate in server RAM.
 */
async function extractMultipartTextFields(
  req: express.Request,
  contentType: string,
): Promise<{fields: Record<string, string>; exceededLimit: boolean}> {
  const boundary = extractMultipartBoundary(contentType);
  if (!boundary) {
    return {fields: {}, exceededLimit: false};
  }

  const delimiterBuf = Buffer.from(`--${boundary}`);
  const headerSepBuf = Buffer.from('\r\n\r\n');
  const fields: Record<string, string> = {};

  let totalBytes = 0;
  let exceededLimit = false;
  let state: 'preamble' | 'headers' | 'body' | 'done' = 'preamble';
  let activeField: string | null = null;
  let activeFieldChunks: Buffer[] = [];
  let activeFieldBytes = 0;
  let buf: Buffer = Buffer.alloc(0);

  const flushActiveField = (): void => {
    if (activeField && ALLOWED_TEXT_FIELDS.has(activeField)) {
      let combined = Buffer.concat(activeFieldChunks);
      // Strip trailing CRLF that precedes the next boundary marker
      if (
        combined.length >= 2 &&
        combined[combined.length - 2] === 0x0d &&
        combined[combined.length - 1] === 0x0a
      ) {
        combined = combined.subarray(0, combined.length - 2);
      }
      if (!fields[activeField]) {
        fields[activeField] = combined.toString('utf8');
      }
    }
    activeField = null;
    activeFieldChunks = [];
    activeFieldBytes = 0;
  };

  const appendActiveFieldBytes = (slice: Buffer): void => {
    if (
      !activeField ||
      !ALLOWED_TEXT_FIELDS.has(activeField) ||
      slice.length === 0
    ) {
      return;
    }
    const remaining = MAX_TEXT_FIELD_BYTES - activeFieldBytes;
    if (remaining <= 0) {
      return;
    }
    const take =
      slice.length > remaining ? slice.subarray(0, remaining) : slice;
    activeFieldChunks.push(Buffer.from(take));
    activeFieldBytes += take.length;
  };

  const processBuffer = (): void => {
    while (state !== 'done') {
      if (state === 'preamble') {
        const idx = buf.indexOf(delimiterBuf);
        if (idx === -1) {
          // Keep tail overlapping possible partial boundary
          if (buf.length > delimiterBuf.length) {
            buf = buf.subarray(buf.length - delimiterBuf.length);
          }
          return;
        }
        buf = buf.subarray(idx + delimiterBuf.length);
        // Check closing '--' or CRLF after boundary
        if (buf.length < 2) {
          // Put boundary back so we can re-check once more bytes arrive
          buf = Buffer.concat([delimiterBuf, buf]);
          return;
        }
        if (buf[0] === 0x2d && buf[1] === 0x2d) {
          state = 'done';
          return;
        }
        if (buf[0] === 0x0d && buf[1] === 0x0a) {
          buf = buf.subarray(2);
        }
        state = 'headers';
        continue;
      }

      if (state === 'headers') {
        const sepIdx = buf.indexOf(headerSepBuf);
        if (sepIdx === -1) {
          if (buf.length > MAX_PART_HEADER_BYTES) {
            // Skip malformed oversized part header
            activeField = null;
            state = 'body';
          }
          return;
        }
        const headerText = buf.subarray(0, sepIdx).toString('latin1');
        buf = buf.subarray(sepIdx + headerSepBuf.length);
        const {fieldName, isFile} = parsePartDisposition(headerText);
        activeField =
          !isFile && fieldName && ALLOWED_TEXT_FIELDS.has(fieldName)
            ? fieldName
            : null;
        activeFieldChunks = [];
        activeFieldBytes = 0;
        state = 'body';
        continue;
      }

      if (state === 'body') {
        const nextIdx = buf.indexOf(delimiterBuf);
        if (nextIdx === -1) {
          // Flush safe prefix while keeping overlap for partial boundary
          const safeLen = Math.max(0, buf.length - (delimiterBuf.length + 2));
          if (safeLen > 0) {
            appendActiveFieldBytes(buf.subarray(0, safeLen));
            buf = buf.subarray(safeLen);
          }
          return;
        }
        appendActiveFieldBytes(buf.subarray(0, nextIdx));
        flushActiveField();
        buf = buf.subarray(nextIdx + delimiterBuf.length);
        if (buf.length < 2) {
          buf = Buffer.concat([delimiterBuf, buf]);
          state = 'preamble';
          return;
        }
        if (buf[0] === 0x2d && buf[1] === 0x2d) {
          state = 'done';
          return;
        }
        if (buf[0] === 0x0d && buf[1] === 0x0a) {
          buf = buf.subarray(2);
        }
        state = 'headers';
      }
    }
  };

  return await new Promise((resolve, reject) => {
    if (req.readableEnded) {
      resolve({fields, exceededLimit: false});
      return;
    }

    req.on('data', (chunk: Buffer | string) => {
      if (exceededLimit) {
        return;
      }
      const bytes =
        typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      totalBytes += bytes.length;
      if (totalBytes > MAX_SHARE_TARGET_BYTES) {
        exceededLimit = true;
        req.pause();
        resolve({fields: {}, exceededLimit: true});
        return;
      }
      if (state !== 'done') {
        buf = buf.length > 0 ? Buffer.concat([buf, bytes]) : bytes;
        processBuffer();
      }
    });

    req.once('end', () => {
      if (!exceededLimit) {
        flushActiveField();
        resolve({fields, exceededLimit: false});
      }
    });

    req.once('error', err => {
      if (!exceededLimit) {
        reject(err);
      }
    });
  });
}

/**
 * Express POST /share-target fallback for environments where the Service Worker is not yet active.
 * Enforces same-origin via Express 5 `req.host` (trust-proxy aware), payload limits, and
 * streams multipart/form-data text fields (`title`, `text`, `url`) safely.
 */
export async function handleShareTargetFallback(
  req: express.Request,
  res: express.Response,
): Promise<void> {
  const rawOrigin = req.headers.origin;
  const expectedHost = (req.host || req.get('host') || '').toLowerCase();
  if (typeof rawOrigin === 'string' && rawOrigin.trim().length > 0) {
    if (rawOrigin.trim().toLowerCase() === 'null') {
      res.status(403).json({error: 'Forbidden: Invalid Origin header'});
      return;
    }
    try {
      const parsedOrigin = new URL(rawOrigin);
      if (expectedHost && parsedOrigin.host.toLowerCase() !== expectedHost) {
        res
          .status(403)
          .json({error: 'Forbidden: Cross-origin share target request'});
        return;
      }
    } catch {
      res.status(403).json({error: 'Forbidden: Invalid Origin header'});
      return;
    }
  }

  const contentLength = Number(req.headers['content-length'] || 0);
  if (
    Number.isFinite(contentLength) &&
    contentLength > MAX_SHARE_TARGET_BYTES
  ) {
    res.status(413).json({error: 'Payload Too Large'});
    return;
  }

  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (
    contentType &&
    !contentType.includes('multipart/form-data') &&
    !contentType.includes('application/x-www-form-urlencoded') &&
    !contentType.includes('application/json')
  ) {
    res.status(415).json({error: 'Unsupported Media Type'});
    return;
  }

  let body: Record<string, unknown> =
    req.body && typeof req.body === 'object'
      ? (req.body as Record<string, unknown>)
      : {};

  if (
    contentType.includes('multipart/form-data') &&
    Object.keys(body).length === 0
  ) {
    const extracted = await extractMultipartTextFields(
      req,
      String(req.headers['content-type'] || ''),
    );
    if (extracted.exceededLimit) {
      res.status(413).json({error: 'Payload Too Large'});
      return;
    }
    body = extracted.fields;
  }

  const params = new URLSearchParams({fallback: '1'});
  const safeTitle =
    typeof body.title === 'string' ? body.title.trim().slice(0, 500) : '';
  const safeText =
    typeof body.text === 'string' ? body.text.trim().slice(0, 2000) : '';
  const safeUrl =
    typeof body.url === 'string' ? body.url.trim().slice(0, 2048) : '';
  if (safeTitle) {
    params.set('title', safeTitle);
  }
  if (safeText) {
    params.set('text', safeText);
  }
  if (safeUrl) {
    params.set('url', safeUrl);
  }
  res.redirect(303, `/share-target?${params.toString()}`);
}
