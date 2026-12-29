import {AsyncLocalStorage} from 'node:async_hooks';
import {
  getAdminDb,
  formatFirestoreAdminError,
  FieldValue,
} from '../firebaseAdmin';
import {TRPCError} from '@trpc/server';
import {
  type LibraryRole,
  addAllowlistUser,
  getAllowlistPermissions,
  ensureInvitedWaitlistEntry,
  getAllowlistPermissionsBulk,
} from '../../auth';
import {
  SchemaValidationError,
  safeIdSchema,
  validateAndNormalizeEmail,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {
  storedLibraryDocSchema,
  type CollaboratorInviteStatus,
  type StoredCollaboratorInvite,
} from '../../../schemas/library';
import {
  computeCollaboratorEmails,
  deriveHumanDisplayName,
  parseAndSelfHealLibrarySnapshot,
} from './libraryCrudService';
import {libraryMetadataCache} from './libraryMetadataCache';
import {serverLogger} from '../../logging/logger';

export const MAX_COLLABORATORS_PER_LIBRARY = 50;
const INVITE_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const MAX_INVITES_PER_WINDOW = 20;

const inviteTimestampsByCaller = new Map<string, number[]>();

export function resetShareRateLimitForTests(): void {
  inviteTimestampsByCaller.clear();
}

function enforceInviteRateLimit(callerId: string): void {
  if (!callerId) {
    return;
  }
  const now = Date.now();
  const cutoff = now - INVITE_RATE_LIMIT_WINDOW_MS;
  const recent = (inviteTimestampsByCaller.get(callerId) || []).filter(
    ts => ts > cutoff,
  );
  if (recent.length >= MAX_INVITES_PER_WINDOW) {
    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message:
        'Too many invitations sent recently. Please wait a few minutes before inviting more people.',
    });
  }
  recent.push(now);
  inviteTimestampsByCaller.set(callerId, recent);
}

/**
 * Canonicalizes an email address for identity matching so Gmail dot-aliases
 * (`first.last@gmail.com` vs `firstlast@gmail.com`) and `@googlemail.com`
 * resolve to the same Google account while preserving `+tag` sub-addresses.
 */
export function canonicalizeEmailForMatch(rawEmail: string): string {
  const clean = rawEmail.trim().toLowerCase();
  const atIdx = clean.lastIndexOf('@');
  if (atIdx <= 0) {
    return clean;
  }
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    const plusIdx = local.indexOf('+');
    const basePart = plusIdx >= 0 ? local.slice(0, plusIdx) : local;
    const tagPart = plusIdx >= 0 ? local.slice(plusIdx) : '';
    return `${basePart.replace(/\./g, '')}${tagPart}@gmail.com`;
  }
  return clean;
}

export interface CollaboratorMatchResult {
  matchedKey: string;
  role: LibraryRole;
  inviteStatus: CollaboratorInviteStatus;
  invite?: StoredCollaboratorInvite;
}

export function resolveCollaboratorEntry(
  userEmail: string | undefined,
  userId: string | undefined,
  libData: Record<string, unknown>,
): CollaboratorMatchResult | null {
  const accessMap: Record<string, string> =
    (libData.access as Record<string, string> | undefined) || {};
  const invitesMap: Record<string, StoredCollaboratorInvite> =
    (libData.collaboratorInvites as
      Record<string, StoredCollaboratorInvite> | undefined) || {};

  const resolveInviteForKey = (
    key: string,
  ): StoredCollaboratorInvite | undefined => {
    const lowerKey = key.trim().toLowerCase();
    if (invitesMap[lowerKey]) {
      return invitesMap[lowerKey];
    }
    if (invitesMap[key]) {
      return invitesMap[key];
    }
    const targetCanonical = canonicalizeEmailForMatch(lowerKey);
    for (const [invKey, invVal] of Object.entries(invitesMap)) {
      if (canonicalizeEmailForMatch(invKey) === targetCanonical) {
        return invVal;
      }
    }
    return undefined;
  };

  const buildMatch = (
    matchedKey: string,
    roleVal: string,
  ): CollaboratorMatchResult => {
    const role = roleVal as LibraryRole;
    if (role === 'owner') {
      return {matchedKey, role, inviteStatus: 'active'};
    }
    const invite = resolveInviteForKey(matchedKey);
    const inviteStatus: CollaboratorInviteStatus =
      invite?.status === 'pending' ? 'pending' : 'active';
    return {
      matchedKey,
      role,
      inviteStatus,
      ...(invite ? {invite} : {}),
    };
  };

  if (userEmail && accessMap[userEmail]) {
    return buildMatch(userEmail, accessMap[userEmail]);
  }

  const normalizedEmail = userEmail?.trim().toLowerCase();
  if (normalizedEmail) {
    if (accessMap[normalizedEmail]) {
      return buildMatch(normalizedEmail, accessMap[normalizedEmail]);
    }
    const canonicalTarget = canonicalizeEmailForMatch(normalizedEmail);
    for (const [rawKey, roleVal] of Object.entries(accessMap)) {
      if (roleVal && canonicalizeEmailForMatch(rawKey) === canonicalTarget) {
        return buildMatch(rawKey, roleVal);
      }
    }
  }

  if (userId) {
    for (const [invKey, invVal] of Object.entries(invitesMap)) {
      if (invVal?.uid === userId && invVal.status === 'active') {
        const invCanonical = canonicalizeEmailForMatch(invKey);
        for (const [rawKey, roleVal] of Object.entries(accessMap)) {
          if (roleVal && canonicalizeEmailForMatch(rawKey) === invCanonical) {
            return buildMatch(rawKey, roleVal);
          }
        }
      }
    }
  }

  return null;
}

