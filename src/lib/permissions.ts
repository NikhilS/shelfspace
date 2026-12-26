import {type Library} from '../types';

export interface LibraryAccess {
  role: 'owner' | 'editor' | 'viewer' | null;
  isOwner: boolean;
  canEdit: boolean;
  canDeleteBook: boolean;
  canDeleteLibrary: boolean;
  canView: boolean;
}

const ROLE_RANK: Record<'owner' | 'editor' | 'viewer', number> = {
  viewer: 1,
  editor: 2,
  owner: 3,
};

function resolveExplicitAccessRole(
  access: Library['access'],
  userEmail: string | undefined | null,
  normalizedEmail: string | undefined,
): 'owner' | 'editor' | 'viewer' | null {
  if (!access) {
    return null;
  }
  if (normalizedEmail && access[normalizedEmail]) {
    return access[normalizedEmail];
  }
  if (userEmail && access[userEmail]) {
    return access[userEmail];
  }
  if (normalizedEmail) {
    for (const [rawKey, roleVal] of Object.entries(access)) {
      if (rawKey.trim().toLowerCase() === normalizedEmail && roleVal) {
        return roleVal;
      }
    }
  }
  return null;
}

export function getAccessFromLibrary(
  library: Library | null,
  userId: string | undefined,
  userEmail: string | undefined | null,
): LibraryAccess {
  if (!library || !userId) {
    return {
      role: null,
      isOwner: false,
      canEdit: false,
      canDeleteBook: false,
      canDeleteLibrary: false,
      canView: false,
    };
  }

  let role: 'owner' | 'editor' | 'viewer' | null;
  const normalizedEmail = userEmail?.trim().toLowerCase();

  if (library.ownerId === userId) {
    role = 'owner';
  } else {
    const accessRole = resolveExplicitAccessRole(
      library.access,
      userEmail,
      normalizedEmail,
    );
    const serverRole: 'owner' | 'editor' | 'viewer' | null = library.callerRole
      ? library.callerRole === 'admin'
        ? 'owner'
        : library.callerRole
      : null;

    if (accessRole && serverRole) {
      role =
        ROLE_RANK[serverRole] >= ROLE_RANK[accessRole]
          ? serverRole
          : accessRole;
    } else {
      role = serverRole ?? accessRole;
    }
  }

  return {
    role,
    isOwner: role === 'owner',
    canEdit: role === 'owner' || role === 'editor',
    canDeleteBook: role === 'owner' || role === 'editor',
    canDeleteLibrary: role === 'owner',
    canView: role === 'owner' || role === 'editor' || role === 'viewer',
  };
}
