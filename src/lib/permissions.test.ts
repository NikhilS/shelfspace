import {describe, it, expect} from 'vitest';
import {getAccessFromLibrary} from './permissions';
import {type Library} from '../types';

function makeLibrary(overrides: Partial<Library> = {}): Library {
  return {
    id: 'lib-1',
    name: 'Scholarly Archive',
    ownerId: 'owner-1',
    ownerName: 'Scholar',
    bookCount: 10,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('getAccessFromLibrary client RBAC helper suite', () => {
  it('returns null role and all false flags when library or userId is missing', () => {
    expect(getAccessFromLibrary(null, 'u-1', 'u1@example.com')).toEqual({
      role: null,
      isOwner: false,
      canEdit: false,
      canDeleteBook: false,
      canDeleteLibrary: false,
      canView: false,
      isPendingInvite: false,
    });
    expect(
      getAccessFromLibrary(makeLibrary(), undefined, 'u1@example.com'),
    ).toEqual({
      role: null,
      isOwner: false,
      canEdit: false,
      canDeleteBook: false,
      canDeleteLibrary: false,
      canView: false,
      isPendingInvite: false,
    });
  });

  it('grants full owner permissions when userId matches library.ownerId', () => {
    const access = getAccessFromLibrary(
      makeLibrary({ownerId: 'owner-1'}),
      'owner-1',
      'owner@example.com',
    );
    expect(access).toEqual({
      role: 'owner',
      isOwner: true,
      canEdit: true,
      canDeleteBook: true,
      canDeleteLibrary: true,
      canView: true,
      isPendingInvite: false,
    });
  });

  it('resolves collaborator access from normalized lowercase or exact-case email map', () => {
    const lib = makeLibrary({
      access: {
        'editor@example.com': 'editor',
        'MixedCase@Example.com': 'viewer',
      },
    });

    const editorAccess = getAccessFromLibrary(
      lib,
      'collab-1',
      '  EDITOR@example.com ',
    );
    expect(editorAccess).toEqual({
      role: 'editor',
      isOwner: false,
      canEdit: true,
      canDeleteBook: true,
      canDeleteLibrary: false,
      canView: true,
      isPendingInvite: false,
    });

    const viewerAccess = getAccessFromLibrary(
      lib,
      'collab-2',
      'MixedCase@Example.com',
    );
    expect(viewerAccess).toEqual({
      role: 'viewer',
      isOwner: false,
      canEdit: false,
      canDeleteBook: false,
      canDeleteLibrary: false,
      canView: true,
      isPendingInvite: false,
    });
  });

  it('falls back to callerRole and elevates admin callerRole to owner', () => {
    const adminFallback = getAccessFromLibrary(
      makeLibrary({callerRole: 'admin'}),
      'superadmin-uid',
      'admin@example.com',
    );
    expect(adminFallback).toEqual({
      role: 'owner',
      isOwner: true,
      canEdit: true,
      canDeleteBook: true,
      canDeleteLibrary: true,
      canView: true,
      isPendingInvite: false,
    });

    const viewerFallback = getAccessFromLibrary(
      makeLibrary({callerRole: 'viewer'}),
      'viewer-uid',
      'viewer@example.com',
    );
    expect(viewerFallback.role).toBe('viewer');
    expect(viewerFallback.canView).toBe(true);
    expect(viewerFallback.canEdit).toBe(false);
    expect(viewerFallback.canDeleteBook).toBe(false);
    expect(viewerFallback.canDeleteLibrary).toBe(false);

    // Interactive platform admin explicitly listed as viewer in access map still resolves owner from server callerRole
    const elevatedAdmin = getAccessFromLibrary(
      makeLibrary({
        callerRole: 'owner',
        access: {'admin@example.com': 'viewer'},
      }),
      'admin-uid',
      'admin@example.com',
    );
    expect(elevatedAdmin).toEqual({
      role: 'owner',
      isOwner: true,
      canEdit: true,
      canDeleteBook: true,
      canDeleteLibrary: true,
      canView: true,
      isPendingInvite: false,
    });
  });

  it('locks write permissions when inviteStatus is pending while preserving read-only preview', () => {
    const pendingEditor = getAccessFromLibrary(
      makeLibrary({
        callerRole: 'editor',
        inviteStatus: 'pending',
      }),
      'collab-pending',
      'pending-editor@example.com',
    );
    expect(pendingEditor).toEqual({
      role: 'editor',
      isOwner: false,
      canEdit: false,
      canDeleteBook: false,
      canDeleteLibrary: false,
      canView: true,
      isPendingInvite: true,
    });
  });
});