export interface ResolvedLibraryAccess {
  role: LibraryRole;
  inviteStatus?: CollaboratorInviteStatus;
  libraryData?: Record<string, unknown>;
}

const ROLE_HIERARCHY: Record<LibraryRole, number> = {
  owner: 3,
  editor: 2,
  viewer: 1,
};

// Request-isolated AsyncLocalStorage store so concurrent requests for the same
// userId/libraryId never share or clobber authorization state across await boundaries.
const accessCaptureStorage = new AsyncLocalStorage<{
  access?: ResolvedLibraryAccess;
}>();

/**
 * Executes an async callback within an isolated AsyncLocalStorage frame to capture
 * the resolved library role and document data without any shared module-global state.
 */
export async function captureLibraryAccess<T>(
  fn: () => Promise<T>,
): Promise<{result: T; captured?: ResolvedLibraryAccess}> {
  const store: {access?: ResolvedLibraryAccess} = {};
  const result = await accessCaptureStorage.run(store, fn);
  return {result, captured: store.access};
}

function assertSafeLibraryId(libraryId: string): string {
  const parsed = safeIdSchema.safeParse(libraryId);
  if (!parsed.success) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `Invalid libraryId: ${parsed.error.issues[0]?.message || 'invalid format'}`,
    });
  }
  return parsed.data;
}

export function evaluateRoleFromLibraryData(
  userId: string,
  userEmail: string | undefined,
  libData: Record<string, unknown>,
): LibraryRole | null {
  const ownerId = libData.ownerId as string | undefined;
  if (ownerId === userId) {
    return 'owner';
  }
  const match = resolveCollaboratorEntry(userEmail, userId, libData);
  return match ? match.role : null;
}

async function resolveAdminOverridePermission(
  normalizedEmail: string | undefined,
  allowAdminOverride: boolean | undefined,
): Promise<boolean> {
  if (allowAdminOverride === true) {
    return true;
  }
  if (allowAdminOverride === false || !normalizedEmail) {
    return false;
  }
  try {
    const perms = await getAllowlistPermissions(normalizedEmail);
    return Boolean(perms?.isAdmin);
  } catch {
    return false;
  }
}

export function isVirtualLibraryId(libraryId: string): boolean {
  return libraryId.startsWith('virtual_');
}

export function getVirtualLibraryId(userId: string): string {
  return `virtual_${userId}`;
}

/**
 * Resolves and verifies that the caller has sufficient permission for a specific library,
 * returning the isolated {role, libraryData} descriptor directly.
 */
