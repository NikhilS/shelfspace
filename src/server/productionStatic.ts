import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type {PublicRuntimeConfig} from '../types';
import {getPublicRuntimeConfigFromEnv} from './config/env';
import {buildProductionHtmlCsp} from './middleware/securityGateway';
import {serverLogger} from './logging/logger';

const CSP_NONCE_TEMPLATE_PLACEHOLDER = 'nonce="__CSP_NONCE__"';

const STATIC_CONTENT_TYPES: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

export interface ProductionStaticOptions {
  distPath: string;
  getPublicRuntimeConfig?: () => PublicRuntimeConfig;
  recordDiagnosticBootLog?: (entry: {
    source: 'server' | 'client';
    level: string;
    message: string;
    url: string;
  }) => void;
}

export function isMissingStaticAssetRequest(
  parsedPath: string,
  ext: string,
): boolean {
  if (parsedPath.startsWith('/api/') || parsedPath.startsWith('/trpc')) {
    return false;
  }
  return (
    ext === '.js' ||
    ext === '.mjs' ||
    ext === '.css' ||
    ext === '.ts' ||
    ext === '.tsx'
  );
}

function stripCompressionSuffix(candidate: string): string {
  if (candidate.endsWith('.br') || candidate.endsWith('.gz')) {
    return candidate.slice(0, -3);
  }
  return candidate;
}

function matchesBlockedArtifactPath(candidate: string): boolean {
  const lower = candidate.toLowerCase();
  const normalized = stripCompressionSuffix(lower);
  if (
    lower.endsWith('.map') ||
    normalized.endsWith('.map') ||
    lower.includes('/.vite/') ||
    lower.endsWith('/.vite')
  ) {
    return true;
  }
  const baseName = path.posix.basename(normalized);
  if (
    baseName === 'server.cjs' ||
    baseName === 'server.js' ||
    baseName === 'server.mjs' ||
    baseName.startsWith('server.cjs.') ||
    baseName.startsWith('server.js.')
  ) {
    return true;
  }
  return false;
}

/**
 * Blocks source maps, Vite build metadata, and server bundles from ever being served out of
 * static hosting, even if requested via percent-encoded URLs or `.br`/`.gz` suffixes.
 */
export function isBlockedProductionArtifactPath(parsedPath: string): boolean {
  if (matchesBlockedArtifactPath(parsedPath)) {
    return true;
  }
  try {
    const decoded = decodeURIComponent(parsedPath);
    if (decoded !== parsedPath && matchesBlockedArtifactPath(decoded)) {
      return true;
    }
  } catch {
    // Malformed percent-encoding in static path fails closed
    return true;
  }
  return false;
}

/**
 * Selects the best supported pre-compressed encoding (`br` preferred over `gzip`) from an
 * HTTP `Accept-Encoding` header while respecting explicit `;q=0` rejections.
 */
export function negotiatePrecompressedEncoding(
  acceptEncodingHeader: string | undefined,
): 'br' | 'gzip' | null {
  if (!acceptEncodingHeader) {
    return null;
  }
  const parts = acceptEncodingHeader.toLowerCase().split(',');
  let brAllowed = false;
  let gzipAllowed = false;

  for (const rawPart of parts) {
    const [rawName, ...params] = rawPart.trim().split(';');
    const name = rawName?.trim();
    if (name !== 'br' && name !== 'gzip') {
      continue;
    }
    let q = 1;
    for (const param of params) {
      const [k, v] = param.trim().split('=');
      if (k === 'q' && v !== undefined) {
        const parsed = Number.parseFloat(v);
        if (Number.isFinite(parsed)) {
          q = parsed;
        }
      }
    }
    if (q <= 0) {
      continue;
    }
    if (name === 'br') {
      brAllowed = true;
    } else if (name === 'gzip') {
      gzipAllowed = true;
    }
  }

  if (brAllowed) {
    return 'br';
  }
  if (gzipAllowed) {
    return 'gzip';
  }
  return null;
}

/**
 * Serializes ONLY public browser runtime config into an XSS-safe inline `<script>` tag
 * escaping `<`, `>`, `&`, U+2028, and U+2029 so untrusted characters can never break out
 * of `<script>` context.
 */
export function serializePublicRuntimeConfigScript(
  config: PublicRuntimeConfig,
  cspNonce?: string,
): string {
  const safeJson = JSON.stringify(config)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const nonceAttr = cspNonce ? ` nonce="${cspNonce}"` : '';
  return `<script${nonceAttr}>window.__BOOKISH_PUBLIC_CONFIG__=${safeJson};</script>`;
}

