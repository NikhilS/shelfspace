import express from 'express';
import path from 'path';

export interface ProductionStaticOptions {
  distPath: string;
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

/**
 * Blocks source maps and server bundles from ever being served out of static hosting,
 * even if a stale or misconfigured artifact exists inside `dist/`.
 */
export function isBlockedProductionArtifactPath(parsedPath: string): boolean {
  const lower = parsedPath.toLowerCase();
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
 * Mounts hardened production static asset serving and SPA fallback routing.
 * Explicitly refuses to serve `*.map` files and `server.*` bundles.
 */
export function mountProductionStaticRoutes(
  app: express.Express,
  options: ProductionStaticOptions,
): void {
  const {distPath, recordDiagnosticBootLog} = options;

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

  app.get('/{*splat}', (req, res) => {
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
    if (typeof req.query._cb === 'string' && req.query._cb.length > 0) {
      res.setHeader('Clear-Site-Data', '"cache"');
    }
    res.setHeader(
      'Cache-Control',
      'no-store, no-cache, must-revalidate, max-age=0',
    );
    res.sendFile(path.join(distPath, 'index.html'));
  });
}