export async function resolveLibraryAccess(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  requiredRole: LibraryRole = 'viewer',
  options?: {allowAdminOverride?: boolean},
): Promise<ResolvedLibraryAccess> {
  if (!userId) {
    throw new TRPCError({code: 'UNAUTHORIZED', message: 'Not authenticated'});
  }
  const cleanLibraryId = assertSafeLibraryId(libraryId);
  const normalizedEmail = userEmail?.toLowerCase().trim();

  if (isVirtualLibraryId(cleanLibraryId)) {
    const expectedVirtualId = getVirtualLibraryId(userId);
    const isSelfVirtual = cleanLibraryId === expectedVirtualId;
    if (!isSelfVirtual) {
      const canOverride = await resolveAdminOverridePermission(
        normalizedEmail,
        options?.allowAdminOverride,
      );
      if (!canOverride) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: `Access denied: You do not have permission to access virtual shelf '${cleanLibraryId}'`,
        });
      }
    }

    const virtualOwnerId = cleanLibraryId.slice('virtual_'.length);
    let virtualData: Record<string, unknown> | undefined =
      libraryMetadataCache.get(cleanLibraryId);

    if (!virtualData) {
      const defaultVirtualData: Record<string, unknown> = {
        name: 'Personal Reading Shelf',
        ownerId: virtualOwnerId,
        ownerName: isSelfVirtual
          ? deriveHumanDisplayName(undefined, userEmail)
          : 'Reader',
        isVirtual: true,
        bookCount: 0,
      };
      try {
        const db = getAdminDb();
        const libRef = db.collection('libraries').doc(cleanLibraryId);
        const libSnap = await libRef.get();
        if (libSnap.exists) {
          const parsedVirtual = parseAndSelfHealLibrarySnapshot(
            cleanLibraryId,
            libSnap.data() || defaultVirtualData,
            virtualOwnerId,
          );
          libraryMetadataCache.set(cleanLibraryId, parsedVirtual);
          virtualData = parsedVirtual;
        } else if (!isSelfVirtual) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: `Library '${cleanLibraryId}' not found`,
          });
        } else {
          const nowIso = new Date().toISOString();
          const virtualSetPayload = {
            ...defaultVirtualData,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          };
          validateFirestoreWritePayload(
            storedLibraryDocSchema,
            virtualSetPayload,
            {
              entity: 'StoredLibraryDoc',
              documentPath: `/libraries/${cleanLibraryId}`,
              operation: 'upsert',
            },
          );
          await libRef.set(virtualSetPayload, {merge: true});
          const parsedVirtual = parseAndSelfHealLibrarySnapshot(
            cleanLibraryId,
            {
              ...defaultVirtualData,
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            virtualOwnerId,
          );
          libraryMetadataCache.set(cleanLibraryId, parsedVirtual);
          virtualData = parsedVirtual;
        }
      } catch (err: unknown) {
        if (err instanceof TRPCError || err instanceof SchemaValidationError) {
          throw err;
        }
        const errMsg = formatFirestoreAdminError(err);
        serverLogger.error(
          {err: errMsg},
          '[LibraryService] Error initializing virtual shelf:',
        );
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: `Failed to initialize virtual shelf: ${errMsg}`,
        });
      }
    }

    const resolved: ResolvedLibraryAccess = {
      role: 'owner',
      inviteStatus: 'active',
      libraryData: virtualData,
    };
    const store = accessCaptureStorage.getStore();
    if (store) {
      store.access = resolved;
    }
    return resolved;
  }

  let libData: Record<string, unknown> | undefined =
    libraryMetadataCache.get(cleanLibraryId);
  if (!libData) {
    try {
      libData = await libraryMetadataCache.getOrLoad(
        cleanLibraryId,
        async () => {
          const db = getAdminDb();
          const libRef = db.collection('libraries').doc(cleanLibraryId);
          const libSnap = await libRef.get();

          if (!libSnap.exists) {
            throw new TRPCError({
              code: 'NOT_FOUND',
              message: `Library '${cleanLibraryId}' not found`,
            });
          }

          return parseAndSelfHealLibrarySnapshot(
            cleanLibraryId,
            libSnap.data() || {},
            'unknown_owner',
          );
        },
      );
    } catch (err: unknown) {
      if (err instanceof TRPCError || err instanceof SchemaValidationError) {
        throw err;
      }
      const errMsg = formatFirestoreAdminError(err);
      serverLogger.error(
        {err: errMsg},
        '[LibraryService] Error verifying library access:',
      );
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: `Failed to verify library access: ${errMsg}`,
      });
    }
  }

  const isDirectOwner = (libData.ownerId as string | undefined) === userId;
  const collabMatch = isDirectOwner
    ? null
    : resolveCollaboratorEntry(userEmail, userId, libData);

  let userRole: LibraryRole | null = isDirectOwner
    ? 'owner'
    : (collabMatch?.role ?? null);
  let inviteStatus: CollaboratorInviteStatus = isDirectOwner
    ? 'active'
    : (collabMatch?.inviteStatus ?? 'active');

  if (userRole !== 'owner') {
    const canOverride = await resolveAdminOverridePermission(
      normalizedEmail,
      options?.allowAdminOverride,
    );
    if (canOverride) {
      userRole = 'owner';
      inviteStatus = 'active';
    }
  }

  if (!userRole) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: `Access denied: You do not have permission to access library '${cleanLibraryId}'`,
    });
  }

  if (inviteStatus === 'pending' && ROLE_HIERARCHY[requiredRole] > 1) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message:
        'Please accept this library invitation before adding or editing books.',
    });
  }

  if (ROLE_HIERARCHY[userRole] < ROLE_HIERARCHY[requiredRole]) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: `Forbidden: Required role '${requiredRole}', but caller has '${userRole}'`,
    });
  }

  const resolved: ResolvedLibraryAccess = {
    role: userRole,
    inviteStatus,
    libraryData: libData,
  };
  const store = accessCaptureStorage.getStore();
  if (store) {
    store.access = resolved;
  }

  return resolved;
}

/**
 * Verifies that the caller has sufficient permission for a specific library.
 */
export async function verifyLibraryAccess(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  requiredRole: LibraryRole = 'viewer',
  options?: {allowAdminOverride?: boolean},
): Promise<boolean> {
  await resolveLibraryAccess(
    userId,
    userEmail,
    libraryId,
    requiredRole,
    options,
  );
  return true;
}

/**
 * Atomically invites or updates a collaborator's role ('editor' | 'viewer') on a library.
 * - New invites start in 'pending' state so recipients accept before personal feed injection.
 * - Platform Admin invites auto-admit unapproved invitees (`hasAiPlan: false`).
 * - Standard owner invites queue unapproved invitees on the Admin Waitlist.
 */
