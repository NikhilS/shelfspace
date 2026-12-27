import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DIST_DIR = path.resolve(process.cwd(), 'dist');
const ASSETS_DIR = path.join(DIST_DIR, 'assets');

// Automated Phase 4 CI performance ceilings
const BUDGETS = {
  indexHtmlMaxRawBytes: 8 * 1024, // < 8 KB raw no-store HTML shell
  entryExclFirebaseMaxGzBytes: 235 * 1024, // Root entry JS + CSS excl. vendor-firebase
  appEntryJsMaxGzBytes: 60 * 1024, // Main index-*.js chunk
  appEntryCssMaxGzBytes: 35 * 1024, // Main index-*.css chunk
  lazyRouteMaxGzBytes: 300 * 1024, // Any single lazy route/vendor chunk (excl. scanner/worker)
};

const LAZY_CHUNK_BUDGET_EXCLUDED_PATTERNS = [/vendor-zxing/i, /umap\.worker/i];
const FORBIDDEN_OFFLINE_MANIFEST_PATTERNS = [
  /vendor-zxing/i,
  /vendor-maplibre/i,
  /maplibre-gl-worker/i,
  /AdminView/i,
  /\.map$/i,
];

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function gzipByteLength(filePath) {
  const gzCompanion = `${filePath}.gz`;
  if (fs.existsSync(gzCompanion)) {
    return fs.statSync(gzCompanion).size;
  }
  return zlib.gzipSync(fs.readFileSync(filePath), {level: 9}).byteLength;
}

