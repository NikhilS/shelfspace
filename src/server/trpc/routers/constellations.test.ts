import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth';
import {
  getConstellationTopology,
  saveConstellationTopology,
} from '../../services/book';
import {generateClusterThemes} from '../../services/gemini';
import {verifyLibraryAccess} from '../../services/library';
import {constellationsRouter} from './constellations';

vi.mock('../../services/book', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getConstellationTopology: vi.fn(),
    saveConstellationTopology: vi.fn(),
  };
});

vi.mock('../../services/library', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    verifyLibraryAccess: vi.fn(),
  };
});

vi.mock('../../services/gemini', () => ({
  generateClusterThemes: vi.fn(),
}));

describe('constellationsRouter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const makeCaller = (hasAiPlan: boolean) =>
    constellationsRouter.createCaller({
      user: {uid: 'u-1', email: 'editor@example.com'},
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan,
    } as SecurityContext);

  it('verifies library access on get and save and enforces AI Plan on generateThemes', async () => {
    vi.mocked(verifyLibraryAccess).mockResolvedValue(true);
    vi.mocked(getConstellationTopology).mockResolvedValueOnce(null);

    const basicCaller = makeCaller(false);
    expect(await basicCaller.get({libraryId: 'lib-1'})).toBeNull();
    expect(verifyLibraryAccess).toHaveBeenCalledWith(
      'u-1',
      'editor@example.com',
      'lib-1',
      'viewer',
      expect.any(Object),
    );

    vi.mocked(saveConstellationTopology).mockResolvedValueOnce({
      embeddedBookIdsHash: 'fp-1',
    } as never);
    await basicCaller.save({
      libraryId: 'lib-1',
      embeddedBookIdsHash: 'fp-1',
      bookCount: 2,
      points: [
        {bookId: 'b-1', x: 0.1, y: 0.2, clusterId: 0, neighbors: []},
        {bookId: 'b-2', x: 0.3, y: 0.4, clusterId: 0, neighbors: []},
      ],
      clusters: [{id: 0, name: 'Theme', thesis: 'Shared literary motifs.'}],
      bridges: [],
    });
    expect(saveConstellationTopology).toHaveBeenCalledTimes(1);

    await expect(
      basicCaller.generateThemes({clusters: []}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});

    const aiCaller = makeCaller(true);
    vi.mocked(generateClusterThemes).mockResolvedValueOnce({
      0: {name: 'Cosmic Dread', thesis: 'Ancient frontiers.'},
    });
    expect(
      await aiCaller.generateThemes({
        clusters: [{id: 0, books: [{title: 'Dune'}]}],
      }),
    ).toEqual({
      themes: {0: {name: 'Cosmic Dread', thesis: 'Ancient frontiers.'}},
    });
  });
});