export async function upsertCollaborator(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  targetEmail: string,
  role: 'editor' | 'viewer',
  options?: {
    skipAccessCheck?: boolean;
    callerIsAdmin?: boolean;
    callerDisplayName?: string;
  },
): Promise<{
  success: true;
  email: string;
  role: 'editor' | 'viewer';
  inviteStatus: CollaboratorInviteStatus;
  allowlistStatus: 'approved' | 'pending_approval';
}> {
  const cleanLibraryId = assertSafeLibraryId(libraryId);
  if (isVirtualLibraryId(cleanLibraryId)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Personal reading shelves cannot be shared.',
    });
  }
  if (!options?.skipAccessCheck) {
    await verifyLibraryAccess(userId, userEmail, cleanLibraryId, 'owner');
  }

  let normalizedTarget: string;
  try {
    normalizedTarget = validateAndNormalizeEmail(targetEmail);
  } catch {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'A valid collaborator email address is required',
    });
  }

  const callerEmail = userEmail?.trim().toLowerCase();
  const targetCanonical = canonicalizeEmailForMatch(normalizedTarget);
  const callerCanonical = callerEmail
    ? canonicalizeEmailForMatch(callerEmail)
    : undefined;
  let libraryName = 'Shared Library';
  let resolvedInviteStatus: CollaboratorInviteStatus = 'pending';

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(cleanLibraryId);

    await db.runTransaction(async tx => {
      const snap = await tx.get(libRef);
      if (!snap.exists) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: `Library '${cleanLibraryId}' not found`,
        });
      }
      const rawSnapData = (snap.data() || {}) as Record<string, unknown>;
      const data = parseAndSelfHealLibrarySnapshot(
        cleanLibraryId,
        rawSnapData,
        userId,
      );
      libraryName = data.name || 'Shared Library';
      const rawAccess = data.access || {};
      const rawInvites = data.collaboratorInvites || {};

      const nextAccess: Record<string, LibraryRole> = {};
      let existingMatchedKey: string | undefined;
      for (const [k, v] of Object.entries(rawAccess)) {
        const cleanKey = k.trim().toLowerCase();
        nextAccess[cleanKey] = v;
        if (canonicalizeEmailForMatch(cleanKey) === targetCanonical) {
          existingMatchedKey = cleanKey;
        }
      }

      const nextInvites: Record<string, StoredCollaboratorInvite> = {};
      let existingInvite: StoredCollaboratorInvite | undefined;
      for (const [k, v] of Object.entries(rawInvites)) {
        const cleanKey = k.trim().toLowerCase();
        nextInvites[cleanKey] = v;
        if (canonicalizeEmailForMatch(cleanKey) === targetCanonical) {
          existingInvite = v;
        }
      }

      if (
        (existingMatchedKey && nextAccess[existingMatchedKey] === 'owner') ||
        (data.ownerId === userId && callerCanonical === targetCanonical)
      ) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Cannot modify the library owner role',
        });
      }

      const isNewCollaborator = !existingMatchedKey;
      if (isNewCollaborator) {
        const nonOwnerCount = Object.values(nextAccess).filter(
          r => r !== 'owner',
        ).length;
        if (nonOwnerCount >= MAX_COLLABORATORS_PER_LIBRARY) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `A library can be shared with at most ${MAX_COLLABORATORS_PER_LIBRARY} collaborators.`,
          });
        }
        enforceInviteRateLimit(userId);
      }

      const activeKey = existingMatchedKey || normalizedTarget;
      nextAccess[activeKey] = role;

      const nowIso = new Date().toISOString();
      const inviterLabel = deriveHumanDisplayName(
        options?.callerDisplayName,
        callerEmail || data.ownerName,
      );

      if (isNewCollaborator) {
        resolvedInviteStatus = 'pending';
        nextInvites[activeKey] = {
          status: 'pending',
          invitedAt: nowIso,
          ...(inviterLabel ? {invitedBy: inviterLabel} : {}),
        };
      } else {
        resolvedInviteStatus =
          existingInvite?.status === 'pending' ? 'pending' : 'active';
        if (existingInvite) {
          nextInvites[activeKey] = existingInvite;
        }
      }

      const updatePayload = {
        access: nextAccess,
        collaboratorInvites: nextInvites,
        collaboratorEmails: computeCollaboratorEmails(nextAccess),
        updatedAt: FieldValue.serverTimestamp(),
      };
      validateFirestoreWritePayload(
        storedLibraryDocSchema.partial(),
        updatePayload,
        {
          entity: 'StoredLibraryDoc',
          documentPath: `/libraries/${cleanLibraryId}`,
          operation: 'update',
        },
      );
      tx.update(libRef, updatePayload);
    });
    libraryMetadataCache.invalidate(cleanLibraryId);
  } catch (err: unknown) {
    if (err instanceof TRPCError || err instanceof SchemaValidationError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[LibraryService] Error upserting collaborator:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to update collaborator: ${errMsg}`,
    });
  }

  let isAppAllowed = false;
  try {
    const perms = await getAllowlistPermissions(normalizedTarget);
    isAppAllowed = Boolean(perms?.isAppAllowed);
    if (!isAppAllowed) {
      if (options?.callerIsAdmin) {
        await addAllowlistUser(normalizedTarget, 'user', false);
        isAppAllowed = true;
      } else {
        await ensureInvitedWaitlistEntry({
          email: normalizedTarget,
          invitedByEmail: callerEmail,
          libraryName,
        });
      }
    }
  } catch (e) {
    serverLogger.warn(
      {err: e},
      '[LibraryService] Failed to sync allowlist/waitlist for invitee:',
    );
  }

  return {
    success: true,
    email: normalizedTarget,
    role,
    inviteStatus: resolvedInviteStatus,
    allowlistStatus: isAppAllowed ? 'approved' : 'pending_approval',
  };
}

/**
 * Atomically removes a collaborator from a library's access and invitation maps.
 * Prevents removing the library owner.
 */
export async function removeCollaborator(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  targetEmail: string,
  options?: {skipAccessCheck?: boolean},
): Promise<{
  success: true;
  email: string;
}> {
  const cleanLibraryId = assertSafeLibraryId(libraryId);
  if (isVirtualLibraryId(cleanLibraryId)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Personal reading shelves cannot be shared.',
    });
  }
  if (!options?.skipAccessCheck) {
    await verifyLibraryAccess(userId, userEmail, cleanLibraryId, 'owner');
  }

  let normalizedTarget: string;
  try {
    normalizedTarget = validateAndNormalizeEmail(targetEmail);
  } catch {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'A valid collaborator email address is required',
    });
  }
  const callerEmail = userEmail?.trim().toLowerCase();
  const targetCanonical = canonicalizeEmailForMatch(normalizedTarget);
  const callerCanonical = callerEmail
    ? canonicalizeEmailForMatch(callerEmail)
    : undefined;

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(cleanLibraryId);

    await db.runTransaction(async tx => {
      const snap = await tx.get(libRef);
      if (!snap.exists) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: `Library '${cleanLibraryId}' not found`,
        });
      }
      const rawSnapData = (snap.data() || {}) as Record<string, unknown>;
      const data = parseAndSelfHealLibrarySnapshot(
        cleanLibraryId,
        rawSnapData,
        userId,
      );
      const rawAccess = data.access || {};
      const rawInvites = data.collaboratorInvites || {};

      const nextAccess: Record<string, LibraryRole> = {};
      for (const [k, v] of Object.entries(rawAccess)) {
        const cleanKey = k.trim().toLowerCase();
        if (canonicalizeEmailForMatch(cleanKey) === targetCanonical) {
          if (v === 'owner') {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: 'Cannot remove the library owner',
            });
          }
          continue;
        }
        nextAccess[cleanKey] = v;
      }

      if (data.ownerId === userId && callerCanonical === targetCanonical) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Cannot remove the library owner',
        });
      }

      const nextInvites: Record<string, StoredCollaboratorInvite> = {};
      for (const [k, v] of Object.entries(rawInvites)) {
        const cleanKey = k.trim().toLowerCase();
        if (canonicalizeEmailForMatch(cleanKey) !== targetCanonical) {
          nextInvites[cleanKey] = v;
        }
      }

      const updatePayload = {
        access: nextAccess,
        collaboratorInvites: nextInvites,
        collaboratorEmails: computeCollaboratorEmails(nextAccess),
        updatedAt: FieldValue.serverTimestamp(),
      };
      validateFirestoreWritePayload(
        storedLibraryDocSchema.partial(),
        updatePayload,
        {
          entity: 'StoredLibraryDoc',
          documentPath: `/libraries/${cleanLibraryId}`,
          operation: 'update',
        },
      );
      tx.update(libRef, updatePayload);
    });
    libraryMetadataCache.invalidate(cleanLibraryId);

    return {
      success: true,
      email: normalizedTarget,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError || err instanceof SchemaValidationError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[LibraryService] Error removing collaborator:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to remove collaborator: ${errMsg}`,
    });
  }
}