/**
 * Synchronously injects `window.__BOOKISH_PUBLIC_CONFIG__` into HTML `<head>` and
 * binds developer-authored template script placeholders to the per-request CSP nonce.
 */
export function injectPublicRuntimeConfigHtml(
  rawHtml: string,
  config: PublicRuntimeConfig,
  cspNonce?: string,
): string {
  const htmlWithNonce = cspNonce
    ? rawHtml.replaceAll(CSP_NONCE_TEMPLATE_PLACEHOLDER, `nonce="${cspNonce}"`)
    : rawHtml.replaceAll(` ${CSP_NONCE_TEMPLATE_PLACEHOLDER}`, '');
  const scriptTag = serializePublicRuntimeConfigScript(config, cspNonce);
  const headOpenMatch = htmlWithNonce.match(/<head[^>]*>/i);
  if (headOpenMatch && headOpenMatch.index !== undefined) {
    const insertIdx = headOpenMatch.index + headOpenMatch[0].length;
    return `${htmlWithNonce.slice(0, insertIdx)}\n    ${scriptTag}${htmlWithNonce.slice(insertIdx)}`;
  }
  const headCloseIdx = htmlWithNonce.toLowerCase().indexOf('</head>');
  if (headCloseIdx >= 0) {
    return `${htmlWithNonce.slice(0, headCloseIdx)}    ${scriptTag}\n  ${htmlWithNonce.slice(headCloseIdx)}`;
  }
  return `${scriptTag}\n${htmlWithNonce}`;
}

function resolveStaticCacheControl(filePath: string): string | null {
  if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
    return 'no-store, no-cache, must-revalidate, max-age=0';
  }
  if (filePath.endsWith('.webmanifest')) {
    return 'public, max-age=300, must-revalidate';
  }
  if (
    filePath.endsWith('offline-chunks.json') ||
    filePath.endsWith('boot-recovery.js')
  ) {
    return 'public, max-age=0, must-revalidate';
  }
  if (filePath.includes(`${path.sep}assets${path.sep}`)) {
    return 'public, max-age=31536000, immutable';
  }
  return null;
}

/**
 * Serves pre-compressed `.br` (Brotli q11) or `.gz` (Gzip level 9) static assets from `dist/`
 * matching the client's `Accept-Encoding` header with zero per-request compression overhead.
 */
function createPrecompressedStaticMiddleware(
  distPath: string,
): express.RequestHandler {
  const normalizedRoot = path.resolve(distPath);
  const rootPrefix = normalizedRoot.endsWith(path.sep)
    ? normalizedRoot
    : `${normalizedRoot}${path.sep}`;
  const existenceCache = new Map<string, {br: boolean; gz: boolean}>();

  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }

    const parsedPath = (req.path || '/').split('?')[0];
    if (
      parsedPath === '/' ||
      parsedPath === '/index.html' ||
      parsedPath === '/sw.js' ||
      parsedPath.startsWith('/api/') ||
      parsedPath.startsWith('/trpc') ||
      parsedPath.endsWith('.br') ||
      parsedPath.endsWith('.gz')
    ) {
      next();
      return;
    }

    const ext = path.extname(parsedPath).toLowerCase();
    const contentType = STATIC_CONTENT_TYPES[ext];
    if (!contentType) {
      next();
      return;
    }

    const preferredEncoding = negotiatePrecompressedEncoding(
      typeof req.headers['accept-encoding'] === 'string'
        ? req.headers['accept-encoding']
        : undefined,
    );
    if (!preferredEncoding) {
      next();
      return;
    }

    let decodedRelative: string;
    try {
      decodedRelative = decodeURIComponent(parsedPath).replace(/^\/+/, '');
    } catch {
      next();
      return;
    }

    const candidatePath = path.resolve(normalizedRoot, decodedRelative);
    if (!candidatePath.startsWith(rootPrefix)) {
      next();
      return;
    }

    let availability = existenceCache.get(candidatePath);
    if (!availability) {
      availability = {
        br: fs.existsSync(`${candidatePath}.br`),
        gz: fs.existsSync(`${candidatePath}.gz`),
      };
      existenceCache.set(candidatePath, availability);
    }

    const chosenEncoding =
      preferredEncoding === 'br' && availability.br
        ? 'br'
        : availability.gz
          ? 'gzip'
          : null;
    if (!chosenEncoding) {
      next();
      return;
    }

    const compressedFilePath = `${candidatePath}.${chosenEncoding === 'br' ? 'br' : 'gz'}`;
    res.setHeader('Content-Encoding', chosenEncoding);
    res.setHeader('Content-Type', contentType);
    res.vary('Accept-Encoding');
    const cacheControl = resolveStaticCacheControl(candidatePath);
    if (cacheControl) {
      res.setHeader('Cache-Control', cacheControl);
    }
    res.sendFile(compressedFilePath, err => {
      if (err && !res.headersSent) {
        res.removeHeader('Content-Encoding');
        next();
      }
    });
  };
}

