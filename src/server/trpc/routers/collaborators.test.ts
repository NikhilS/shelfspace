import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth';
import {
  acceptLibraryInvite,
  getCollaboratorStatuses,
  getLibrary,
  leaveLibrary,
  listKnownCollaborators,
  removeCollaborator,
  upsertCollaborator,
} from '../../services/library';
import {collaboratorsRouter} from './collaborators';

vi.mock('../../services/library', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getCollaboratorStatuses: vi.fn(),
    listKnownCollaborators: vi.fn(),
    upsertCollaborator: vi.fn(),
    removeCollaborator: vi.fn(),
    leaveLibrary: vi.fn(),
    acceptLibraryInvite: vi.fn(),
    getLibrary: vi.fn(),
  };
});

describe('collaboratorsRouter (AIP-159 "-" cross-library & "me" leave)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const makeCaller = (role: 'owner' | 'viewer' = 'owner') =>
    collaboratorsRouter.createCaller({
      user: {uid: 'u-1', email: 'owner@example.com', displayName: 'Owner'},
      isAppAllowed: true,
      isAdmin: false,
      libraryAccessCache: new Map([['lib-1', {role, libraryData: {}}]]),
    } as SecurityContext);

  it('supports libraryId "-" for known collaborators and enforces owner access on specific library list', async () => {
    vi.mocked(listKnownCollaborators).mockResolvedValueOnce({
      contacts: [{email: 'friend@example.com', displayName: 'Friend'}],
    });
    const viewerCaller = makeCaller('viewer');
    expect(
      await viewerCaller.list({libraryId: '-', excludeLibraryId: 'lib-1'}),
    ).toEqual({
      collaborators: [{email: 'friend@example.com', displayName: 'Friend'}],
    });

    await expect(viewerCaller.list({libraryId: 'lib-1'})).rejects.toMatchObject(
      {code: 'FORBIDDEN'},
    );

    const ownerCaller = makeCaller('owner');
    vi.mocked(getCollaboratorStatuses).mockResolvedValueOnce({
      collaborators: [
        {
          email: 'owner@example.com',
          role: 'owner',
          allowlistStatus: 'approved',
          inviteStatus: 'active',
        },
      ],
    });
    expect(
      (await ownerCaller.list({libraryId: 'lib-1'})).collaborators,
    ).toHaveLength(1);
  });

  it('handles upsert, owner collaborator removal, "me" self-leave, and acceptInvite', async () => {
    const ownerCaller = makeCaller('owner');
    vi.mocked(upsertCollaborator).mockResolvedValueOnce({
      success: true,
      email: 'friend@example.com',
      role: 'editor',
    } as never);
    await ownerCaller.upsert({
      libraryId: 'lib-1',
      email: 'friend@example.com',
      role: 'editor',
    });
    expect(upsertCollaborator).toHaveBeenCalledTimes(1);

    vi.mocked(removeCollaborator).mockResolvedValueOnce({
      success: true,
    } as never);
    expect(
      await ownerCaller.delete({
        libraryId: 'lib-1',
        email: 'Friend@Example.com',
      }),
    ).toEqual({id: 'friend@example.com', deleted: true});

    vi.mocked(leaveLibrary).mockResolvedValueOnce({success: true} as never);
    expect(await ownerCaller.delete({libraryId: 'lib-1', email: 'me'})).toEqual(
      {id: 'me', deleted: true},
    );

    vi.mocked(acceptLibraryInvite).mockResolvedValueOnce({
      success: true,
    } as never);
    vi.mocked(getLibrary).mockResolvedValueOnce({
      id: 'lib-1',
      name: 'Shared Shelf',
      ownerId: 'u-2',
      callerRole: 'editor',
    } as never);
    expect(await ownerCaller.acceptInvite({libraryId: 'lib-1'})).toMatchObject({
      id: 'lib-1',
      callerRole: 'editor',
    });
  });
});
