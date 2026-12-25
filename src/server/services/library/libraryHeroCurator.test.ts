import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import {createFakeFirestore} from '../../testing/fakeFirestore';
import {safeImageFetchInternals} from '../network/safeImageFetch';
import {
  clearCoverQualityCacheForTests,
  deriveBookAccentHex,
  GOOGLE_BOOKS_PLACEHOLDER_BYTE_LENGTH,
  parseRasterDimensions,
  upgradeCatalogCoverUrl,
  verifyHighQualityCoverUrl,
} from './heroCoverVerifier';
import {
  curateLibraryHero,
  evolveLibraryHeroOnBooksAdded,
  generateAndSaveAiHero,
  healLibraryHeroOnBooksRemoved,
} from './libraryHeroCurator';
import {LibraryMetadataCache} from './libraryMetadataCache';

const mockGenerateLibraryHeroImage = vi.hoisted(() =>
  vi.fn<(...args: unknown[]) => Promise<string | null>>(),
);
vi.mock('../gemini', () => ({
  generateLibraryHeroImage: (...args: unknown[]) =>
    mockGenerateLibraryHeroImage(...args),
}));

let activeFakeDb = createFakeFirestore().db;

vi.mock('../firebaseAdmin', () => ({
  getAdminDb: () => activeFakeDb,
  formatFirestoreAdminError: (err: unknown) =>
    err instanceof Error ? err.message : String(err),
}));

function buildPngHeaderBytes(
  width: number,
  height: number,
  totalLength = 6000,
): Uint8Array {
  const bytes = new Uint8Array(Math.max(32, totalLength));
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  // IHDR chunk length (13) + 'IHDR'
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function buildJpegSof0HeaderBytes(
  width: number,
  height: number,
  totalLength = 8000,
): Uint8Array {
  const bytes = new Uint8Array(Math.max(32, totalLength));
  // SOI FF D8 + APP0 FF E0 length 4 + SOF0 FF C0 length 11 precision 8
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00], 0);
  bytes.set([0xff, 0xc0, 0x00, 0x0b, 0x08], 8);
  bytes[13] = (height >> 8) & 0xff;
  bytes[14] = height & 0xff;
  bytes[15] = (width >> 8) & 0xff;
  bytes[16] = width & 0xff;
  return bytes;
}

function buildWebpVp8xHeaderBytes(
  width: number,
  height: number,
  totalLength = 7000,
): Uint8Array {
  const bytes = new Uint8Array(Math.max(36, totalLength));
  // 'RIFF' .... 'WEBP' 'VP8X'
  bytes.set([0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00], 0);
  bytes.set([0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58], 8);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  bytes[24] = wMinus1 & 0xff;
  bytes[25] = (wMinus1 >> 8) & 0xff;
  bytes[26] = (wMinus1 >> 16) & 0xff;
  bytes[27] = hMinus1 & 0xff;
  bytes[28] = (hMinus1 >> 8) & 0xff;
  bytes[29] = (hMinus1 >> 16) & 0xff;
  return bytes;
}