/**
 * Mounts hardened production static asset serving and SPA fallback routing.
 * Explicitly refuses to serve `*.map` files and `server.*` bundles, negotiates pre-compressed
 * `.br`/`.gz` assets before `express.static`, and injects per-request CSP nonces plus
 * `window.__BOOKISH_PUBLIC_CONFIG__` synchronously on BOTH `GET /index.html` and SPA routes.
 */
export function mountProductionStaticRoutes(
  app: express.Express,
  options: ProductionStaticOptions,
): void {
  const {
    distPath,
    getPublicRuntimeConfig = () => getPublicRuntimeConfigFromEnv(process.env),
    recordDiagnosticBootLog,
  } = options;
  const indexHtmlPath = path.join(distPath, 'index.html');
  let cachedIndexTemplate: string | null = null;

  const readIndexTemplate = (): string => {
    if (cachedIndexTemplate === null) {
      cachedIndexTemplate = fs.readFileSync(indexHtmlPath, 'utf-8');
    }
    return cachedIndexTemplate;
  };

  const sendInjectedIndexHtml = (
    req: express.Request,
    res: express.Response,
  ): void => {
    if (typeof req.query._cb === 'string' && req.query._cb.length > 0) {
      res.setHeader('Clear-Site-Data', '"cache"');
    }
    const cspNonce = crypto.randomBytes(16).toString('base64');
    const allowLocalEmulators = Boolean(
      process.env.FIREBASE_AUTH_EMULATOR_HOST ||
      process.env.FIRESTORE_EMULATOR_HOST,
    );
    res.setHeader(
      'Content-Security-Policy',
      buildProductionHtmlCsp(cspNonce, {allowLocalEmulators}),
    );
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader(
      'Cache-Control',
      'no-store, no-cache, must-revalidate, max-age=0',
    );
    const rendered = injectPublicRuntimeConfigHtml(
      readIndexTemplate(),
      getPublicRuntimeConfig(),
      cspNonce,
    );
    res.status(200).send(rendered);
  };

  app.use((req, res, next) => {
    const rawUrl = req.originalUrl || req.url;
    const parsedPath = rawUrl.split('?')[0];
    if (isBlockedProductionArtifactPath(parsedPath)) {
      res
        .status(404)
        .set({
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        })
        .send(`Not Found: ${parsedPath}`);
      return;
    }
    next();
  });

  // Mount BEFORE express.static so direct requests for `/index.html` and `/`
  // always receive runtime-injected `window.__BOOKISH_PUBLIC_CONFIG__` and CSP nonce.
  app.get(['/', '/index.html'], (req, res, next) => {
    try {
      sendInjectedIndexHtml(req, res);
    } catch (err) {
      next(err);
    }
  });

  app.use(createPrecompressedStaticMiddleware(distPath));

  app.use(
    express.static(distPath, {
      index: false,
      setHeaders: (res, filePath) => {
        const cacheControl = resolveStaticCacheControl(filePath);
        if (cacheControl) {
          res.setHeader('Cache-Control', cacheControl);
        }
      },
    }),
  );

  app.get('/{*splat}', (req, res, next) => {
    const url = req.originalUrl || req.url;
    const parsedPath = url.split('?')[0];
    const ext = path.extname(parsedPath).toLowerCase();
    if (isMissingStaticAssetRequest(parsedPath, ext)) {
      serverLogger.warn(
        `[server] Missing production asset requested (${url}); returning 404 stale-asset signal`,
      );
      recordDiagnosticBootLog?.({
        source: 'server',
        level: 'STALE_ASSET_404',
        message: `Missing production asset requested: ${parsedPath}`,
        url,
      });
      res
        .status(404)
        .set({
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          'X-Bookish-Stale-Asset': '1',
        })
        .send(`Stale or missing asset: ${parsedPath}`);
      return;
    }
    if (
      parsedPath.startsWith('/api/') ||
      parsedPath.startsWith('/trpc') ||
      (ext && ext !== '.html')
    ) {
      res.status(404).type('text/plain').send(`Not Found: ${parsedPath}`);
      return;
    }
    try {
      sendInjectedIndexHtml(req, res);
    } catch (err) {
      next(err);
    }
  });
}