/**
 * Marks a pending library invitation as 'active' for the authenticated invitee
 * and binds their Firebase UID onto the invitation record.
 */
export async function acceptLibraryInvite(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
): Promise<{
  success: true;
  libraryId: string;
  role: LibraryRole;
  inviteStatus: 'active';
}> {
  if (!userId || !userEmail) {
    throw new TRPCError({code: 'UNAUTHORIZED', message: 'Not authenticated'});
  }
  const cleanLibraryId = assertSafeLibraryId(libraryId);
  if (isVirtualLibraryId(cleanLibraryId)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Invalid library invitation target.',
    });
  }

  let normalizedCaller: string;
  try {
    normalizedCaller = validateAndNormalizeEmail(userEmail);
  } catch {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Valid authenticated email is required',
    });
  }

  let resolvedRole: LibraryRole = 'viewer';

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(cleanLibraryId);

    await db.runTransaction(async tx => {
      const snap = await tx.get(libRef);
      if (!snap.exists) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: `Library '${cleanLibraryId}' not found`,
        });
      }
      const rawSnapData = (snap.data() || {}) as Record<string, unknown>;
      const data = parseAndSelfHealLibrarySnapshot(
        cleanLibraryId,
        rawSnapData,
        userId,
      );

      if (data.ownerId === userId) {
        resolvedRole = 'owner';
        return;
      }

      const match = resolveCollaboratorEntry(normalizedCaller, userId, data);
      if (!match) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You do not have an active invitation to this library.',
        });
      }

      resolvedRole = match.role;
      const callerCanonical = canonicalizeEmailForMatch(normalizedCaller);
      const nextAccess: Record<string, LibraryRole> = {};
      for (const [k, v] of Object.entries(data.access || {})) {
        const cleanKey = k.trim().toLowerCase();
        if (canonicalizeEmailForMatch(cleanKey) === callerCanonical) {
          continue;
        }
        nextAccess[cleanKey] = v;
      }
      nextAccess[normalizedCaller] = match.role;

      const nextInvites: Record<string, StoredCollaboratorInvite> = {};
      let previousInvite: StoredCollaboratorInvite | undefined;
      for (const [k, v] of Object.entries(data.collaboratorInvites || {})) {
        const cleanKey = k.trim().toLowerCase();
        if (canonicalizeEmailForMatch(cleanKey) === callerCanonical) {
          previousInvite = v;
          continue;
        }
        nextInvites[cleanKey] = v;
      }

      const nowIso = new Date().toISOString();
      nextInvites[normalizedCaller] = {
        status: 'active',
        invitedAt: previousInvite?.invitedAt || nowIso,
        ...(previousInvite?.invitedBy
          ? {invitedBy: previousInvite.invitedBy}
          : {}),
        acceptedAt: nowIso,
        uid: userId,
      };

      const updatePayload = {
        access: nextAccess,
        collaboratorInvites: nextInvites,
        collaboratorEmails: computeCollaboratorEmails(nextAccess),
        updatedAt: FieldValue.serverTimestamp(),
      };
      validateFirestoreWritePayload(
        storedLibraryDocSchema.partial(),
        updatePayload,
        {
          entity: 'StoredLibraryDoc',
          documentPath: `/libraries/${cleanLibraryId}`,
          operation: 'update',
        },
      );
      tx.update(libRef, updatePayload);
    });
    libraryMetadataCache.invalidate(cleanLibraryId);

    return {
      success: true,
      libraryId: cleanLibraryId,
      role: resolvedRole,
      inviteStatus: 'active',
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError || err instanceof SchemaValidationError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[LibraryService] Error accepting library invite:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to accept invitation: ${errMsg}`,
    });
  }
}

/**
 * Allows a non-owner collaborator ('viewer' | 'editor') to decline an invitation
 * or leave a shared library at any time.
 */
export async function leaveLibrary(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
): Promise<{success: true; libraryId: string}> {
  if (!userId || !userEmail) {
    throw new TRPCError({code: 'UNAUTHORIZED', message: 'Not authenticated'});
  }
  const cleanLibraryId = assertSafeLibraryId(libraryId);
  if (isVirtualLibraryId(cleanLibraryId)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Cannot leave personal reading shelf.',
    });
  }

  let normalizedCaller: string;
  try {
    normalizedCaller = validateAndNormalizeEmail(userEmail);
  } catch {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Valid authenticated email is required',
    });
  }

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(cleanLibraryId);

    await db.runTransaction(async tx => {
      const snap = await tx.get(libRef);
      if (!snap.exists) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: `Library '${cleanLibraryId}' not found`,
        });
      }
      const rawSnapData = (snap.data() || {}) as Record<string, unknown>;
      const data = parseAndSelfHealLibrarySnapshot(
        cleanLibraryId,
        rawSnapData,
        userId,
      );

      if (data.ownerId === userId) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message:
            'Library owners cannot leave their own library. Delete the library instead.',
        });
      }

      const match = resolveCollaboratorEntry(normalizedCaller, userId, data);
      if (!match) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'You are not a collaborator on this library.',
        });
      }
      if (match.role === 'owner') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Library owners cannot leave their own library.',
        });
      }

      const callerCanonical = canonicalizeEmailForMatch(normalizedCaller);
      const nextAccess: Record<string, LibraryRole> = {};
      for (const [k, v] of Object.entries(data.access || {})) {
        const cleanKey = k.trim().toLowerCase();
        if (canonicalizeEmailForMatch(cleanKey) !== callerCanonical) {
          nextAccess[cleanKey] = v;
        }
      }

      const nextInvites: Record<string, StoredCollaboratorInvite> = {};
      for (const [k, v] of Object.entries(data.collaboratorInvites || {})) {
        const cleanKey = k.trim().toLowerCase();
        if (
          canonicalizeEmailForMatch(cleanKey) !== callerCanonical &&
          v.uid !== userId
        ) {
          nextInvites[cleanKey] = v;
        }
      }

      const updatePayload = {
        access: nextAccess,
        collaboratorInvites: nextInvites,
        collaboratorEmails: computeCollaboratorEmails(nextAccess),
        updatedAt: FieldValue.serverTimestamp(),
      };
      validateFirestoreWritePayload(
        storedLibraryDocSchema.partial(),
        updatePayload,
        {
          entity: 'StoredLibraryDoc',
          documentPath: `/libraries/${cleanLibraryId}`,
          operation: 'update',
        },
      );
      tx.update(libRef, updatePayload);
    });
    libraryMetadataCache.invalidate(cleanLibraryId);

    return {
      success: true,
      libraryId: cleanLibraryId,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError || err instanceof SchemaValidationError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[LibraryService] Error leaving library:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to leave library: ${errMsg}`,
    });
  }
}

