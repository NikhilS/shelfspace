import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth';
import {
  captureLibraryAccess,
  createLibrary,
  deleteLibrary,
  getLibrary,
  getUserLibraries,
  renderLibraryHero,
  resetMetadata,
  updateLibrary,
  uploadImage,
} from '../../services/library';
import {librariesRouter} from './libraries';

vi.mock('../../services/library', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    captureLibraryAccess: vi.fn(),
    getUserLibraries: vi.fn(),
    getLibrary: vi.fn(),
    createLibrary: vi.fn(),
    updateLibrary: vi.fn(),
    deleteLibrary: vi.fn(),
    renderLibraryHero: vi.fn(),
    resetMetadata: vi.fn(),
    uploadImage: vi.fn(),
  };
});

describe('librariesRouter', () => {
  const sampleRecord = {
    id: 'lib-1',
    name: 'Sterling Place',
    ownerId: 'u-1',
    ownerName: 'Owner',
    createdAt: '2026-01-01T00:00:00.000Z',
    callerRole: 'owner' as const,
    bookCount: 42,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(captureLibraryAccess).mockImplementation(async () => ({
      result: {role: 'owner'},
      captured: {role: 'owner', libraryData: sampleRecord},
    }));
  });

  const makeCaller = () =>
    librariesRouter.createCaller({
      user: {uid: 'u-1', email: 'owner@example.com', displayName: 'Owner'},
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: true,
      libraryAccessCache: new Map([
        ['lib-1', {role: 'owner', libraryData: sampleRecord}],
      ]),
    } as unknown as SecurityContext);

  it('returns canonical LibraryApiRecord resources on get, create, update (with updateMask), and renderHero', async () => {
    const caller = makeCaller();

    vi.mocked(getUserLibraries).mockResolvedValueOnce({
      libraries: [sampleRecord],
    });
    expect((await caller.list({})).libraries).toHaveLength(1);

    vi.mocked(getLibrary).mockResolvedValue(sampleRecord);
    expect(await caller.get({libraryId: 'lib-1'})).toEqual(sampleRecord);

    vi.mocked(createLibrary).mockResolvedValueOnce({
      id: 'lib-1',
      library: sampleRecord,
    });
    expect(await caller.create({name: 'Sterling Place'})).toEqual(sampleRecord);

    vi.mocked(updateLibrary).mockResolvedValueOnce({success: true});
    await caller.update({
      libraryId: 'lib-1',
      name: 'Renamed',
      heroConfig: null,
      updateMask: ['name'],
    });
    expect(updateLibrary).toHaveBeenCalledWith(
      'u-1',
      'owner@example.com',
      'lib-1',
      {name: 'Renamed'},
      expect.objectContaining({skipAccessCheck: true}),
    );

    vi.mocked(renderLibraryHero).mockResolvedValueOnce({
      heroConfig: {
        style: 'spectrum',
        seed: 7,
        source: 'rendered',
        featured: [],
      },
    });
    const rendered = await caller.renderHero({
      libraryId: 'lib-1',
      style: 'spectrum',
    });
    expect(rendered.heroConfig?.style).toBe('spectrum');

    vi.mocked(resetMetadata).mockResolvedValueOnce({
      success: true,
      resetCount: 5,
    } as never);
    expect(
      await caller.resetMetadata({libraryId: 'lib-1', metadataType: 'geo'}),
    ).toMatchObject({resetCount: 5});

    vi.mocked(uploadImage).mockResolvedValueOnce({
      url: 'https://storage.example.com/cover.webp',
    });
    expect(
      await caller.uploadMedia({
        libraryId: 'lib-1',
        path: 'covers/b1.webp',
        base64Data: 'data:image/webp;base64,AAAA',
      }),
    ).toEqual({url: 'https://storage.example.com/cover.webp'});

    vi.mocked(deleteLibrary).mockResolvedValueOnce({success: true});
    expect(await caller.delete({libraryId: 'lib-1'})).toEqual({
      id: 'lib-1',
      deleted: true,
    });
  });
});
