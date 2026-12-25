// @vitest-environment node
import {describe, it, expect, vi} from 'vitest';
import sharp from 'sharp';
import {
  extractOwnedLibraryStorageObjectPath,
  uploadSpineDataUriToStorage,
  type UploadSpineStorageBucketLike,
} from './coverStorageCleanup';

describe('coverStorageCleanup & uploadSpineDataUriToStorage', () => {
  it('transcodes inline spine data URI to WebP, uploads to libraries/{libId}/spines/{bookId}.webp with immutable headers, and returns a cleanup-recognized Storage URL', async () => {
    const pngBuf = await sharp({
      create: {
        width: 80,
        height: 400,
        channels: 3,
        background: {r: 45, g: 75, b: 110},
      },
    })
      .png()
      .toBuffer();
    const dataUri = `data:image/png;base64,${pngBuf.toString('base64')}`;

    let savedPath = '';
    let savedBytes: Buffer | null = null;
    let savedMeta: Record<string, unknown> | null = null;

    const fakeBucket: UploadSpineStorageBucketLike = {
      name: 'bookish-test.firebasestorage.app',
      file: (objectPath: string) => ({
        save: async (data, opts) => {
          savedPath = objectPath;
          savedBytes = data;
          savedMeta = opts.metadata;
        },
      }),
    };

    const url = await uploadSpineDataUriToStorage('lib-42', 'book-9', dataUri, {
      bucket: fakeBucket,
    });

    expect(savedPath).toBe('libraries/lib-42/spines/book-9.webp');
    expect(savedBytes).not.toBeNull();
    const meta = await sharp(savedBytes!).metadata();
    expect(meta.format).toBe('webp');
    expect(savedMeta).toMatchObject({
      contentType: 'image/webp',
      contentDisposition: 'inline',
      cacheControl: 'public, max-age=31536000, immutable',
    });
    expect(url).toMatch(
      /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/bookish-test\.firebasestorage\.app\/o\/libraries%2Flib-42%2Fspines%2Fbook-9\.webp\?alt=media&token=/,
    );

    // Cleanup helper recognizes the uploaded URL so book deletion reclaims the blob automatically
    expect(
      extractOwnedLibraryStorageObjectPath(
        url,
        'lib-42',
        'bookish-test.firebasestorage.app',
      ),
    ).toBe('libraries/lib-42/spines/book-9.webp');
  });

  it('passes non-data URLs through untouched and degrades gracefully to the original data URI when Storage save fails', async () => {
    const httpsUrl = 'https://covers.example.com/spine.webp';
    expect(await uploadSpineDataUriToStorage('lib-1', 'b1', httpsUrl)).toBe(
      httpsUrl,
    );

    const dataUri = 'data:image/webp;base64,UklGRkAAAABXRUJQVlA4WAoAAAAQ';
    const failingBucket: UploadSpineStorageBucketLike = {
      name: 'bookish-test.firebasestorage.app',
      file: () => ({
        save: vi.fn().mockRejectedValue(new Error('Storage unavailable')),
      }),
    };
    expect(
      await uploadSpineDataUriToStorage('lib-1', 'b1', dataUri, {
        bucket: failingBucket,
      }),
    ).toBe(dataUri);
  });
});