async function fetchUserProfilesByEmails(
  emails: string[],
): Promise<Map<string, {displayName?: string; photoURL?: string}>> {
  const profileByCanonical = new Map<
    string,
    {displayName?: string; photoURL?: string}
  >();
  const uniqueEmails = Array.from(
    new Set(
      emails
        .map(e => e.trim().toLowerCase())
        .filter(e => e.length > 0 && e.length <= 254),
    ),
  );
  if (uniqueEmails.length === 0) {
    return profileByCanonical;
  }

  try {
    const db = getAdminDb();
    const usersCol = db.collection('users');
    const CHUNK_SIZE = 30;
    for (let i = 0; i < uniqueEmails.length; i += CHUNK_SIZE) {
      const chunk = uniqueEmails.slice(i, i + CHUNK_SIZE);
      const snap = await usersCol.where('email', 'in', chunk).get();
      snap.forEach(doc => {
        const raw = (doc.data() || {}) as Record<string, unknown>;
        const rawEmail =
          typeof raw.email === 'string' ? raw.email.trim().toLowerCase() : '';
        if (!rawEmail) {
          return;
        }
        const displayName =
          typeof raw.displayName === 'string' && raw.displayName.trim()
            ? raw.displayName.trim()
            : undefined;
        const photoURL =
          typeof raw.photoURL === 'string' && raw.photoURL.trim()
            ? raw.photoURL.trim()
            : undefined;
        if (displayName || photoURL) {
          const entry = {
            ...(displayName ? {displayName} : {}),
            ...(photoURL ? {photoURL} : {}),
          };
          profileByCanonical.set(rawEmail, entry);
          profileByCanonical.set(canonicalizeEmailForMatch(rawEmail), entry);
        }
      });
    }
  } catch {
    // Non-fatal profile hydration fallback
  }

  return profileByCanonical;
}

