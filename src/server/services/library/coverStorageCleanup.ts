import {getStorage} from 'firebase-admin/storage';
import {firebaseConfig, getAdminApp} from '../firebaseAdmin';

const SAFE_LIBRARY_STORAGE_PATH_REGEX =
  /^libraries\/([a-zA-Z0-9_-]{1,128})\/[a-zA-Z0-9_./-]{1,200}$/;

function resolveActiveBucketName(): string | undefined {
  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() || firebaseConfig?.projectId;
  return (
    process.env.FIREBASE_STORAGE_BUCKET?.trim() ||
    firebaseConfig?.storageBucket ||
    (projectId ? `${projectId}.firebasestorage.app` : undefined)
  );
}

/**
 * Extracts a validated, library-scoped Cloud Storage object path ONLY when `rawUrl`
 * points to an app-owned Firebase Storage / GCS blob in this project's bucket under
 * `libraries/${libraryId}/...`. Returns `null` for third-party cover URLs or paths
 * outside the target library.
 */
export function extractOwnedLibraryStorageObjectPath(
  rawUrl: string | undefined | null,
  libraryId: string,
  expectedBucketName = resolveActiveBucketName(),
): string | null {
  if (!rawUrl || typeof rawUrl !== 'string' || !libraryId) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('data:')) {
    return null;
  }

  let bucketName: string | null = null;
  let objectPath: string | null = null;

  if (trimmed.startsWith('gs://')) {
    const withoutScheme = trimmed.slice('gs://'.length);
    const slashIdx = withoutScheme.indexOf('/');
    if (slashIdx > 0) {
      bucketName = withoutScheme.slice(0, slashIdx);
      objectPath = withoutScheme.slice(slashIdx + 1);
    }
  } else {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    try {
      if (host === 'firebasestorage.googleapis.com') {
        const match = parsed.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
        if (match) {
          bucketName = decodeURIComponent(match[1]);
          objectPath = decodeURIComponent(match[2]);
        }
      } else if (host === 'storage.googleapis.com') {
        const match = parsed.pathname.match(/^\/([^/]+)\/(.+)$/);
        if (match) {
          bucketName = decodeURIComponent(match[1]);
          objectPath = decodeURIComponent(match[2]);
        }
      } else {
        return null;
      }
    } catch {
      return null;
    }
  }

  if (!bucketName || !objectPath) {
    return null;
  }
  if (
    expectedBucketName &&
    bucketName.toLowerCase() !== expectedBucketName.toLowerCase()
  ) {
    return null;
  }
  if (
    objectPath.includes('..') ||
    objectPath.includes('//') ||
    objectPath.includes('\\')
  ) {
    return null;
  }

  const pathMatch = SAFE_LIBRARY_STORAGE_PATH_REGEX.exec(objectPath);
  if (!pathMatch || pathMatch[1] !== libraryId) {
    return null;
  }

  return objectPath;
}

/**
 * Best-effort deletion of app-owned Cloud Storage cover/spine blobs for deleted books.
 * Never throws so Firestore deletion semantics stay unaffected by transient Storage errors.
 */
export async function deleteOwnedCoverBlobs(
  libraryId: string,
  urls: ReadonlyArray<string | undefined | null>,
  options?: {excludeUrls?: ReadonlySet<string>},
): Promise<{deletedPaths: string[]}> {
  const bucketName = resolveActiveBucketName();
  const excludedPaths = new Set<string>();
  if (options?.excludeUrls) {
    for (const url of options.excludeUrls) {
      const p = extractOwnedLibraryStorageObjectPath(
        url,
        libraryId,
        bucketName,
      );
      if (p) {
        excludedPaths.add(p);
      }
    }
  }

  const pathsToDelete = new Set<string>();
  for (const url of urls) {
    const objectPath = extractOwnedLibraryStorageObjectPath(
      url,
      libraryId,
      bucketName,
    );
    if (objectPath && !excludedPaths.has(objectPath)) {
      pathsToDelete.add(objectPath);
    }
  }

  if (pathsToDelete.size === 0) {
    return {deletedPaths: []};
  }

  const deletedPaths: string[] = [];
  try {
    const bucket = getStorage(getAdminApp()).bucket(bucketName);
    await Promise.allSettled(
      Array.from(pathsToDelete).map(async objectPath => {
        try {
          await bucket.file(objectPath).delete({ignoreNotFound: true});
          deletedPaths.push(objectPath);
        } catch {
          // Best-effort cleanup; do not block caller
        }
      }),
    );
  } catch {
    // Ignore storage initialization failures in unit-test or unconfigured environments
  }

  return {deletedPaths};
}

/**
 * Best-effort deletion of all app-owned Cloud Storage objects under `libraries/${libraryId}/`
 * when a library is permanently deleted.
 */
export async function deleteAllLibraryStorageBlobs(
  libraryId: string,
): Promise<void> {
  if (!libraryId || libraryId.startsWith('virtual_')) {
    return;
  }
  try {
    const bucketName = resolveActiveBucketName();
    const bucket = getStorage(getAdminApp()).bucket(bucketName);
    if (typeof bucket.deleteFiles === 'function') {
      await bucket.deleteFiles({
        prefix: `libraries/${libraryId}/`,
        force: true,
      });
    }
  } catch {
    // Best-effort cleanup; ignore missing bucket or offline test environments
  }
}
