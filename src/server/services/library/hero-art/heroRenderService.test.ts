// @vitest-environment node
import sharp from 'sharp';
import {beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import {FakeFirestore} from '../../../testing/fakeFirestore';
import {analyzeCoverBuffer, type CoverAsset} from './coverAssets';
import {makeSyntheticCoverBuffer} from './coverAssets.test';
import {decideHeroRefresh} from './heroRefreshPolicy';
import {
  executeBackgroundHeroRefresh,
  HERO_RENDER_LEASE_DURATION_MS,
  renderLibraryHero,
} from './heroRenderService';

let fakeDb = new FakeFirestore();

vi.mock('../../firebaseAdmin', () => ({
  getAdminDb: () => fakeDb,
  formatFirestoreAdminError: (err: unknown) =>
    err instanceof Error ? err.message : String(err),
}));

describe('heroRenderService & heroRefreshPolicy', () => {
  const coverByUrl = new Map<string, CoverAsset>();

  beforeAll(async () => {
    for (let i = 0; i < 20; i++) {
      const url = `https://covers.example.com/b-${i}.jpg`;
      const buf = await makeSyntheticCoverBuffer({baseHueDeg: (i * 19) % 360});
      const asset = await analyzeCoverBuffer(url, buf);
      if (asset) {
        coverByUrl.set(url, asset);
      }
    }
  });

  beforeEach(() => {
    fakeDb = new FakeFirestore();
  });

  async function seedLibrary(
    libraryId: string,
    bookCount: number,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    await fakeDb
      .collection('libraries')
      .doc(libraryId)
      .set({
        name: 'Test Archive',
        ownerId: 'u1',
        ownerName: 'Ada',
        access: {'ada@example.com': 'owner'},
        collaboratorEmails: ['ada@example.com'],
        bookCount,
        ...extra,
      });
    for (let i = 0; i < bookCount; i++) {
      await fakeDb
        .collection('libraries')
        .doc(libraryId)
        .collection('books')
        .doc(`b-${i}`)
        .set({
          title: `Book ${i}`,
          author: `Author ${i}`,
          primaryGenre: i % 2 === 0 ? 'Science Fiction' : 'History',
          coverUrl: `https://covers.example.com/b-${i % 20}.jpg`,
        });
    }
  }

  it('cycles bundled Studio Posters at zero cost when hasAiPlan is false and blocks ai_illustration with FORBIDDEN', async () => {
    await seedLibrary('lib-basic', 2);

    await expect(
      renderLibraryHero('lib-basic', {
        style: 'ai_illustration',
        hasAiPlan: false,
      }),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});

    const first = await renderLibraryHero('lib-basic', {
      style: 'studio_poster',
      hasAiPlan: false,
    });
    expect(first.heroConfig.source).toBe('bundled');
    const firstIndex = first.heroConfig.bundledIndex ?? 0;

    const second = await renderLibraryHero('lib-basic', {
      style: 'studio_poster',
      reshuffle: true,
      hasAiPlan: false,
    });
    expect(second.heroConfig.source).toBe('bundled');
    expect(second.heroConfig.bundledIndex).toBe((firstIndex + 1) % 6);
  });

  it('enforces minCovers PRECONDITION_FAILED and cross-replica lease CONFLICT while preserving existing heroConfig on failure', async () => {
    await seedLibrary('lib-small', 5, {
      heroConfig: {
        style: 'studio_poster',
        seed: 7,
        source: 'bundled',
        bundledIndex: 0,
        featured: [],
      },
    });

    await expect(
      renderLibraryHero('lib-small', {
        style: 'cover_mosaic',
        hasAiPlan: true,
        coverFetcher: async url => coverByUrl.get(url) ?? null,
      }),
    ).rejects.toMatchObject({code: 'PRECONDITION_FAILED'});

    const afterFail = fakeDb.inspectDoc('libraries/lib-small');
    expect(afterFail?.heroConfig).toMatchObject({style: 'studio_poster'});
    expect(afterFail?.heroRenderLeaseUntilMs).toBeUndefined();

    await seedLibrary('lib-leased', 18, {
      heroRenderLeaseUntilMs: 5000 + HERO_RENDER_LEASE_DURATION_MS,
    });
    await expect(
      renderLibraryHero('lib-leased', {
        style: 'cover_mosaic',
        hasAiPlan: true,
        now: () => 5000,
      }),
    ).rejects.toMatchObject({code: 'CONFLICT'});
  });

  it('renders cover styles and illustrations into 3 WebP renditions + LQIP and runs refresh policy accurately', async () => {
    await seedLibrary('lib-full', 18);
    const savedPaths: string[] = [];

    const mosaicRes = await renderLibraryHero('lib-full', {
      style: 'cover_mosaic',
      hasAiPlan: false,
      now: () => 1_700_000_000_000,
      coverFetcher: async url => coverByUrl.get(url) ?? null,
      saveAsset: async path => {
        savedPaths.push(path);
        return `https://storage.example.com/${path}`;
      },
      cleanupAssets: async () => undefined,
    });

    expect(savedPaths).toHaveLength(3);
    expect(mosaicRes.heroConfig.source).toBe('rendered');
    expect(mosaicRes.heroConfig.renditions?.panorama).toContain(
      'panorama.webp',
    );
    expect(mosaicRes.heroConfig.placeholder?.lqip).toMatch(
      /^data:image\/webp;base64,/,
    );
    expect(mosaicRes.heroConfig.featured.length).toBeGreaterThanOrEqual(16);

    expect(
      decideHeroRefresh({
        config: mosaicRes.heroConfig,
        kind: 'added',
        currentBookCount: 21,
      }),
    ).toBe('skip');

    expect(
      decideHeroRefresh({
        config: mosaicRes.heroConfig,
        kind: 'added',
        currentBookCount: 30,
      }),
    ).toBe('render');

    const removedFeaturedId = mosaicRes.heroConfig.featured[0].bookId;
    expect(
      decideHeroRefresh({
        config: mosaicRes.heroConfig,
        kind: 'removed',
        removedBookIds: [removedFeaturedId],
        currentBookCount: 18,
      }),
    ).toBe('render');

    const refreshDecision = await executeBackgroundHeroRefresh(
      'lib-full',
      new Set(['removed']),
      [removedFeaturedId],
      {
        coverFetcher: async url => coverByUrl.get(url) ?? null,
        saveAsset: async path => `https://storage.example.com/${path}`,
        cleanupAssets: async () => undefined,
      },
    );
    expect(refreshDecision).toBe('render');

    const masterPng = await sharp({
      create: {width: 840, height: 360, channels: 3, background: '#9a3412'},
    })
      .png()
      .toBuffer();

    const aiRes = await renderLibraryHero('lib-full', {
      style: 'ai_illustration',
      hasAiPlan: true,
      generateIllustration: async () => masterPng,
      saveAsset: async path => `https://storage.example.com/${path}`,
      cleanupAssets: async () => undefined,
    });
    expect(aiRes.heroConfig.style).toBe('ai_illustration');
    expect(aiRes.heroConfig.source).toBe('rendered');

    expect(
      decideHeroRefresh({
        config: aiRes.heroConfig,
        kind: 'added',
        currentBookCount: 100,
      }),
    ).toBe('skip');
  }, 25_000);
});
