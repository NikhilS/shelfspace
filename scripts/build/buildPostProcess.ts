import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export interface BundleChunkLike {
  type: 'chunk' | 'asset';
  fileName: string;
  isEntry?: boolean;
  facadeModuleId?: string | null;
  imports?: string[];
  viteMetadata?: {
    importedCss?: Set<string> | string[];
  };
}

export interface OfflineChunksManifest {
  version: 1;
  chunks: string[];
}

export interface PrecompressSummary {
  filesScanned: number;
  brotliCreated: number;
  gzipCreated: number;
}

const CORE_OFFLINE_MODULE_PATTERNS: readonly RegExp[] = [
  /\/src\/pages\/ReadingRoomView\.tsx$/,
  /\/src\/pages\/LibraryView\.tsx$/,
  /\/src\/pages\/BookDetailsView\.tsx$/,
  /\/src\/pages\/ConstellationView\.tsx$/,
  /\/src\/pages\/constellation\/ConstellationChart\.tsx$/,
  /\/src\/pages\/TimelineView\.tsx$/,
  /\/src\/pages\/WorldMapView\.tsx$/,
  /\/src\/pages\/ShareTargetView\.tsx$/,
  /\/src\/pages\/ReadSwipeView\.tsx$/,
  /\/src\/components\/account\/UserProfileDialog\.tsx$/,
  /\/src\/components\/layout\/CommandPaletteDialog\.tsx$/,
  /\/src\/components\/layout\/OfflineSyncDialog\.tsx$/,
  /\/src\/components\/book\/ExportBooksDialog\.tsx$/,
  /\/src\/components\/book\/LibraryHeroArtStage\.tsx$/,
  /\/src\/components\/ui\/lazy-markdown\.tsx$/,
  /\/src\/components\/ui\/empty-state-illustrations\.tsx$/,
  /\/src\/components\/ui\/workbench-spot-illustrations\.tsx$/,
  /\/src\/lib\/motionFeatures\.ts$/,
  /\/src\/lib\/offline-outbox\/index\.ts$/,
];

const EXCLUDED_OFFLINE_CHUNK_PATTERNS: readonly RegExp[] = [
  /vendor-zxing/i,
  /vendor-maplibre/i,
  /maplibre-gl-worker/i,
  /AdminView/i,
  /DevelopersView/i,
  /OauthAuthorizeView/i,
  /AddBookView/i,
  /ShelfCareView/i,
  /StagingView/i,
  /BulkImport/i,
  /CameraScanner/i,
  /ScanIsbnTab/i,
];

const PRECOMPRESS_MIN_BYTES = 512;
const COMPRESSIBLE_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.css',
  '.svg',
  '.json',
  '.webmanifest',
  '.txt',
]);

function normalizeSlashPath(fileName: string): string {
  const cleaned = fileName.replace(/\\/g, '/').replace(/^\/+/, '');
  return `/${cleaned}`;
}

function isExcludedOfflineChunk(fileName: string): boolean {
  return EXCLUDED_OFFLINE_CHUNK_PATTERNS.some(pattern =>
    pattern.test(fileName),
  );
}

/**
 * Computes the deterministic list of core offline-browsable bundle assets from a Rollup/Rolldown
 * `generateBundle` output map by walking static `imports` and `importedCss` from the root entry
 * plus core offline reader routes, while excluding heavy online-only modules (e.g. ZXing/Admin).
 */
export function collectOfflineChunkUrlsFromBundle(
  bundle: Record<string, BundleChunkLike>,
): string[] {
  const urls = new Set<string>(['/boot-recovery.js', '/manifest.webmanifest']);
  const visitedChunks = new Set<string>();

  const includeChunkAndStaticDeps = (fileName: string) => {
    if (visitedChunks.has(fileName) || isExcludedOfflineChunk(fileName)) {
      return;
    }
    const item = bundle[fileName];
    if (!item || item.type !== 'chunk') {
      return;
    }
    visitedChunks.add(fileName);
    urls.add(normalizeSlashPath(item.fileName));

    const importedCss = item.viteMetadata?.importedCss;
    if (importedCss) {
      for (const cssFile of importedCss) {
        if (!isExcludedOfflineChunk(cssFile)) {
          urls.add(normalizeSlashPath(cssFile));
        }
      }
    }

    for (const dep of item.imports ?? []) {
      includeChunkAndStaticDeps(dep);
    }
  };

  for (const [fileName, item] of Object.entries(bundle)) {
    if (item.type === 'asset') {
      if (fileName.endsWith('.css') && !isExcludedOfflineChunk(fileName)) {
        urls.add(normalizeSlashPath(item.fileName));
      }
      continue;
    }

    const facade = (item.facadeModuleId ?? '').replace(/\\/g, '/');
    const isCoreRoute =
      Boolean(item.isEntry) ||
      CORE_OFFLINE_MODULE_PATTERNS.some(pattern => pattern.test(facade));

    if (isCoreRoute) {
      includeChunkAndStaticDeps(fileName);
    }
  }

  return Array.from(urls).sort();
}

/**
 * Writes `dist/offline-chunks.json` with a deterministic sorted URL list for SW idle warming.
 */
export function writeOfflineChunksManifest(
  distDir: string,
  chunks: string[],
): OfflineChunksManifest {
  const manifest: OfflineChunksManifest = {
    version: 1,
    chunks: Array.from(new Set(chunks)).sort(),
  };
  fs.writeFileSync(
    path.join(distDir, 'offline-chunks.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf-8',
  );
  return manifest;
}

function collectDistFiles(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  const files: string[] = [];
  for (const entry of fs.readdirSync(dirPath, {withFileTypes: true})) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectDistFiles(fullPath));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

/**
 * Pre-compresses static production assets in `dist/` into sibling `.br` (Brotli q11)
 * and `.gz` (Gzip level 9) files so Express serves pre-compressed assets with zero per-request CPU.
 * Skips HTML templates (which receive per-request runtime config/nonce injection), sourcemaps,
 * already-compressed companions, and tiny files below 512 bytes.
 */
export function precompressDistAssets(distDir: string): PrecompressSummary {
  const files = collectDistFiles(distDir);
  let filesScanned = 0;
  let brotliCreated = 0;
  let gzipCreated = 0;

  for (const fullPath of files) {
    const lowerName = path.basename(fullPath).toLowerCase();
    if (
      lowerName.endsWith('.br') ||
      lowerName.endsWith('.gz') ||
      lowerName.endsWith('.map') ||
      lowerName === 'index.html' ||
      lowerName === 'sw.js'
    ) {
      continue;
    }

    const ext = path.extname(lowerName);
    if (!COMPRESSIBLE_EXTENSIONS.has(ext)) {
      continue;
    }

    const raw = fs.readFileSync(fullPath);
    if (raw.byteLength < PRECOMPRESS_MIN_BYTES) {
      continue;
    }

    filesScanned += 1;

    const br = zlib.brotliCompressSync(raw, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
      },
    });
    if (br.byteLength < raw.byteLength) {
      fs.writeFileSync(`${fullPath}.br`, br);
      brotliCreated += 1;
    }

    const gz = zlib.gzipSync(raw, {level: 9});
    if (gz.byteLength < raw.byteLength) {
      fs.writeFileSync(`${fullPath}.gz`, gz);
      gzipCreated += 1;
    }
  }

  return {filesScanned, brotliCreated, gzipCreated};
}
