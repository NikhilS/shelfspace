import crypto from 'node:crypto';
import {getStorage} from 'firebase-admin/storage';
import sharp from 'sharp';
import {firebaseConfig, getAdminApp} from '../firebaseAdmin';

const SAFE_LIBRARY_STORAGE_PATH_REGEX =
  /^libraries\/([a-zA-Z0-9_-]{1,128})\/[a-zA-Z0-9_./-]{1,200}$/;
const SPINE_DATA_URI_REGEX =
  /^data:(image\/(?:webp|png|jpeg|jpg));base64,([A-Za-z0-9+/=\s]+)$/i;
const MAX_SPINE_IMAGE_BYTES = 5 * 1024 * 1024;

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

export interface UploadSpineStorageBucketLike {
  name: string;
  file: (path: string) => {
    save: (
      data: Buffer,
      options: {
        resumable: boolean;
        metadata: {
          contentType: string;
          contentDisposition: string;
          cacheControl: string;
          metadata: {
            firebaseStorageDownloadTokens: string;
          };
        };
      },
    ) => Promise<unknown>;
  };
}

/**
 * Offloads an inline `data:image/*;base64,...` spine crop into Firebase Storage at
 * `libraries/${libraryId}/spines/${bookId}.webp` with 1-year immutable caching and
 * returns its public tokenized download URL.
 *
 * Passes non-data URLs through untouched and degrades gracefully to returning the
 * original `spineImageUrl` when Storage is unconfigured or unreachable so writes
 * never block on Storage outages or local unit-test environments.
 */
export async function uploadSpineDataUriToStorage(
  libraryId: string,
  bookId: string,
  spineImageUrl: string,
  options?: {
    bucket?: UploadSpineStorageBucketLike;
  },
): Promise<string> {
  if (
    typeof spineImageUrl !== 'string' ||
    !libraryId ||
    !bookId ||
    libraryId.startsWith('virtual_')
  ) {
    return spineImageUrl;
  }

  const trimmed = spineImageUrl.trim();
  if (!trimmed.startsWith('data:image/')) {
    return spineImageUrl;
  }

  const match = SPINE_DATA_URI_REGEX.exec(trimmed);
  if (!match) {
    return spineImageUrl;
  }

  const declaredMime = match[1].toLowerCase();
  const base64Payload = match[2].replace(/\s+/g, '');
  const rawBuffer = Buffer.from(base64Payload, 'base64');
  if (
    rawBuffer.byteLength === 0 ||
    rawBuffer.byteLength > MAX_SPINE_IMAGE_BYTES
  ) {
    return spineImageUrl;
  }

  let uploadBuffer = rawBuffer;
  let contentType = declaredMime === 'image/jpg' ? 'image/jpeg' : declaredMime;
  let ext =
    contentType === 'image/webp'
      ? 'webp'
      : contentType === 'image/png'
        ? 'png'
        : 'jpg';

  try {
    uploadBuffer = await sharp(rawBuffer, {
      limitInputPixels: 20_000_000,
      animated: false,
    })
      .rotate()
      .resize({
        width: 240,
        height: 1200,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({quality: 82})
      .toBuffer();
    contentType = 'image/webp';
    ext = 'webp';
  } catch {
    // Keep original valid bytes when synthetic test payloads or edge encoders cannot transcode
  }

  const objectPath = `libraries/${libraryId}/spines/${bookId}.${ext}`;
  try {
    const bucket =
      options?.bucket ??
      getStorage(getAdminApp()).bucket(resolveActiveBucketName());
    if (!bucket || typeof bucket.file !== 'function' || !bucket.name) {
      return spineImageUrl;
    }
    const downloadToken = crypto.randomUUID();
    await bucket.file(objectPath).save(uploadBuffer, {
      resumable: false,
      metadata: {
        contentType,
        contentDisposition: 'inline',
        cacheControl: 'public, max-age=31536000, immutable',
        metadata: {
          firebaseStorageDownloadTokens: downloadToken,
        },
      },
    });
    return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
      bucket.name,
    )}/o/${encodeURIComponent(objectPath)}?alt=media&token=${downloadToken}`;
  } catch {
    // Graceful fallback in unconfigured, emulator-without-storage, or unit-test environments
    return spineImageUrl;
  }
}
