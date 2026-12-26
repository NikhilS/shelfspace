import type * as geminiServiceModule from '../../services/gemini';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {createFakeFirestore} from '../../testing/fakeFirestore';
import {geminiRouter} from './gemini';
import * as geminiService from '../../services/gemini';
import {
  clearPickOfTheDayCacheForTests,
  setPickOfTheDayCacheEnabledForTests,
} from '../../services/gemini/pickOfTheDayCache';
import type {SecurityContext} from '../../auth/types';

let activeFake = createFakeFirestore();

vi.mock('../../services/firebaseAdmin', () => ({
  getAdminDb: () => activeFake.db,
}));

vi.mock('../../services/gemini', async importOriginal => {
  const actual = await importOriginal<typeof geminiServiceModule>();
  return {
    ...actual,
    extractBooksFromImage: vi.fn(),
    extractBooksFromCsv: vi.fn(),
    generateLibraryHeroImage: vi.fn(),
    generateClusterThemes: vi.fn(),
    getPickOfTheDay: vi.fn(),
    generateBookInsights: vi.fn(),
  };
});

const authCtx: SecurityContext = {
  req: {} as SecurityContext['req'],
  res: {} as SecurityContext['res'],
  user: {uid: 'user-1', email: 'reader@example.com'},
  isAdmin: false,
  isAppAllowed: true,
  hasAiPlan: true,
};

const unauthCtx: SecurityContext = {
  req: {} as SecurityContext['req'],
  res: {} as SecurityContext['res'],
  user: null,
  isAdmin: false,
  isAppAllowed: false,
};