describe('libraryHeroCurator', () => {
  beforeEach(() => {
    activeFakeDb = createFakeFirestore().db;
    clearCoverQualityCacheForTests();
    LibraryMetadataCache.invalidate('lib-1');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('parseRasterDimensions & upgradeCatalogCoverUrl', () => {
    it('extracts width and height from PNG, JPEG SOF0, GIF, and WebP VP8X binary headers', () => {
      expect(parseRasterDimensions(buildPngHeaderBytes(320, 480))).toEqual({
        width: 320,
        height: 480,
      });
      expect(parseRasterDimensions(buildJpegSof0HeaderBytes(400, 600))).toEqual(
        {
          width: 400,
          height: 600,
        },
      );
      expect(parseRasterDimensions(buildWebpVp8xHeaderBytes(280, 420))).toEqual(
        {
          width: 280,
          height: 420,
        },
      );

      const gifBytes = new Uint8Array([
        0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0xc8, 0x00, 0x2c, 0x01,
      ]);
      expect(parseRasterDimensions(gifBytes)).toEqual({
        width: 200,
        height: 300,
      });
    });

    it('upgrades OpenLibrary -S/-M covers to -L and strips Google Books edge=curl & HTTP', () => {
      expect(
        upgradeCatalogCoverUrl(
          'http://covers.openlibrary.org/b/isbn/9780140449136-M.jpg',
        ),
      ).toBe('https://covers.openlibrary.org/b/isbn/9780140449136-L.jpg');

      expect(
        upgradeCatalogCoverUrl(
          'http://books.google.com/books/content?id=abc&printsec=frontcover&img=1&zoom=5&edge=curl',
        ),
      ).toBe(
        'https://books.google.com/books/content?id=abc&printsec=frontcover&img=1&zoom=1',
      );
    });

    it('derives deterministic archival bookcloth hex colors', () => {
      const hexA = deriveBookAccentHex('Piranesi:Susanna Clarke', 'Fantasy');
      const hexB = deriveBookAccentHex('Piranesi:Susanna Clarke', 'Fantasy');
      expect(hexA).toBe(hexB);
      expect(hexA).toMatch(/^#[0-9A-F]{6}$/i);
    });
  });

  describe('verifyHighQualityCoverUrl', () => {
    it('accepts a valid 300x450 raster cover and rejects 9103-byte placeholders, tiny thumbnails, and HTML responses', async () => {
      vi.spyOn(safeImageFetchInternals, 'resolveHostIps').mockResolvedValue([
        '93.184.216.34',
      ]);
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async input => {
          const url =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (url.includes('valid-cover')) {
            const body = buildJpegSof0HeaderBytes(300, 450, 14000);
            return new Response(body.buffer as ArrayBuffer, {
              status: 206,
              headers: {
                'content-type': 'image/jpeg',
                'content-range': 'bytes 0-13999/42000',
              },
            });
          }
          if (url.includes('google-placeholder')) {
            const body = buildPngHeaderBytes(
              300,
              450,
              GOOGLE_BOOKS_PLACEHOLDER_BYTE_LENGTH,
            );
            return new Response(body.buffer as ArrayBuffer, {
              status: 200,
              headers: {
                'content-type': 'image/png',
                'content-length': String(GOOGLE_BOOKS_PLACEHOLDER_BYTE_LENGTH),
              },
            });
          }
          if (url.includes('tiny-thumb')) {
            const body = buildPngHeaderBytes(80, 120, 5000);
            return new Response(body.buffer as ArrayBuffer, {
              status: 200,
              headers: {'content-type': 'image/png'},
            });
          }
          return new Response('<html>Not Found</html>', {
            status: 200,
            headers: {'content-type': 'text/html'},
          });
        });

      expect(
        await verifyHighQualityCoverUrl(
          'https://cdn.example.com/valid-cover.jpg',
        ),
      ).toBe(true);
      expect(
        await verifyHighQualityCoverUrl(
          'https://cdn.example.com/google-placeholder.png',
        ),
      ).toBe(false);
      expect(
        await verifyHighQualityCoverUrl(
          'https://cdn.example.com/tiny-thumb.png',
        ),
      ).toBe(false);
      expect(
        await verifyHighQualityCoverUrl(
          'https://cdn.example.com/html-error.jpg',
        ),
      ).toBe(false);
      expect(
        await verifyHighQualityCoverUrl(
          'https://cdn.example.com/no_cover_thumb.jpg',
        ),
      ).toBe(false);

      expect(fetchSpy).toHaveBeenCalled();
    });
  });

  describe('curateLibraryHero & living evolution', () => {
    async function seedLibraryWithClusteredBooks() {
      const libRef = activeFakeDb.collection('libraries').doc('lib-1');
      await libRef.set({
        name: 'Modernist Study',
        ownerId: 'user-1',
        ownerName: 'Ada',
        bookCount: 6,
      });

      const books = [
        {
          id: 'b-scifi-1',
          title: 'Dune',
          author: 'Frank Herbert',
          primaryGenre: 'Science Fiction',
          primaryGenreLower: 'science fiction',
          coverUrl: 'https://covers.example.com/dune.jpg',
          embedding: [0.98, 0.05, 0.02, 0.01],
        },
        {
          id: 'b-scifi-2',
          title: 'Left Hand of Darkness',
          author: 'Ursula K. Le Guin',
          primaryGenre: 'Science Fiction',
          primaryGenreLower: 'science fiction',
          coverUrl: 'https://covers.example.com/lefthand.jpg',
          embedding: [0.96, 0.08, 0.01, 0.02],
        },
        {
          id: 'b-hist-1',
          title: 'SPQR',
          author: 'Mary Beard',
          primaryGenre: 'History',
          primaryGenreLower: 'history',
          coverUrl: 'https://covers.example.com/spqr.jpg',
          embedding: [0.02, 0.97, 0.04, 0.01],
        },
        {
          id: 'b-hist-2',
          title: 'The Silk Roads',
          author: 'Peter Frankopan',
          primaryGenre: 'History',
          primaryGenreLower: 'history',
          coverUrl: 'https://covers.example.com/silkroads.jpg',
          embedding: [0.04, 0.95, 0.05, 0.02],
        },
        {
          id: 'b-art-1',
          title: 'Ways of Seeing',
          author: 'John Berger',
          primaryGenre: 'Art & Design',
          primaryGenreLower: 'art & design',
          coverUrl: 'https://covers.example.com/seeing.jpg',
          embedding: [0.01, 0.04, 0.98, 0.02],
        },
        {
          id: 'b-broken',
          title: 'Broken Cover Edition',
          author: 'Unknown',
          primaryGenre: 'Art & Design',
          primaryGenreLower: 'art & design',
          coverUrl: 'https://covers.example.com/broken-404.jpg',
          embedding: [0.02, 0.03, 0.96, 0.05],
        },
      ];

      for (const b of books) {
        await libRef.collection('books').doc(b.id).set({
          title: b.title,
          author: b.author,
          format: 'physical',
          primaryGenre: b.primaryGenre,
          primaryGenreLower: b.primaryGenreLower,
          coverUrl: b.coverUrl,
          addedAt: '2026-11-01T00:00:00.000Z',
        });
        await libRef.collection('bookDetails').doc(b.id).set({
          embedding: b.embedding,
        });
      }
    }

    it('samples diverse books across K-Means++ embedding clusters while filtering out broken covers', async () => {
      await seedLibraryWithClusteredBooks();

      const res = await curateLibraryHero('lib-1', {
        style: 'ideal_stacks',
        seed: 42,
        coverVerifier: async url => !url.includes('broken-404'),
      });

      expect(res.heroConfig).not.toBeNull();
      expect(res.heroConfig?.style).toBe('ideal_stacks');
      expect(res.heroConfig?.items.length).toBe(5);
      expect(
        res.heroConfig?.items.some(item => item.bookId === 'b-broken'),
      ).toBe(false);

      const distinctClusters = new Set(
        res.heroConfig?.items.map(item => item.clusterId),
      );
      expect(distinctClusters.size).toBeGreaterThanOrEqual(2);
      expect(res.sampledThemes).toEqual(
        expect.arrayContaining(['Science Fiction', 'History', 'Art & Design']),
      );
    });

    it('fills open slots immediately (< 24), guarantees new-cluster swaps when full, and applies ~15% subtle probability otherwise', async () => {
      const libRef = activeFakeDb.collection('libraries').doc('lib-1');
      await libRef.set({
        name: 'Evolution Shelf',
        ownerId: 'user-1',
        ownerName: 'Ada',
        bookCount: 24,
      });

      // Seed 23 initial books in 2 clusters so slot 24 is open
      for (let i = 1; i <= 23; i++) {
        const isFirstCluster = i <= 12;
        await libRef
          .collection('books')
          .doc(`b-${i}`)
          .set({
            title: `Volume ${i}`,
            author: `Author ${i}`,
            format: 'physical',
            primaryGenre: isFirstCluster ? 'Fiction' : 'Biography',
            primaryGenreLower: isFirstCluster ? 'fiction' : 'biography',
            coverUrl: `https://covers.example.com/v-${i}.jpg`,
            addedAt: '2026-11-01T00:00:00.000Z',
          });
        await libRef
          .collection('bookDetails')
          .doc(`b-${i}`)
          .set({
            clusterCoordinates: {
              x: 0,
              y: 0,
              z: 0,
              clusterId: isFirstCluster ? 0 : 1,
            },
          });
      }

      await curateLibraryHero('lib-1', {
        style: 'vitsoe_rail',
        seed: 7,
        coverVerifier: async () => true,
      });

      // 1. Open slot (< 24): 100% immediate inclusion even when rng() is 0.99
      await libRef.collection('books').doc('b-24').set({
        title: 'Volume 24',
        author: 'Author 24',
        format: 'physical',
        primaryGenre: 'Fiction',
        primaryGenreLower: 'fiction',
        coverUrl: 'https://covers.example.com/v-24.jpg',
        addedAt: '2026-11-02T00:00:00.000Z',
      });
      await libRef
        .collection('bookDetails')
        .doc('b-24')
        .set({
          clusterCoordinates: {x: 0, y: 0, z: 0, clusterId: 0},
        });

      const fillRes = await evolveLibraryHeroOnBooksAdded('lib-1', ['b-24'], {
        rng: () => 0.99,
        coverVerifier: async () => true,
      });
      expect(fillRes.updated).toBe(true);
      expect(fillRes.heroConfig?.items.length).toBe(24);
      expect(fillRes.heroConfig?.items.some(i => i.bookId === 'b-24')).toBe(
        true,
      );

      // 2. Full showcase (24 items), existing cluster, high rng (0.50 >= 0.15) -> preserves existing showcase
      await libRef.collection('books').doc('b-25').set({
        title: 'Volume 25',
        author: 'Author 25',
        format: 'physical',
        primaryGenre: 'Fiction',
        primaryGenreLower: 'fiction',
        coverUrl: 'https://covers.example.com/v-25.jpg',
        addedAt: '2026-11-03T00:00:00.000Z',
      });
      await libRef
        .collection('bookDetails')
        .doc('b-25')
        .set({
          clusterCoordinates: {x: 0, y: 0, z: 0, clusterId: 0},
        });

      const skipRes = await evolveLibraryHeroOnBooksAdded('lib-1', ['b-25'], {
        rng: () => 0.5,
        coverVerifier: async () => true,
      });
      expect(skipRes.updated).toBe(false);
      expect(skipRes.heroConfig?.items.some(i => i.bookId === 'b-25')).toBe(
        false,
      );

      // 3. Full showcase, existing cluster, low rng (0.10 < 0.15) -> subtle swap succeeds
      const swapRes = await evolveLibraryHeroOnBooksAdded('lib-1', ['b-25'], {
        rng: () => 0.1,
        coverVerifier: async () => true,
      });
      expect(swapRes.updated).toBe(true);
      expect(swapRes.heroConfig?.items.some(i => i.bookId === 'b-25')).toBe(
        true,
      );

      // 4. Full showcase, brand-new semantic cluster (clusterId: 4) -> 100% swap even when rng() is 0.95
      await libRef.collection('books').doc('b-poetry').set({
        title: 'Collected Poems',
        author: 'Rainer Maria Rilke',
        format: 'physical',
        primaryGenre: 'Poetry',
        primaryGenreLower: 'poetry',
        coverUrl: 'https://covers.example.com/rilke.jpg',
        addedAt: '2026-11-04T00:00:00.000Z',
      });
      await libRef
        .collection('bookDetails')
        .doc('b-poetry')
        .set({
          clusterCoordinates: {x: 1, y: 1, z: 1, clusterId: 4},
        });

      const newClusterRes = await evolveLibraryHeroOnBooksAdded(
        'lib-1',
        ['b-poetry'],
        {
          rng: () => 0.95,
          coverVerifier: async () => true,
        },
      );
      expect(newClusterRes.updated).toBe(true);
      expect(
        newClusterRes.heroConfig?.items.some(i => i.bookId === 'b-poetry'),
      ).toBe(true);

      // 5. Self-heal when a showcased book is deleted
      await libRef.collection('books').doc('b-poetry').delete();
      const healRes = await healLibraryHeroOnBooksRemoved(
        'lib-1',
        ['b-poetry'],
        {
          coverVerifier: async () => true,
        },
      );
      expect(healRes.healed).toBe(true);
      expect(healRes.heroConfig?.items.some(i => i.bookId === 'b-poetry')).toBe(
        false,
      );
    });

    it('curates up to 36 books for collector_spines and propagates spineImageUrl and pageCount', async () => {
      const libRef = activeFakeDb.collection('libraries').doc('lib-spines');
      await libRef.set({
        name: 'Spine Archive',
        ownerId: 'user-1',
        ownerName: 'Ada',
        bookCount: 40,
      });

      for (let i = 1; i <= 40; i++) {
        await libRef
          .collection('books')
          .doc(`sp-${i}`)
          .set({
            title: `Spine Volume ${i}`,
            author: `Author ${i}`,
            format: 'physical',
            primaryGenre: i % 2 === 0 ? 'History' : 'Science Fiction',
            primaryGenreLower: i % 2 === 0 ? 'history' : 'science fiction',
            coverUrl: `https://covers.example.com/sp-${i}.jpg`,
            ...(i === 1
              ? {
                  spineImageUrl:
                    'data:image/webp;base64,UklGRkAAAABXRUJQVlA4WAoAAAAQ',
                }
              : {}),
            pageCount: 200 + i * 10,
            addedAt: '2026-11-01T00:00:00.000Z',
          });
      }

      const res = await curateLibraryHero('lib-spines', {
        style: 'collector_spines',
        seed: 19,
        coverVerifier: async () => true,
      });

      expect(res.heroConfig?.style).toBe('collector_spines');
      expect(res.heroConfig?.items.length).toBe(36);
      const withRealSpine = res.heroConfig?.items.find(
        item => item.bookId === 'sp-1',
      );
      if (withRealSpine) {
        expect(withRealSpine.spineImageUrl).toContain(
          'data:image/webp;base64,',
        );
        expect(withRealSpine.pageCount).toBe(210);
      }
      expect(
        res.heroConfig?.items.every(item => typeof item.pageCount === 'number'),
      ).toBe(true);
    });

    it('curates up to 42 books for cover_mosaic across semantic strata', async () => {
      const libRef = activeFakeDb.collection('libraries').doc('lib-mosaic');
      await libRef.set({
        name: 'Mosaic Collection',
        ownerId: 'user-1',
        ownerName: 'Ada',
        bookCount: 48,
      });

      const genres = ['History', 'Science Fiction', 'Poetry', 'Design'];
      for (let i = 1; i <= 48; i++) {
        const g = genres[i % genres.length];
        await libRef
          .collection('books')
          .doc(`m-${i}`)
          .set({
            title: `Mosaic Volume ${i}`,
            author: `Author ${i}`,
            format: 'physical',
            primaryGenre: g,
            primaryGenreLower: g.toLowerCase(),
            coverUrl: `https://covers.example.com/mosaic-${i}.jpg`,
            addedAt: '2026-11-01T00:00:00.000Z',
          });
      }

      const res = await curateLibraryHero('lib-mosaic', {
        style: 'cover_mosaic',
        seed: 11,
        coverVerifier: async () => true,
      });

      expect(res.heroConfig?.style).toBe('cover_mosaic');
      expect(res.heroConfig?.items.length).toBe(42);
    });

    it('fast-paths archival_illustration without external cover probes and advances scene seed on reshuffle', async () => {
      const libRef = activeFakeDb.collection('libraries').doc('lib-line-art');
      await libRef.set({
        name: 'Studio Sketchbook',
        ownerId: 'user-1',
        ownerName: 'Ada',
        bookCount: 1,
        heroConfig: {
          style: 'vitsoe_rail',
          items: [
            {
              bookId: 'b-1',
              title: 'Existing Book',
              coverUrl: 'https://covers.example.com/existing.jpg',
              accentHex: '#8C3B2B',
            },
          ],
          seed: 4,
        },
      });

      const verifier = vi.fn(async () => true);
      const switched = await curateLibraryHero('lib-line-art', {
        style: 'archival_illustration',
        coverVerifier: verifier,
      });

      expect(verifier).not.toHaveBeenCalled();
      expect(switched.heroConfig?.style).toBe('archival_illustration');
      expect(switched.heroConfig?.seed).toBe(4);
      expect(switched.heroConfig?.items.length).toBe(1);

      const reshuffled = await curateLibraryHero('lib-line-art', {
        style: 'archival_illustration',
        reshuffle: true,
        coverVerifier: verifier,
      });

      expect(verifier).not.toHaveBeenCalled();
      expect(reshuffled.heroConfig?.seed).toBe(5);
    });

    it('preserves archival_illustration without cover probes when books are added to a new library', async () => {
      const libRef = activeFakeDb
        .collection('libraries')
        .doc('lib-default-line-art');
      await libRef.set({
        name: 'Fresh Study',
        ownerId: 'user-1',
        ownerName: 'Ada',
        bookCount: 1,
        heroConfig: {
          style: 'archival_illustration',
          items: [],
          seed: 42,
        },
      });
      await libRef.collection('books').doc('b-new').set({
        title: 'Fresh Addition',
        author: 'Ada',
        format: 'physical',
        coverUrl: 'https://covers.example.com/fresh.jpg',
        addedAt: '2026-11-05T00:00:00.000Z',
      });

      const verifier = vi.fn(async () => true);
      const evolveRes = await evolveLibraryHeroOnBooksAdded(
        'lib-default-line-art',
        ['b-new'],
        {coverVerifier: verifier},
      );

      expect(verifier).not.toHaveBeenCalled();
      expect(evolveRes.updated).toBe(false);
      expect(evolveRes.heroConfig?.style).toBe('archival_illustration');
      expect(evolveRes.heroConfig?.seed).toBe(42);
    });

    it('switches between cover styles with 0 external cover probes and reuses previously verified URLs on reshuffle', async () => {
      await seedLibraryWithClusteredBooks();

      const firstVerifier = vi.fn(
        async (url: string) => !url.includes('broken-404'),
      );
      const initial = await curateLibraryHero('lib-1', {
        style: 'vitsoe_rail',
        seed: 7,
        coverVerifier: firstVerifier,
      });
      expect(initial.heroConfig?.items.length).toBe(5);
      expect(firstVerifier).toHaveBeenCalled();

      // Style switch to swiss_grid (same pool budget) must perform ZERO cover probes
      const switchVerifier = vi.fn(async () => true);
      const switched = await curateLibraryHero('lib-1', {
        style: 'swiss_grid',
        coverVerifier: switchVerifier,
      });
      expect(switched.heroConfig?.style).toBe('swiss_grid');
      expect(switched.heroConfig?.items.length).toBe(5);
      expect(switchVerifier).not.toHaveBeenCalled();

      // Reshuffling skips re-probing already-verified URLs from existingConfig.items
      const reshuffleVerifier = vi.fn(
        async (url: string) => !url.includes('broken-404'),
      );
      const reshuffled = await curateLibraryHero('lib-1', {
        style: 'swiss_grid',
        reshuffle: true,
        seed: 99,
        coverVerifier: reshuffleVerifier,
      });
      expect(reshuffled.heroConfig?.items.length).toBe(5);
      const probedUrls = reshuffleVerifier.mock.calls.map(c => c[0]);
      for (const existingItem of switched.heroConfig?.items ?? []) {
        expect(probedUrls).not.toContain(existingItem.coverUrl);
      }
    });

    it('generateAndSaveAiHero collapses generation, Storage persistence, and Firestore update into 1 server hop', async () => {
      const libRef = activeFakeDb.collection('libraries').doc('lib-ai-hero');
      await libRef.set({
        name: 'Sunlit Reading Room',
        ownerId: 'user-1',
        ownerName: 'Ada',
        bookCount: 12,
      });

      mockGenerateLibraryHeroImage.mockResolvedValueOnce(
        'https://firebasestorage.googleapis.com/v0/b/bookish/o/libraries%2Flib-ai-hero%2Fhero.png?alt=media&token=tok1',
      );

      const result = await generateAndSaveAiHero(
        'user-1',
        'ada@example.com',
        'lib-ai-hero',
        {sampledThemes: ['Architecture', 'History']},
      );

      expect(mockGenerateLibraryHeroImage).toHaveBeenCalledWith(
        'Sunlit Reading Room',
        ['Architecture', 'History'],
      );
      expect(result.heroImageUrl).toContain(
        'libraries%2Flib-ai-hero%2Fhero.png',
      );
      expect(result.heroConfig.style).toBe('ai_illustration');

      const savedSnap = await libRef.get();
      expect(savedSnap.data()?.heroImageUrl).toBe(result.heroImageUrl);
      expect(
        (savedSnap.data()?.heroConfig as {style?: string} | undefined)?.style,
      ).toBe('ai_illustration');
    });
  });
});