export interface CollaboratorStatusEntry {
  email: string;
  role: LibraryRole;
  allowlistStatus: 'approved' | 'pending_approval';
  inviteStatus: CollaboratorInviteStatus;
  invitedAt?: string;
  displayName?: string;
  photoURL?: string;
}

/**
 * Resolves collaborator list with global allowlist status ('approved' | 'pending_approval'),
 * invitation status ('pending' | 'active'), and hydrated profile metadata.
 */
export async function getCollaboratorStatuses(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  options?: {
    skipAccessCheck?: boolean;
    prefetchedData?: Record<string, unknown>;
  },
): Promise<{
  collaborators: CollaboratorStatusEntry[];
}> {
  const cleanLibraryId = assertSafeLibraryId(libraryId);
  let rawData: Record<string, unknown>;
  if (options?.prefetchedData) {
    rawData = options.prefetchedData;
  } else {
    if (!options?.skipAccessCheck) {
      await verifyLibraryAccess(userId, userEmail, cleanLibraryId, 'owner');
    }
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(cleanLibraryId);
    const snap = await libRef.get();
    if (!snap.exists) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: `Library '${cleanLibraryId}' not found`,
      });
    }
    rawData = snap.data() || {};
  }

  const storedLib = parseAndSelfHealLibrarySnapshot(
    cleanLibraryId,
    rawData,
    userId,
  );
  const accessMap = storedLib.access || {};
  const invitesMap = storedLib.collaboratorInvites || {};
  const entries = Object.entries(accessMap);

  const allEmails = entries.map(([rawEmail]) => rawEmail.trim().toLowerCase());
  const nonOwnerEmails = entries
    .filter(([, role]) => role !== 'owner')
    .map(([rawEmail]) => rawEmail.trim().toLowerCase());

  const [permsMap, profilesMap] = await Promise.all([
    nonOwnerEmails.length > 0
      ? getAllowlistPermissionsBulk(nonOwnerEmails).catch(
          () => new Map<string, {isAppAllowed: boolean}>(),
        )
      : Promise.resolve(new Map<string, {isAppAllowed: boolean}>()),
    fetchUserProfilesByEmails(allEmails),
  ]);

  const collaborators: CollaboratorStatusEntry[] = entries.map(
    ([rawEmail, role]) => {
      const email = rawEmail.trim().toLowerCase();
      const canonical = canonicalizeEmailForMatch(email);
      const isAppAllowed =
        role === 'owner' || Boolean(permsMap.get(email)?.isAppAllowed);
      const allowlistStatus: 'approved' | 'pending_approval' = isAppAllowed
        ? 'approved'
        : 'pending_approval';

      let matchedInvite: StoredCollaboratorInvite | undefined =
        invitesMap[email];
      if (!matchedInvite) {
        for (const [invKey, invVal] of Object.entries(invitesMap)) {
          if (canonicalizeEmailForMatch(invKey) === canonical) {
            matchedInvite = invVal;
            break;
          }
        }
      }
      const inviteStatus: CollaboratorInviteStatus =
        role === 'owner'
          ? 'active'
          : matchedInvite?.status === 'pending'
            ? 'pending'
            : 'active';
      const profile = profilesMap.get(email) ?? profilesMap.get(canonical);

      return {
        email,
        role,
        allowlistStatus,
        inviteStatus,
        ...(matchedInvite?.invitedAt
          ? {invitedAt: matchedInvite.invitedAt}
          : {}),
        ...(profile?.displayName ? {displayName: profile.displayName} : {}),
        ...(profile?.photoURL ? {photoURL: profile.photoURL} : {}),
      };
    },
  );

  return {collaborators};
}

