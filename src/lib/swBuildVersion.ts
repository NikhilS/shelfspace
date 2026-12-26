import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const CACHE_VERSION_PATTERN = /const CACHE_VERSION = '[^']+';/;
const CANONICAL_SW_VERSION_PLACEHOLDER = "const CACHE_VERSION = '__DIGEST__';";

function collectFilesRecursively(dirPath: string, rootDir: string): string[] {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  const collected: string[] = [];
  for (const entry of fs.readdirSync(dirPath, {withFileTypes: true})) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collected.push(...collectFilesRecursively(fullPath, rootDir));
    } else if (entry.isFile()) {
      const lower = entry.name.toLowerCase();
      if (lower.endsWith('.br') || lower.endsWith('.gz')) {
        continue;
      }
      collected.push(path.relative(rootDir, fullPath).replace(/\\/g, '/'));
    }
  }
  return collected.sort();
}

/**
 * Computes a deterministic 10-character SHA-256 build digest across:
 *   - `dist/index.html`
 *   - `dist/sw.js` (with `CACHE_VERSION` normalized so repeated runs are idempotent)
 *   - `dist/manifest.webmanifest`
 *   - all built files under `dist/assets/`
 */
export function computeServiceWorkerBuildDigest(distDir: string): string {
  const hash = crypto.createHash('sha256');
  let hashedAnyFile = false;

  const topLevelInputs = [
    'index.html',
    'sw.js',
    'manifest.webmanifest',
    'boot-recovery.js',
    'offline-chunks.json',
  ];
  for (const relPath of topLevelInputs) {
    const fullPath = path.join(distDir, relPath);
    if (!fs.existsSync(fullPath)) {
      continue;
    }
    hashedAnyFile = true;
    hash.update(`file:${relPath}\n`);
    if (relPath === 'sw.js') {
      const normalizedSw = fs
        .readFileSync(fullPath, 'utf-8')
        .replace(CACHE_VERSION_PATTERN, CANONICAL_SW_VERSION_PLACEHOLDER);
      hash.update(normalizedSw);
    } else {
      hash.update(fs.readFileSync(fullPath));
    }
    hash.update('\n');
  }

  const assetsDir = path.join(distDir, 'assets');
  const assetRelPaths = collectFilesRecursively(assetsDir, distDir);
  for (const relPath of assetRelPaths) {
    const fullPath = path.join(distDir, relPath);
    hashedAnyFile = true;
    hash.update(`asset:${relPath}\n`);
    hash.update(fs.readFileSync(fullPath));
    hash.update('\n');
  }

  if (!hashedAnyFile) {
    hash.update(String(Date.now()));
  }

  return hash.digest('hex').slice(0, 10);
}

export interface StampedServiceWorkerResult {
  stamped: boolean;
  digest: string;
  cacheVersion: string;
}

/**
 * Stamps `dist/sw.js` `CACHE_VERSION` with `v2-<digest>` computed from `index.html`,
 * `sw.js`, `manifest.webmanifest`, and all `dist/assets/*` files.
 */
export function stampServiceWorkerFile(
  distDir: string,
): StampedServiceWorkerResult {
  const swDistPath = path.join(distDir, 'sw.js');
  if (!fs.existsSync(swDistPath)) {
    return {stamped: false, digest: '', cacheVersion: ''};
  }
  const digest = computeServiceWorkerBuildDigest(distDir);
  const cacheVersion = `v2-${digest}`;
  const rawSw = fs.readFileSync(swDistPath, 'utf-8');
  const stampedSw = rawSw.replace(
    CACHE_VERSION_PATTERN,
    `const CACHE_VERSION = '${cacheVersion}';`,
  );
  fs.writeFileSync(swDistPath, stampedSw, 'utf-8');
  return {stamped: true, digest, cacheVersion};
}