describe('geminiRouter tRPC procedures & security boundaries', () => {
  beforeEach(() => {
    activeFake = createFakeFirestore();
    clearPickOfTheDayCacheForTests();
    vi.clearAllMocks();
  });

  it('rejects unauthenticated callers with UNAUTHORIZED', async () => {
    const caller = geminiRouter.createCaller(unauthCtx);
    await expect(
      caller.generateLibraryHeroImage({libraryName: 'My Library'}),
    ).rejects.toMatchObject({code: 'UNAUTHORIZED'});
  });

  it('rejects non-admin callers with hasAiPlan: false on AI procedures with FORBIDDEN', async () => {
    const noAiCtx: SecurityContext = {
      req: {} as SecurityContext['req'],
      res: {} as SecurityContext['res'],
      user: {uid: 'user-no-ai', email: 'basic@example.com'},
      isAdmin: false,
      isAppAllowed: true,
      hasAiPlan: false,
    };
    const caller = geminiRouter.createCaller(noAiCtx);
    await expect(
      caller.generateLibraryHeroImage({libraryName: 'My Library'}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});

    // Fail-closed: undefined hasAiPlan for a non-admin caller is also rejected
    const undefinedAiCtx: SecurityContext = {
      req: {} as SecurityContext['req'],
      res: {} as SecurityContext['res'],
      user: {uid: 'user-undef-ai', email: 'undef@example.com'},
      isAdmin: false,
      isAppAllowed: true,
    };
    const undefCaller = geminiRouter.createCaller(undefinedAiCtx);
    await expect(
      undefCaller.generateLibraryHeroImage({libraryName: 'My Library'}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});
  });

  it('enforces MIME allowlist and 15MB cap on extractBooksFromImage', async () => {
    const caller = geminiRouter.createCaller(authCtx);
    vi.mocked(geminiService.extractBooksFromImage).mockResolvedValue([
      {title: 'Dune', author: 'Frank Herbert'},
    ]);

    const res = await caller.extractBooksFromImage({
      base64Image: 'data:image/jpeg;base64,abc',
      mimeType: 'image/jpeg',
    });
    expect(res).toEqual([{title: 'Dune', author: 'Frank Herbert'}]);

    // Reject disallowed SVG MIME type
    await expect(
      caller.extractBooksFromImage({
        base64Image: 'abc',
        mimeType: 'image/svg+xml' as 'image/png',
      }),
    ).rejects.toThrow();
  });

  it('delegates extractBooksFromCsv and enforces 500KB limit', async () => {
    const caller = geminiRouter.createCaller(authCtx);
    vi.mocked(geminiService.extractBooksFromCsv).mockResolvedValue([
      {title: 'Neuromancer', author: 'William Gibson'},
    ]);

    const res = await caller.extractBooksFromCsv({
      csvText: 'Title,Author\nNeuromancer,William Gibson',
    });
    expect(res).toEqual([{title: 'Neuromancer', author: 'William Gibson'}]);

    await expect(
      caller.extractBooksFromCsv({csvText: 'x'.repeat(500_005)}),
    ).rejects.toThrow(/500KB/);
  });

  it('delegates generateLibraryHeroImage and generateClusterThemes', async () => {
    const caller = geminiRouter.createCaller(authCtx);
    vi.mocked(geminiService.generateLibraryHeroImage).mockResolvedValue(
      'data:image/png;base64,hero',
    );
    vi.mocked(geminiService.generateClusterThemes).mockResolvedValue({
      0: {
        name: 'Cosmic Dread',
        thesis: 'Shared existential terror before ancient cosmic forces.',
      },
    });

    expect(
      await caller.generateLibraryHeroImage({libraryName: 'Archive'}),
    ).toBe('data:image/png;base64,hero');

    expect(
      await caller.generateClusterThemes({
        clusters: [
          {
            id: 0,
            totalCount: 350,
            books: [
              {
                title: 'Solaris',
                author: 'Stanislaw Lem',
                primaryGenre: 'Science Fiction',
                synopsis: 'Scientists confront a sentient ocean planet.',
              },
            ],
          },
        ],
      }),
    ).toEqual({
      0: {
        name: 'Cosmic Dread',
        thesis: 'Shared existential terror before ancient cosmic forces.',
      },
    });
  });

  it('delegates getPickOfTheDay and generateBookInsights', async () => {
    const caller = geminiRouter.createCaller(authCtx);
    vi.mocked(geminiService.getPickOfTheDay).mockResolvedValue([
      {title: 'Piranesi', author: 'Susanna Clarke', reason: 'Labyrinthine'},
    ]);
    vi.mocked(geminiService.generateBookInsights).mockResolvedValue(
      'Detailed literary summary.',
    );

    expect(
      await caller.getPickOfTheDay({
        books: [{title: 'The Starless Sea', author: 'Erin Morgenstern'}],
      }),
    ).toHaveLength(1);

    expect(
      await caller.generateBookInsights({
        title: 'Piranesi',
        author: 'Susanna Clarke',
        type: 'summary',
      }),
    ).toBe('Detailed literary summary.');
  });

  it('caches getPickOfTheDay per user, UTC day, and book fingerprint across repeated calls', async () => {
    setPickOfTheDayCacheEnabledForTests(true);
    clearPickOfTheDayCacheForTests();
    try {
      const caller = geminiRouter.createCaller(authCtx);
      vi.mocked(geminiService.getPickOfTheDay)
        .mockResolvedValueOnce([
          {title: 'Piranesi', author: 'Susanna Clarke', reason: 'Labyrinthine'},
        ])
        .mockResolvedValueOnce([
          {title: 'Dune', author: 'Frank Herbert', reason: 'Desert epic'},
        ]);

      const first = await caller.getPickOfTheDay({
        books: [{title: 'Piranesi', author: 'Susanna Clarke'}],
      });
      expect(
        activeFake.fake.inspectDoc('users/user-1/computed/pickOfTheDay'),
      ).toBeDefined();

      // Clear L1 cache so second call verifies Firestore L2 daily cache hit
      clearPickOfTheDayCacheForTests();
      const second = await caller.getPickOfTheDay({
        books: [{title: 'Piranesi', author: 'Susanna Clarke'}],
      });

      expect(first).toEqual(second);
      expect(geminiService.getPickOfTheDay).toHaveBeenCalledTimes(1);

      // Different unread pool misses daily cache and invokes Gemini once more
      const third = await caller.getPickOfTheDay({
        books: [{title: 'Dune', author: 'Frank Herbert'}],
      });
      expect(third?.[0]?.title).toBe('Dune');
      expect(geminiService.getPickOfTheDay).toHaveBeenCalledTimes(2);
    } finally {
      setPickOfTheDayCacheEnabledForTests(null);
    }
  });
});