export interface KnownCollaboratorSuggestion {
  email: string;
  displayName?: string;
  photoURL?: string;
}

function safeEmailCheck(email: string): boolean {
  try {
    validateAndNormalizeEmail(email);
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns zero-scope contact autocomplete suggestions derived exclusively from
 * people on libraries owned by the caller plus owners of libraries shared with the caller
 * (never enumerating global users or exposing peer viewers on other people's shelves).
 */
export async function listKnownCollaborators(
  userId: string,
  userEmail: string | undefined,
  options?: {excludeLibraryId?: string},
): Promise<{contacts: KnownCollaboratorSuggestion[]}> {
  if (!userId) {
    throw new TRPCError({code: 'UNAUTHORIZED', message: 'Not authenticated'});
  }

  const callerEmail = userEmail?.trim().toLowerCase() || '';
  const callerCanonical = callerEmail
    ? canonicalizeEmailForMatch(callerEmail)
    : '';
  const cleanExcludeId =
    options?.excludeLibraryId &&
    safeIdSchema.safeParse(options.excludeLibraryId).success
      ? options.excludeLibraryId.trim()
      : undefined;

  try {
    const db = getAdminDb();
    const librariesRef = db.collection('libraries');

    const [ownedSnap, sharedSnap] = await Promise.all([
      librariesRef.where('ownerId', '==', userId).get(),
      callerEmail
        ? callerCanonical !== callerEmail
          ? librariesRef
              .where('collaboratorEmails', 'array-contains-any', [
                callerEmail,
                callerCanonical,
              ])
              .get()
          : librariesRef
              .where('collaboratorEmails', 'array-contains', callerEmail)
              .get()
        : Promise.resolve(undefined),
    ]);

    const excludedCanonicals = new Set<string>();
    if (callerCanonical) {
      excludedCanonicals.add(callerCanonical);
    }

    const candidateByCanonical = new Map<string, string>();

    ownedSnap.forEach(docSnap => {
      if (docSnap.id.startsWith('virtual_')) {
        return;
      }
      const raw = (docSnap.data() || {}) as Record<string, unknown>;
      const accessMap =
        raw.access && typeof raw.access === 'object'
          ? (raw.access as Record<string, string>)
          : {};

      if (cleanExcludeId && docSnap.id === cleanExcludeId) {
        for (const rawKey of Object.keys(accessMap)) {
          excludedCanonicals.add(canonicalizeEmailForMatch(rawKey));
        }
        return;
      }

      for (const rawKey of Object.keys(accessMap)) {
        const clean = rawKey.trim().toLowerCase();
        if (!clean || !safeEmailCheck(clean)) {
          continue;
        }
        const canonical = canonicalizeEmailForMatch(clean);
        if (!candidateByCanonical.has(canonical)) {
          candidateByCanonical.set(canonical, clean);
        }
      }
    });

    sharedSnap?.forEach(docSnap => {
      if (docSnap.id.startsWith('virtual_')) {
        return;
      }
      const raw = (docSnap.data() || {}) as Record<string, unknown>;
      if (raw.ownerId === userId) {
        return;
      }
      const match = resolveCollaboratorEntry(callerEmail, userId, raw);
      if (!match || match.inviteStatus !== 'active') {
        return;
      }
      const accessMap =
        raw.access && typeof raw.access === 'object'
          ? (raw.access as Record<string, string>)
          : {};
      for (const [rawKey, roleVal] of Object.entries(accessMap)) {
        if (roleVal !== 'owner') {
          continue;
        }
        const clean = rawKey.trim().toLowerCase();
        if (!clean || !safeEmailCheck(clean)) {
          continue;
        }
        const canonical = canonicalizeEmailForMatch(clean);
        if (!candidateByCanonical.has(canonical)) {
          candidateByCanonical.set(canonical, clean);
        }
      }
    });

    const filteredEmails: string[] = [];
    for (const [canonical, email] of candidateByCanonical.entries()) {
      if (!excludedCanonicals.has(canonical)) {
        filteredEmails.push(email);
      }
    }

    const profilesMap = await fetchUserProfilesByEmails(filteredEmails);
    const contacts: KnownCollaboratorSuggestion[] = filteredEmails
      .map(email => {
        const profile =
          profilesMap.get(email) ??
          profilesMap.get(canonicalizeEmailForMatch(email));
        return {
          email,
          ...(profile?.displayName ? {displayName: profile.displayName} : {}),
          ...(profile?.photoURL ? {photoURL: profile.photoURL} : {}),
        };
      })
      .sort((a, b) => {
        const labelA = (a.displayName || a.email).toLowerCase();
        const labelB = (b.displayName || b.email).toLowerCase();
        return labelA.localeCompare(labelB);
      });

    return {contacts};
  } catch (err: unknown) {
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[LibraryService] Error listing known collaborators:',
    );
    return {contacts: []};
  }
}
