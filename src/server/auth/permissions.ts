import {TRPCError} from '@trpc/server';
import {verifyLibraryAccess as verifyLibraryMembership} from '../services/library';
import type {AuthUser, LibraryRole} from './types';

const ROLE_HIERARCHY: Record<LibraryRole, number> = {
  owner: 3,
  editor: 2,
  viewer: 1,
};

/**
 * Returns true if `callerRole` meets or exceeds `requiredRole` in the library role hierarchy.
 */
export function hasSufficientRole(
  callerRole: LibraryRole,
  requiredRole: LibraryRole,
): boolean {
  return (
    (ROLE_HIERARCHY[callerRole] ?? 0) >= (ROLE_HIERARCHY[requiredRole] ?? 0)
  );
}

/**
 * Asserts caller has required permission for a library.
 * Throws TRPCError(UNAUTHORIZED) if user is not logged in.
 * Throws TRPCError(FORBIDDEN) if user lacks the required role.
 */
export async function assertLibraryAccess(
  user: AuthUser | null,
  libraryId: string,
  requiredRole: LibraryRole = 'viewer',
  options?: {allowAdminOverride?: boolean},
): Promise<boolean | {role: string; userId: string}> {
  if (!user || !user.uid) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'Not authenticated',
    });
  }

  if (options) {
    return verifyLibraryMembership(
      user.uid,
      user.email,
      libraryId,
      requiredRole,
      options,
    );
  }

  return verifyLibraryMembership(user.uid, user.email, libraryId, requiredRole);
}

/**
 * Helper specifically for write/edit access.
 */
export async function assertLibraryWriteAccess(
  libraryId: string,
  user: AuthUser | null,
): Promise<boolean | {role: string; userId: string}> {
  return assertLibraryAccess(user, libraryId, 'editor');
}

/**
 * Helper specifically for read/viewer access.
 */
export async function assertLibraryReadAccess(
  libraryId: string,
  user: AuthUser | null,
): Promise<boolean | {role: string; userId: string}> {
  return assertLibraryAccess(user, libraryId, 'viewer');
}
