import express from 'express';
import fs from 'fs';
import path from 'path';
import type {PublicRuntimeConfig} from '../types/publicRuntimeConfig';
import {getPublicRuntimeConfigFromEnv} from './config/env';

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

function matchesBlockedArtifactPath(candidate: string): boolean {
  const lower = candidate.toLowerCase();
  if (lower.endsWith('.map')) {
    return true;
  }
  const baseName = path.posix.basename(lower);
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
 * Blocks source maps and server bundles from ever being served out of static hosting,
 * even if a stale or misconfigured artifact exists inside `dist/` or is requested via
 * percent-encoded URL characters (e.g. `/%73erver.cjs`, `/server.cjs.ma%70`).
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
 * Serializes ONLY public browser runtime config into an XSS-safe inline `<script>` tag
 * escaping `<`, `>`, `&`, U+2028, and U+2029 so untrusted characters can never break out
 * of `<script>` context.
 */
export function serializePublicRuntimeConfigScript(
  config: PublicRuntimeConfig,
): string {
  const safeJson = JSON.stringify(config)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `<script>window.__BOOKISH_PUBLIC_CONFIG__=${safeJson};</script>`;
}

/**
 * Synchronously injects `window.__BOOKISH_PUBLIC_CONFIG__` into HTML `<head>` so
 * client bundles read runtime overrides before Firebase / Maps initialization.
 */
export function injectPublicRuntimeConfigHtml(
  rawHtml: string,
  config: PublicRuntimeConfig,
): string {
  const scriptTag = serializePublicRuntimeConfigScript(config);
  const headOpenMatch = rawHtml.match(/<head[^>]*>/i);
  if (headOpenMatch && headOpenMatch.index !== undefined) {
    const insertIdx = headOpenMatch.index + headOpenMatch[0].length;
    return `${rawHtml.slice(0, insertIdx)}\n    ${scriptTag}${rawHtml.slice(insertIdx)}`;
  }
  const headCloseIdx = rawHtml.toLowerCase().indexOf('</head>');
  if (headCloseIdx >= 0) {
    return `${rawHtml.slice(0, headCloseIdx)}    ${scriptTag}\n  ${rawHtml.slice(headCloseIdx)}`;
  }
  return `${scriptTag}\n${rawHtml}`;
}

/**
 * Mounts hardened production static asset serving and SPA fallback routing.
 * Explicitly refuses to serve `*.map` files and `server.*` bundles, and injects
 * `window.__BOOKISH_PUBLIC_CONFIG__` synchronously on BOTH `GET /index.html`
 * (mounted before `express.static`) and the SPA fallback (`GET /` and client routes).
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
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader(
      'Cache-Control',
      'no-store, no-cache, must-revalidate, max-age=0',
    );
    const rendered = injectPublicRuntimeConfigHtml(
      readIndexTemplate(),
      getPublicRuntimeConfig(),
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
  // always receive runtime-injected `window.__BOOKISH_PUBLIC_CONFIG__`.
  app.get(['/', '/index.html'], (req, res, next) => {
    try {
      sendInjectedIndexHtml(req, res);
    } catch (err) {
      next(err);
    }
  });

  app.use(
    express.static(distPath, {
      index: false,
      setHeaders: (res, filePath) => {
        if (
          filePath.endsWith('.html') ||
          filePath.endsWith('sw.js') ||
          filePath.endsWith('.webmanifest')
        ) {
          res.setHeader(
            'Cache-Control',
            'no-store, no-cache, must-revalidate, max-age=0',
          );
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }),
  );

  app.get('/{*splat}', (req, res, next) => {
    const url = req.originalUrl || req.url;
    const parsedPath = url.split('?')[0];
    const ext = path.extname(parsedPath).toLowerCase();
    if (isMissingStaticAssetRequest(parsedPath, ext)) {
      console.warn(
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
