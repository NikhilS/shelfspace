import express from 'express';
import path from 'path';
import fs from 'fs';

// Clean up non-absolute __dirname that tsx leaks into global scope in Node 22+,
// which crashes createRequire in ESM packages like vite-plugin-pwa
if (
  typeof (globalThis as Record<string, unknown>).__dirname === 'string' &&
  !path.isAbsolute((globalThis as Record<string, unknown>).__dirname as string)
) {
  delete (globalThis as Record<string, unknown>).__dirname;
}

import {
  createApiApp,
  getDefaultBackendModules,
  recordDiagnosticBootLog,
} from './src/server/createApiApp';

function isMissingStaticAssetRequest(parsedPath: string, ext: string): boolean {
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

async function startServer() {
  const PORT = 3000;
  const isProd = process.env.NODE_ENV === 'production';
  const serverBootId = Date.now().toString(36);

  console.log(
    `[server] Booting book(ish) server (mode=${isProd ? 'production' : 'development'}, bootId=${serverBootId}, node=${process.version}, pid=${process.pid})`,
  );

  const app = createApiApp({isProd});

  // Vite middleware for development (lazy-memoized and warmed after port 3000 binds so TCP/health probes succeed immediately)
  let viteServerPromise: Promise<import('vite').ViteDevServer> | null = null;
  const getViteServer = (): Promise<import('vite').ViteDevServer> => {
    if (!viteServerPromise) {
      viteServerPromise = import('vite').then(
        async ({createServer: createViteServer}) => {
          const vite = await createViteServer({
            server: {
              middlewareMode: true,
              hmr: false,
              watch: null,
              allowedHosts: true,
            },
            appType: 'custom',
            root: process.cwd(),
          });

          // Pre-warm index.html, Tailwind v4 CSS, and the main entry graph after Vite initializes
          // so the first browser visit after a dev-server restart never stalls on cold compilation.
          void (async () => {
            try {
              const rawHtml = fs.readFileSync(
                path.resolve(process.cwd(), 'index.html'),
                'utf-8',
              );
              await vite.transformIndexHtml('/', rawHtml);
              await Promise.allSettled([
                vite.warmupRequest?.('/src/main.tsx'),
                vite.warmupRequest?.('/src/index.css'),
              ]);
              console.log('[server] Vite entry & Tailwind CSS pipeline warmed');
            } catch (warmupErr) {
              console.warn(
                '[server] Non-fatal Vite warmup warning:',
                warmupErr,
              );
            }
          })();

          return vite;
        },
      );
    }
    return viteServerPromise;
  };

  if (!isProd) {
    // Prevent browsers & mobile WebViews from serving stale 304-cached /src/* module transforms
    // pointing to outdated /node_modules/.vite/deps/* hashes across dev-server restarts.
    app.use((req, res, next) => {
      if (
        req.path.startsWith('/src/') ||
        req.path.startsWith('/@') ||
        req.path === '/index.html'
      ) {
        delete req.headers['if-none-match'];
        delete req.headers['if-modified-since'];
        res.setHeader(
          'Cache-Control',
          'no-store, no-cache, must-revalidate, max-age=0',
        );
      }
      void getViteServer()
        .then(vite => {
          vite.middlewares(req, res, next);
        })
        .catch(next);
    });

    // If a browser with a stale cached index.html or Service Worker requests a missing module/CSS chunk
    // (e.g. /assets/index-OLDHASH.js), return a strict non-cacheable 404 (never 200 fake JS, which poisons
    // Service Worker caches and crashes ES Module named-export linking before recovery code can execute).
    // index.html's capture-phase <script>/<link> error handler catches this 404 in <100ms, purges SW/caches, and reloads.
    app.use((req, res, next) => {
      void (async () => {
        const url = req.originalUrl || req.url;
        const parsedPath = url.split('?')[0];
        const ext = path.extname(parsedPath).toLowerCase();

        if (
          (req.method === 'GET' || req.method === 'HEAD') &&
          isMissingStaticAssetRequest(parsedPath, ext)
        ) {
          console.warn(
            `[server] Missing module/static asset requested (${url}); returning 404 stale-asset signal`,
          );
          recordDiagnosticBootLog({
            source: 'server',
            level: 'STALE_ASSET_404',
            message: `Missing dev asset requested: ${parsedPath}`,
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
          (req.method !== 'GET' && req.method !== 'HEAD') ||
          parsedPath.startsWith('/api/') ||
          parsedPath.startsWith('/trpc') ||
          parsedPath.startsWith('/@') ||
          parsedPath.startsWith('/node_modules/') ||
          (ext && ext !== '.html')
        ) {
          res.status(404).type('text/plain').send(`Not Found: ${parsedPath}`);
          return;
        }
        if (req.method === 'HEAD') {
          res
            .status(200)
            .set({
              'Content-Type': 'text/html',
              'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
            })
            .end();
          return;
        }
        try {
          const vite = await getViteServer();
          let template = fs.readFileSync(
            path.resolve(process.cwd(), 'index.html'),
            'utf-8',
          );
          template = await vite.transformIndexHtml(url, template);
          // Stamp the dev entry module URL per server boot so mobile HTTP caches never reuse stale entry graphs
          template = template.replace(
            'src="/src/main.tsx"',
            `src="/src/main.tsx?b=${serverBootId}"`,
          );
          if (typeof req.query._cb === 'string' && req.query._cb.length > 0) {
            res.setHeader('Clear-Site-Data', '"cache"');
          }
          res
            .status(200)
            .set({
              'Content-Type': 'text/html',
              'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
            })
            .end(template);
        } catch (e) {
          const vite = await getViteServer().catch(() => null);
          vite?.ssrFixStacktrace(e as Error);
          console.error(
            `[server] Error transforming index.html for ${url}:`,
            e,
          );
          next(e);
        }
      })().catch(next);
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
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
            res.setHeader(
              'Cache-Control',
              'public, max-age=31536000, immutable',
            );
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
        recordDiagnosticBootLog({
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

  let activeServer: ReturnType<typeof app.listen> | null = null;
  let shuttingDown = false;

  const shutdownGracefully = () => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    activeServer?.close();
    if (viteServerPromise) {
      void viteServerPromise.then(vite => vite.close()).catch(() => undefined);
    }
  };

  process.once('SIGTERM', shutdownGracefully);
  process.once('SIGINT', shutdownGracefully);

  const listenWithRetry = (retries = 20, delay = 500) => {
    const server = app
      .listen(PORT, '0.0.0.0', () => {
        activeServer = server;
        console.log(`[server] Ready and listening on http://localhost:${PORT}`);

        // Stagger Vite 8 and tRPC/Firebase Admin warmup after port 3000 is bound
        // so TCP/HTTP readiness probes succeed in <150ms without main-thread starvation.
        setImmediate(() => {
          const warmBackend = () => {
            void getDefaultBackendModules().catch(err => {
              console.error('[server] Error pre-warming backend modules:', err);
            });
          };
          if (!isProd) {
            void getViteServer()
              .catch(err => {
                console.error('[server] Error initializing Vite server:', err);
              })
              .finally(warmBackend);
          } else {
            warmBackend();
          }
        });
      })
      .on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && retries > 0 && !shuttingDown) {
          console.warn(
            `[server] Port ${PORT} in use, retrying in ${delay}ms... (${retries} retries left)`,
          );
          setTimeout(() => {
            listenWithRetry(retries - 1, delay);
          }, delay);
        } else {
          console.error(`[server] Failed to bind to port ${PORT}:`, err);
        }
      });
    activeServer = server;
    return server;
  };

  listenWithRetry();
}

startServer().catch(err => {
  console.error('[server] Fatal error starting server:', err);
  process.exit(1);
});