function main() {
  const failures = [];

  const indexHtmlPath = path.join(DIST_DIR, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    console.error(
      '[budget:check] dist/index.html not found. Run `npm run build` first.',
    );
    process.exit(1);
  }

  const indexHtml = fs.readFileSync(indexHtmlPath, 'utf-8');
  const indexHtmlBytes = Buffer.byteLength(indexHtml, 'utf-8');
  if (indexHtmlBytes > BUDGETS.indexHtmlMaxRawBytes) {
    failures.push(
      `dist/index.html raw size ${indexHtmlBytes} B exceeds budget ${BUDGETS.indexHtmlMaxRawBytes} B (${formatKb(BUDGETS.indexHtmlMaxRawBytes)})`,
    );
  }

  const entryAssetPaths = Array.from(
    new Set(
      [...indexHtml.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(
        match => match[1],
      ),
    ),
  );

  let totalEntryGz = 0;
  let entryExclFirebaseGz = 0;
  let appEntryJsGz = 0;
  let appEntryCssGz = 0;

  for (const webPath of entryAssetPaths) {
    const fileName = path.basename(webPath);
    const fullPath = path.join(ASSETS_DIR, fileName);
    if (!fs.existsSync(fullPath)) {
      failures.push(
        `Entry asset referenced by dist/index.html is missing: ${webPath}`,
      );
      continue;
    }
    const gzBytes = gzipByteLength(fullPath);
    totalEntryGz += gzBytes;
    if (!fileName.startsWith('vendor-firebase')) {
      entryExclFirebaseGz += gzBytes;
    }
    if (/^index-.*\.js$/.test(fileName)) {
      appEntryJsGz += gzBytes;
    }
    if (/^index-.*\.css$/.test(fileName)) {
      appEntryCssGz += gzBytes;
    }
  }

  if (entryExclFirebaseGz > BUDGETS.entryExclFirebaseMaxGzBytes) {
    failures.push(
      `Root entry JS+CSS (excl. Firebase) ${formatKb(entryExclFirebaseGz)} exceeds budget ${formatKb(BUDGETS.entryExclFirebaseMaxGzBytes)}`,
    );
  }
  if (appEntryJsGz > BUDGETS.appEntryJsMaxGzBytes) {
    failures.push(
      `App entry chunk index-*.js ${formatKb(appEntryJsGz)} exceeds budget ${formatKb(BUDGETS.appEntryJsMaxGzBytes)}`,
    );
  }
  if (appEntryCssGz > BUDGETS.appEntryCssMaxGzBytes) {
    failures.push(
      `App stylesheet index-*.css ${formatKb(appEntryCssGz)} exceeds budget ${formatKb(BUDGETS.appEntryCssMaxGzBytes)}`,
    );
  }

  const entrySet = new Set(entryAssetPaths.map(p => path.basename(p)));
  let largestLazy = {name: 'none', gz: 0};
  let precompressedAssetsCount = 0;

  for (const fileName of fs.readdirSync(ASSETS_DIR)) {
    if (fileName.endsWith('.br') || fileName.endsWith('.gz')) {
      continue;
    }
    const fullPath = path.join(ASSETS_DIR, fileName);
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) {
      continue;
    }
    const ext = path.extname(fileName).toLowerCase();
    if (ext === '.map') {
      failures.push(
        `Unexpected sourcemap found inside dist/assets/: ${fileName}`,
      );
      continue;
    }
    if (
      (ext === '.js' || ext === '.css' || ext === '.svg') &&
      stat.size >= 512
    ) {
      if (
        !fs.existsSync(`${fullPath}.br`) ||
        !fs.existsSync(`${fullPath}.gz`)
      ) {
        failures.push(
          `Missing .br/.gz pre-compressed companion for dist/assets/${fileName}`,
        );
      } else {
        precompressedAssetsCount += 1;
      }
    }

    if (ext === '.js' && !entrySet.has(fileName)) {
      const isExcluded = LAZY_CHUNK_BUDGET_EXCLUDED_PATTERNS.some(p =>
        p.test(fileName),
      );
      const gzBytes = gzipByteLength(fullPath);
      if (!isExcluded && gzBytes > largestLazy.gz) {
        largestLazy = {name: fileName, gz: gzBytes};
      }
      if (!isExcluded && gzBytes > BUDGETS.lazyRouteMaxGzBytes) {
        failures.push(
          `Lazy chunk ${fileName} (${formatKb(gzBytes)} gz) exceeds budget ${formatKb(BUDGETS.lazyRouteMaxGzBytes)}`,
        );
      }
    }
  }

  const offlineManifestPath = path.join(DIST_DIR, 'offline-chunks.json');
  if (!fs.existsSync(offlineManifestPath)) {
    failures.push('Missing dist/offline-chunks.json build manifest');
  } else {
    const manifest = JSON.parse(fs.readFileSync(offlineManifestPath, 'utf-8'));
    if (
      manifest.version !== 1 ||
      !Array.isArray(manifest.chunks) ||
      manifest.chunks.length === 0
    ) {
      failures.push(
        'dist/offline-chunks.json has invalid schema or empty chunks list',
      );
    } else {
      for (const webPath of manifest.chunks) {
        if (FORBIDDEN_OFFLINE_MANIFEST_PATTERNS.some(p => p.test(webPath))) {
          failures.push(
            `Forbidden chunk found in offline-chunks.json: ${webPath}`,
          );
        }
        const diskPath = path.join(DIST_DIR, webPath.replace(/^\/+/, ''));
        if (!fs.existsSync(diskPath)) {
          failures.push(
            `Chunk listed in offline-chunks.json does not exist in dist/: ${webPath}`,
          );
        }
      }
    }
  }

  console.log(
    [
      '[budget:check] Production bundle & offline artifact report:',
      `  • dist/index.html:            ${indexHtmlBytes} B (${formatKb(indexHtmlBytes)}) / budget ${formatKb(BUDGETS.indexHtmlMaxRawBytes)}`,
      `  • Root entry JS+CSS (total):  ${formatKb(totalEntryGz)} gz`,
      `  • Root entry (excl Firebase): ${formatKb(entryExclFirebaseGz)} gz / budget ${formatKb(BUDGETS.entryExclFirebaseMaxGzBytes)}`,
      `  • App entry JS / CSS:         ${formatKb(appEntryJsGz)} / ${formatKb(appEntryCssGz)} gz`,
      `  • Largest lazy chunk:         ${largestLazy.name} (${formatKb(largestLazy.gz)} gz) / budget ${formatKb(BUDGETS.lazyRouteMaxGzBytes)}`,
      `  • Pre-compressed (.br+.gz):   ${precompressedAssetsCount} assets verified`,
    ].join('\n'),
  );

  if (failures.length > 0) {
    console.error('\n[budget:check] FAILED:');
    for (const failure of failures) {
      console.error(`  ✗ ${failure}`);
    }
    process.exit(1);
  }
  console.log(
    '[budget:check] PASS — all bundle, HTML, pre-compression, and offline manifest budgets met.',
  );
}

main();
