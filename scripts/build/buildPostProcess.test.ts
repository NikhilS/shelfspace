// @vitest-environment node
import {afterEach, describe, expect, it} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  type BundleChunkLike,
  collectOfflineChunkUrlsFromBundle,
  precompressDistAssets,
  writeOfflineChunksManifest,
} from './buildPostProcess';
import {stampServiceWorkerFile} from './swBuildVersion';

describe('buildPostProcess — offline-chunks.json manifest & pre-compression', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  });

  it('collects core offline route chunks and transitive static deps while excluding ZXing and Admin chunks', () => {
    const fakeBundle: Record<string, BundleChunkLike> = {
      'assets/index-aaa.js': {
        type: 'chunk',
        fileName: 'assets/index-aaa.js',
        isEntry: true,
        facadeModuleId: '/repo/src/main.tsx',
        imports: ['assets/vendor-react-bbb.js'],
        viteMetadata: {importedCss: new Set(['assets/index-ccc.css'])},
      },
      'assets/vendor-react-bbb.js': {
        type: 'chunk',
        fileName: 'assets/vendor-react-bbb.js',
        imports: [],
      },
      'assets/ReadingRoomView-ddd.js': {
        type: 'chunk',
        fileName: 'assets/ReadingRoomView-ddd.js',
        facadeModuleId: '/repo/src/pages/ReadingRoomView.tsx',
        imports: ['assets/shared-eee.js'],
      },
      'assets/shared-eee.js': {
        type: 'chunk',
        fileName: 'assets/shared-eee.js',
        imports: [],
      },
      'assets/AdminView-fff.js': {
        type: 'chunk',
        fileName: 'assets/AdminView-fff.js',
        facadeModuleId: '/repo/src/pages/AdminView.tsx',
        imports: ['assets/vendor-zxing-ggg.js'],
      },
      'assets/vendor-zxing-ggg.js': {
        type: 'chunk',
        fileName: 'assets/vendor-zxing-ggg.js',
        imports: [],
      },
      'assets/index-ccc.css': {
        type: 'asset',
        fileName: 'assets/index-ccc.css',
      },
    };

    const chunks = collectOfflineChunkUrlsFromBundle(fakeBundle);
    expect(chunks).toContain('/assets/index-aaa.js');
    expect(chunks).toContain('/assets/vendor-react-bbb.js');
    expect(chunks).toContain('/assets/index-ccc.css');
    expect(chunks).toContain('/assets/ReadingRoomView-ddd.js');
    expect(chunks).toContain('/assets/shared-eee.js');
    expect(chunks).toContain('/boot-recovery.js');
    expect(chunks).toContain('/manifest.webmanifest');
    expect(chunks).not.toContain('/assets/AdminView-fff.js');
    expect(chunks).not.toContain('/assets/vendor-zxing-ggg.js');
  });

  it('pre-compresses compressible dist assets to .br and .gz while keeping SW digest invariant', () => {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'shelfspace-post-'));
    tempDirs.push(tmpDist);
    fs.mkdirSync(path.join(tmpDist, 'assets'), {recursive: true});

    const jsPayload = 'export const books = '.concat(
      JSON.stringify(
        Array.from({length: 60}, (_, idx) => ({
          id: `book-${idx}`,
          title: `Archival Volume ${idx}`,
        })),
      ),
      ';\n',
    );
    fs.writeFileSync(
      path.join(tmpDist, 'index.html'),
      '<!doctype html><html><body><div id="root"></div></body></html>',
    );
    fs.writeFileSync(
      path.join(tmpDist, 'sw.js'),
      "const CACHE_VERSION = 'v2';\n",
    );
    fs.writeFileSync(
      path.join(tmpDist, 'assets', 'app-123.js'),
      jsPayload,
      'utf-8',
    );
    fs.writeFileSync(path.join(tmpDist, 'assets', 'tiny.js'), 'export {};');
    fs.writeFileSync(
      path.join(tmpDist, 'assets', 'app-123.js.map'),
      '{"version":3,"mappings":"AAAA".repeat(200)}',
    );

    writeOfflineChunksManifest(tmpDist, ['/assets/app-123.js']);
    const beforePrecompress = stampServiceWorkerFile(tmpDist);

    const summary = precompressDistAssets(tmpDist);
    expect(summary.brotliCreated).toBeGreaterThanOrEqual(1);
    expect(summary.gzipCreated).toBeGreaterThanOrEqual(1);

    const brPath = path.join(tmpDist, 'assets', 'app-123.js.br');
    const gzPath = path.join(tmpDist, 'assets', 'app-123.js.gz');
    expect(fs.existsSync(brPath)).toBe(true);
    expect(fs.existsSync(gzPath)).toBe(true);
    expect(
      zlib.brotliDecompressSync(fs.readFileSync(brPath)).toString('utf-8'),
    ).toBe(jsPayload);
    expect(zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf-8')).toBe(
      jsPayload,
    );

    // Must skip tiny files (<512B), sourcemaps, index.html, and sw.js
    expect(fs.existsSync(path.join(tmpDist, 'assets', 'tiny.js.br'))).toBe(
      false,
    );
    expect(
      fs.existsSync(path.join(tmpDist, 'assets', 'app-123.js.map.br')),
    ).toBe(false);
    expect(fs.existsSync(path.join(tmpDist, 'index.html.br'))).toBe(false);
    expect(fs.existsSync(path.join(tmpDist, 'sw.js.br'))).toBe(false);

    // Re-stamping SW after pre-compression produces the EXACT same digest
    const afterPrecompress = stampServiceWorkerFile(tmpDist);
    expect(afterPrecompress.digest).toBe(beforePrecompress.digest);
  });
});
