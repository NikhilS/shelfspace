// @vitest-environment node
import {afterEach, describe, expect, it} from 'vitest';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  isBlockedProductionArtifactPath,
  mountProductionStaticRoutes,
  negotiatePrecompressedEncoding,
} from './productionStatic';
import {securityHeadersMiddleware} from './middleware/securityGateway';

interface RawHttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function sendRawHttpRequest(
  baseUrl: string,
  reqPath: string,
  headers: Record<string, string> = {},
): Promise<RawHttpResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(reqPath, baseUrl);
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers,
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('productionStatic — pre-compressed serving, artifact blocking, and strict nonce CSP', () => {
  const tempDirs: string[] = [];
  const servers: http.Server[] = [];

  afterEach(async () => {
    for (const srv of servers.splice(0)) {
      await new Promise<void>(resolve => {
        srv.close(() => {
          resolve();
        });
      });
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  });

  it('negotiates br over gzip while honoring explicit q=0 exclusions', () => {
    expect(negotiatePrecompressedEncoding('gzip, deflate, br')).toBe('br');
    expect(negotiatePrecompressedEncoding('gzip, deflate')).toBe('gzip');
    expect(negotiatePrecompressedEncoding('br;q=0, gzip;q=1')).toBe('gzip');
    expect(negotiatePrecompressedEncoding('br;q=0, gzip;q=0')).toBeNull();
    expect(negotiatePrecompressedEncoding(undefined)).toBeNull();
  });

  it('blocks sourcemaps, server bundles, Vite metadata, and compressed variants', () => {
    expect(isBlockedProductionArtifactPath('/server.cjs')).toBe(true);
    expect(isBlockedProductionArtifactPath('/server.cjs.br')).toBe(true);
    expect(isBlockedProductionArtifactPath('/server.cjs.map')).toBe(true);
    expect(isBlockedProductionArtifactPath('/assets/index-123.js.map.gz')).toBe(
      true,
    );
    expect(isBlockedProductionArtifactPath('/%73erver.cjs')).toBe(true);
    expect(isBlockedProductionArtifactPath('/.vite/manifest.json')).toBe(true);
    expect(isBlockedProductionArtifactPath('/assets/index-123.js')).toBe(false);
  });

  it('serves pre-compressed .br/.gz assets, caches manifest cleanly, and stamps per-request CSP nonces on HTML', async () => {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'shelfspace-prod-'));
    tempDirs.push(tmpDist);
    fs.mkdirSync(path.join(tmpDist, 'assets'), {recursive: true});

    const jsContent = 'console.log("hello archival bundle");\n'.repeat(40);
    const jsPath = path.join(tmpDist, 'assets', 'app-abc123.js');
    fs.writeFileSync(jsPath, jsContent, 'utf-8');
    fs.writeFileSync(`${jsPath}.br`, zlib.brotliCompressSync(jsContent));
    fs.writeFileSync(`${jsPath}.gz`, zlib.gzipSync(jsContent));

    const manifestJson = JSON.stringify({name: 'book(ish)', start_url: '/'});
    const manifestPath = path.join(tmpDist, 'manifest.webmanifest');
    fs.writeFileSync(manifestPath, manifestJson, 'utf-8');
    fs.writeFileSync(
      `${manifestPath}.br`,
      zlib.brotliCompressSync(manifestJson),
    );

    fs.writeFileSync(
      path.join(tmpDist, 'index.html'),
      '<!doctype html><html><head><script nonce="__CSP_NONCE__">window.__BOOT__=1;</script></head><body><div id="root"></div></body></html>',
      'utf-8',
    );

    const app = express();
    app.use(securityHeadersMiddleware);
    mountProductionStaticRoutes(app, {
      distPath: tmpDist,
      getPublicRuntimeConfig: () => ({}),
    });

    const server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push(server);
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected ephemeral TCP port');
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;

    // 1. HTML receives strict per-request nonce CSP + matching script nonces
    const htmlRes1 = await sendRawHttpRequest(baseUrl, '/');
    const htmlRes2 = await sendRawHttpRequest(baseUrl, '/index.html');
    expect(htmlRes1.status).toBe(200);
    const csp1 = String(htmlRes1.headers['content-security-policy'] ?? '');
    const csp2 = String(htmlRes2.headers['content-security-policy'] ?? '');
    const nonceMatch1 = /'nonce-([^']+)'/.exec(csp1);
    const nonceMatch2 = /'nonce-([^']+)'/.exec(csp2);
    expect(nonceMatch1?.[1]).toBeTruthy();
    expect(nonceMatch2?.[1]).toBeTruthy();
    expect(nonceMatch1?.[1]).not.toBe(nonceMatch2?.[1]);
    expect(csp1).not.toContain("'unsafe-inline';");
    expect(csp1).toContain("object-src 'none'");
    expect(csp1).toContain("base-uri 'none'");

    const htmlBody1 = htmlRes1.body.toString('utf-8');
    expect(htmlBody1).not.toContain('__CSP_NONCE__');
    expect(htmlBody1).toContain(`nonce="${nonceMatch1?.[1]}"`);
    expect(htmlBody1).toContain('window.__BOOKISH_PUBLIC_CONFIG__={}');

    // 2. Brotli asset serving
    const brRes = await sendRawHttpRequest(baseUrl, '/assets/app-abc123.js', {
      'Accept-Encoding': 'gzip, deflate, br',
    });
    expect(brRes.status).toBe(200);
    expect(brRes.headers['content-encoding']).toBe('br');
    expect(String(brRes.headers['vary'] ?? '').toLowerCase()).toContain(
      'accept-encoding',
    );
    expect(brRes.headers['cache-control']).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(zlib.brotliDecompressSync(brRes.body).toString('utf-8')).toBe(
      jsContent,
    );

    // 3. Gzip fallback serving
    const gzRes = await sendRawHttpRequest(baseUrl, '/assets/app-abc123.js', {
      'Accept-Encoding': 'gzip',
    });
    expect(gzRes.status).toBe(200);
    expect(gzRes.headers['content-encoding']).toBe('gzip');
    expect(zlib.gunzipSync(gzRes.body).toString('utf-8')).toBe(jsContent);

    // 4. Clean manifest.webmanifest caching
    const manifestRes = await sendRawHttpRequest(
      baseUrl,
      '/manifest.webmanifest',
      {'Accept-Encoding': 'br'},
    );
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers['content-encoding']).toBe('br');
    expect(manifestRes.headers['cache-control']).toBe(
      'public, max-age=300, must-revalidate',
    );

    // 5. Blocked artifact variants return 404
    const blockedRes = await sendRawHttpRequest(baseUrl, '/server.cjs.br');
    expect(blockedRes.status).toBe(404);
  });
});
