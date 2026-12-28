import crypto from 'node:crypto';
import {getStorage} from 'firebase-admin/storage';
import type {HeroRenditionKey} from '../../../../schemas/library';
import {serverLogger} from '../../../logging/logger';
import {
  firebaseConfig,
  formatFirestoreAdminError,
  getAdminApp,
} from '../../firebaseAdmin';

function resolveActiveBucketName(): string | undefined {
  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() || firebaseConfig?.projectId;
  return (
    process.env.FIREBASE_STORAGE_BUCKET?.trim() ||
    firebaseConfig?.storageBucket ||
    (projectId ? `${projectId}.firebasestorage.app` : undefined)
  );
}

function resolveStorageBucket() {
  return getStorage(getAdminApp()).bucket(resolveActiveBucketName());
}

/**
 * Persists a binary asset to Firebase Cloud Storage with a 1-year immutable cache
 * header and returns a tokenized HTTPS download URL.
 */
export async function saveLibraryAsset(
  storagePath: string,
  buffer: Buffer,
  contentType: string,
): Promise<string> {
  const bucket = resolveStorageBucket();
  const file = bucket.file(storagePath);
  const downloadToken = crypto.randomUUID();

  await file.save(buffer, {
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
  )}/o/${encodeURIComponent(storagePath)}?alt=media&token=${downloadToken}`;
}

export function buildHeroRenditionStoragePath(
  libraryId: string,
  renderId: string,
  rendition: HeroRenditionKey,
): string {
  return `libraries/${libraryId}/hero/${renderId}/${rendition}.webp`;
}

/**
 * Deletes superseded hero rendition prefixes and any legacy `libraries/{id}/hero.png`
 * file on a best-effort basis after a new render succeeds.
 */
export async function deleteStaleHeroAssets(
  libraryId: string,
  keepRenderId?: string,
): Promise<void> {
  try {
    const bucket = resolveStorageBucket();
    const [files] = await bucket.getFiles({
      prefix: `libraries/${libraryId}/hero/`,
    });
    const staleFiles = files.filter(
      file => !keepRenderId || !file.name.includes(`/hero/${keepRenderId}/`),
    );

    await Promise.all(
      staleFiles.map(file =>
        file.delete({ignoreNotFound: true}).catch(() => undefined),
      ),
    );
    await bucket
      .file(`libraries/${libraryId}/hero.png`)
      .delete({ignoreNotFound: true})
      .catch(() => undefined);
  } catch (err) {
    serverLogger.warn(
      {err: formatFirestoreAdminError(err), libraryId},
      '[HeroArt] Stale hero asset cleanup skipped:',
    );
  }
}
