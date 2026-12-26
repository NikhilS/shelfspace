// @vitest-environment node
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {createFakeFirestore} from '../../testing/fakeFirestore';
import {
  getConstellationTopology,
  saveClusterCoordinates,
  saveConstellationTopology,
} from './constellationTopologyService';

let activeFake = createFakeFirestore();

vi.mock('../firebaseAdmin', () => ({
  getAdminDb: () => activeFake.db,
}));

describe('constellationTopologyService', () => {
  beforeEach(() => {
    activeFake = createFakeFirestore();
    vi.clearAllMocks();
  });

  it('persists library topology to /libraries/{id}/computed/constellation and syncs bookDetails without bumping books.updatedAt', async () => {
    const originalUpdatedAt = '2026-01-10T00:00:00.000Z';
    activeFake.fake.seedDoc('libraries/lib-1/books/b1', {
      id: 'b1',
      title: 'Dune',
      author: 'Frank Herbert',
      updatedAt: originalUpdatedAt,
    });
    activeFake.fake.seedDoc('libraries/lib-1/books/b2', {
      id: 'b2',
      title: 'Hyperion',
      author: 'Dan Simmons',
      updatedAt: originalUpdatedAt,
    });

    const saved = await saveConstellationTopology('user-1', {
      libraryId: 'lib-1',
      layoutVersion: 2,
      bookCount: 2,
      embeddedBookIdsHash: 'h_2_abc',
      clusters: [
        {
          id: 0,
          name: 'Galactic Empires',
          thesis: 'Interstellar politics and ecology.',
        },
      ],
      points: [
        {
          bookId: 'b1',
          x: -25.123456,
          y: 12.987654,
          clusterId: 0,
          neighbors: [{bookId: 'b2', clusterId: 0, similarity: 0.941234}],
        },
        {
          bookId: 'b2',
          x: -18.5,
          y: 14.25,
          clusterId: 0,
          neighbors: [{bookId: 'b1', clusterId: 0, similarity: 0.941234}],
        },
      ],
      bridges: [],
    });

    expect(saved.scope).toBe('library');
    expect(saved.layoutVersion).toBe(2);
    expect(saved.points[0].x).toBe(-25.1235);
    expect(saved.points[0].neighbors[0].similarity).toBe(0.9412);

    // Cached topology reads back in 1 Firestore read
    const readSpy = vi.spyOn(activeFake.fake, 'readDocSnapshot');
    const fetched = await getConstellationTopology('user-1', {
      libraryId: 'lib-1',
    });
    expect(readSpy).toHaveBeenCalledTimes(1);
    expect(fetched?.layoutVersion).toBe(2);
    expect(fetched?.embeddedBookIdsHash).toBe('h_2_abc');
    expect(fetched?.points).toHaveLength(2);

    // bookDetails received clusterCoordinates
    const b1Details = activeFake.fake.inspectDoc(
      'libraries/lib-1/bookDetails/b1',
    );
    expect(b1Details?.clusterCoordinates).toEqual({
      x: -25.1235,
      y: 12.9877,
      clusterId: 0,
      clusterName: 'Galactic Empires',
      clusterThesis: 'Interstellar politics and ecology.',
    });

    // CRITICAL: Core book doc updatedAt must NOT be bumped (prevents syncChanges churn)
    expect(
      activeFake.fake.inspectDoc('libraries/lib-1/books/b1')?.updatedAt,
    ).toBe(originalUpdatedAt);
    expect(
      activeFake.fake.inspectDoc('libraries/lib-1/books/b2')?.updatedAt,
    ).toBe(originalUpdatedAt);
  });

  it('persists Reading Room topology to /users/{uid}/computed/readingConstellation and supports standalone saveClusterCoordinates', async () => {
    await saveConstellationTopology('user-42', {
      includeWantToRead: true,
      bookCount: 1,
      embeddedBookIdsHash: 'h_1_def',
      clusters: [
        {
          id: 0,
          name: 'Labyrinthine Speculation',
          thesis: 'Impossible architecture and memory.',
        },
      ],
      points: [
        {
          bookId: 'b9',
          libraryId: 'lib-home',
          x: 10,
          y: -15,
          clusterId: 0,
          neighbors: [],
        },
      ],
      bridges: [],
    });

    const readingTopology = await getConstellationTopology('user-42');
    expect(readingTopology?.scope).toBe('reading');
    expect(readingTopology?.includeWantToRead).toBe(true);
    expect(
      activeFake.fake.inspectDoc('users/user-42/computed/readingConstellation'),
    ).toBeDefined();

    // Standalone saveClusterCoordinates writes ONLY bookDetails
    activeFake.fake.seedDoc('libraries/lib-home/books/b9', {
      id: 'b9',
      title: 'Piranesi',
      updatedAt: '2026-02-01T00:00:00.000Z',
    });
    const res = await saveClusterCoordinates('lib-home', [
      {
        bookId: 'b9',
        x: 42.5,
        y: -8.25,
        clusterId: 2,
        clusterName: 'Mythic Halls',
      },
    ]);
    expect(res).toEqual({success: true, updatedCount: 1});
    expect(
      activeFake.fake.inspectDoc('libraries/lib-home/bookDetails/b9')
        ?.clusterCoordinates,
    ).toMatchObject({
      x: 42.5,
      y: -8.25,
      clusterId: 2,
      clusterName: 'Mythic Halls',
    });
    expect(
      activeFake.fake.inspectDoc('libraries/lib-home/books/b9')?.updatedAt,
    ).toBe('2026-02-01T00:00:00.000Z');
  });
});
