import {getAdminDb, formatFirestoreAdminError} from '../firebaseAdmin';
import {FieldValue} from 'firebase-admin/firestore';
import {TRPCError} from '@trpc/server';
import {
  safeIdSchema,
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {
  type CollaboratorInviteStatus,
  type LibraryScope,
  libraryHeroConfigSchema,
  storedLibraryDocSchema,
  type LibraryHeroConfig,
  type StoredCollaboratorInvite,
  type StoredLibraryDoc,
} from '../../../schemas/library';
import {
  getAllowlistPermissionsBulk,
  ensureInvitedWaitlistEntriesBulk,
} from '../../auth';
import type {Library} from '../../../types';
import {verifyLibraryAccess} from './index';
import {
  canonicalizeEmailForMatch,
  evaluateRoleFromLibraryData,
  resolveCollaboratorEntry,
} from './libraryShareService';
import {libraryMetadataCache} from './libraryMetadataCache';
import {normalizeFirestoreTimestamp} from '../book';
import {buildDefaultHeroConfig} from './hero-art';
import {deleteAllLibraryStorageBlobs} from './coverStorageCleanup';
import {serverLogger} from '../../logging/logger';

/**
 * Redacts collaborator PII (`access` map) when returning library metadata to non-owners.
 * Owners and platform admins retain collaborator visibility; editors and viewers see ONLY
 * their own entry (never peer collaborators' emails).
 */
function redactAccessMapForCaller(
  accessMap: Record<string, 'owner' | 'editor' | 'viewer'>,
  callerRole: 'owner' | 'editor' | 'viewer' | 'admin' | null,
  normalizedCallerEmail: string | undefined,
): Record<string, 'owner' | 'editor' | 'viewer'> {
  if (callerRole === 'owner' || callerRole === 'admin') {
    return accessMap;
  }
  if (!normalizedCallerEmail) {
    return {};
  }
  const callerCanonical = canonicalizeEmailForMatch(normalizedCallerEmail);
  for (const [rawEmail, role] of Object.entries(accessMap)) {
    if (canonicalizeEmailForMatch(rawEmail) === callerCanonical) {
      return {[normalizedCallerEmail]: role};
    }
  }
  return {};
}

export function deriveHumanDisplayName(
  userName: string | undefined,
  userEmail: string | undefined,
): string {
  const trimmedName = userName?.trim();
  if (trimmedName && !trimmedName.includes('@')) {
    return trimmedName;
  }
  if (trimmedName && trimmedName.includes('@')) {
    const local = trimmedName.split('@')[0]?.trim();
    if (local) {
      return local;
    }
  }
  const emailLocal = userEmail?.trim().split('@')[0]?.trim();
  if (emailLocal) {
    return emailLocal;
  }
  return 'Curator';
}

function sanitizeOwnerNameForViewer(
  rawOwnerName: string | undefined,
  isOwnerOrAdmin: boolean,
): string | undefined {
  if (!rawOwnerName) {
    return undefined;
  }
  if (!isOwnerOrAdmin && rawOwnerName.includes('@')) {
    return rawOwnerName.split('@')[0]?.trim() || 'Curator';
  }
  return rawOwnerName;
}

function countNonOwnerCollaborators(
  accessMap?: Record<string, 'owner' | 'editor' | 'viewer'>,
): number {
  if (!accessMap) {
    return 0;
  }
  let count = 0;
  for (const role of Object.values(accessMap)) {
    if (role !== 'owner') {
      count++;
    }
  }
  return count;
}

export interface LibraryApiRecord {
  id: string;
  name: string;
  ownerId: string;
  ownerName?: string;
  callerRole: 'owner' | 'editor' | 'viewer' | 'admin';
  ownershipType?: 'owned' | 'shared' | 'global_admin';
  inviteStatus?: CollaboratorInviteStatus;
  invitedBy?: string;
  invitedAt?: string;
  collaboratorCount?: number;
  access?: Record<string, 'owner' | 'editor' | 'viewer'>;
  activeJobId?: string | null;
  heroConfig?: LibraryHeroConfig | null;
  bookCount?: number;
  pendingStagedCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export function computeCollaboratorEmails(
  accessMap?: Record<string, string>,
): string[] {
  if (!accessMap || typeof accessMap !== 'object') {
    return [];
  }
  const seen = new Set<string>();
  for (const rawEmail of Object.keys(accessMap)) {
    const clean = rawEmail.trim().toLowerCase();
    if (clean.length > 0 && clean.length <= 254) {
      seen.add(clean);
      const canonical = canonicalizeEmailForMatch(clean);
      if (canonical.length > 0 && canonical.length <= 254) {
        seen.add(canonical);
      }
    }
  }
  return Array.from(seen).slice(0, 200);
}

/**
 * Parses a `/libraries/{docId}` snapshot read from Firestore, ensuring
 * `collaboratorEmails` is synthesized from `access` when absent before
 * running strict `libraryDocConverter.fromFirestore` validation.
 */
export function parseAndSelfHealLibrarySnapshot(
  docId: string,
  raw: Record<string, unknown>,
  fallbackOwnerId = 'unknown_owner',
): StoredLibraryDoc {
  const rawAccess =
    raw.access && typeof raw.access === 'object' && !Array.isArray(raw.access)
      ? (raw.access as Record<string, string>)
      : undefined;
  const expectedCollaborators = computeCollaboratorEmails(rawAccess);
  const existingCollaborators = Array.isArray(raw.collaboratorEmails)
    ? raw.collaboratorEmails
        .filter((e): e is string => typeof e === 'string')
        .map(e => e.trim().toLowerCase())
    : undefined;
  const needsCollaboratorBackfill =
    expectedCollaborators.length > 0 &&
    (!existingCollaborators ||
      expectedCollaborators.some(
        email => !existingCollaborators.includes(email),
      ));

  const cleanedRaw = needsCollaboratorBackfill
    ? {...raw, collaboratorEmails: expectedCollaborators}
    : raw;

  return libraryDocConverter.fromFirestore(docId, cleanedRaw, fallbackOwnerId);
}

export const libraryDocConverter = {
  fromFirestore(
    docId: string,
    raw: Record<string, unknown>,
    fallbackOwnerId = 'unknown_owner',
  ): StoredLibraryDoc {
    const isVirtual = Boolean(raw.isVirtual || docId.startsWith('virtual_'));
    const createdAt = normalizeFirestoreTimestamp(raw.createdAt);
    const updatedAt = normalizeFirestoreTimestamp(raw.updatedAt);
    const resolvedOwnerId =
      typeof raw.ownerId === 'string' && raw.ownerId.trim().length > 0
        ? raw.ownerId
        : fallbackOwnerId || 'unknown_owner';

    const accessMap =
      raw.access && typeof raw.access === 'object'
        ? (raw.access as Record<string, string>)
        : {};

    const candidate: Record<string, unknown> = {
      ...raw,
      id: docId,
      name:
        typeof raw.name === 'string' && raw.name.trim().length > 0
          ? raw.name
          : isVirtual
            ? 'Personal Reading Shelf'
            : 'Untitled Library',
      ownerId: resolvedOwnerId,
      access: accessMap,
    };

    if (Array.isArray(raw.collaboratorEmails)) {
      candidate.collaboratorEmails = raw.collaboratorEmails
        .filter((e): e is string => typeof e === 'string')
        .map(e => e.trim().toLowerCase())
        .filter(e => e.length > 0 && e.length <= 254)
        .slice(0, 200);
    } else {
      delete candidate.collaboratorEmails;
    }

    if (
      raw.collaboratorInvites &&
      typeof raw.collaboratorInvites === 'object' &&
      !Array.isArray(raw.collaboratorInvites)
    ) {
      const cleanInvites: Record<string, StoredCollaboratorInvite> = {};
      for (const [rawKey, rawVal] of Object.entries(
        raw.collaboratorInvites as Record<string, unknown>,
      )) {
        if (!rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) {
          continue;
        }
        const entry = rawVal as Record<string, unknown>;
        const cleanKey = rawKey.trim().toLowerCase();
        if (!cleanKey) {
          continue;
        }
        const invitedAt =
          normalizeFirestoreTimestamp(entry.invitedAt) ??
          (typeof entry.invitedAt === 'string' && entry.invitedAt.trim()
            ? entry.invitedAt.trim()
            : new Date().toISOString());
        const acceptedAt = normalizeFirestoreTimestamp(entry.acceptedAt);
        cleanInvites[cleanKey] = {
          status: entry.status === 'pending' ? 'pending' : 'active',
          invitedAt,
          ...(typeof entry.invitedBy === 'string' && entry.invitedBy.trim()
            ? {invitedBy: entry.invitedBy.trim().slice(0, 200)}
            : {}),
          ...(acceptedAt ? {acceptedAt} : {}),
          ...(typeof entry.uid === 'string' &&
          safeIdSchema.safeParse(entry.uid).success
            ? {uid: entry.uid.trim()}
            : {}),
        };
      }
      candidate.collaboratorInvites = cleanInvites;
    } else {
      delete candidate.collaboratorInvites;
    }

    if (
      typeof raw.activeJobId === 'string' &&
      raw.activeJobId.trim().length > 0
    ) {
      candidate.activeJobId = raw.activeJobId.trim();
    } else if (raw.activeJobId === null) {
      candidate.activeJobId = null;
    } else {
      delete candidate.activeJobId;
    }

    if (typeof raw.ownerName === 'string' && raw.ownerName) {
      candidate.ownerName = raw.ownerName;
    } else {
      delete candidate.ownerName;
    }
    delete candidate.heroImageUrl;
    if (
      typeof raw.heroRenderLeaseUntilMs === 'number' &&
      Number.isFinite(raw.heroRenderLeaseUntilMs) &&
      raw.heroRenderLeaseUntilMs >= 0
    ) {
      candidate.heroRenderLeaseUntilMs = Math.floor(raw.heroRenderLeaseUntilMs);
    } else {
      delete candidate.heroRenderLeaseUntilMs;
    }
    if (raw.heroConfig === null) {
      candidate.heroConfig = null;
    } else if (
      raw.heroConfig &&
      typeof raw.heroConfig === 'object' &&
      !Array.isArray(raw.heroConfig)
    ) {
      const rawCfg = raw.heroConfig as Record<string, unknown>;
      const normalizedCfg: Record<string, unknown> = {...rawCfg};
      const cfgRenderedAt = normalizeFirestoreTimestamp(rawCfg.renderedAt);
      if (cfgRenderedAt !== undefined) {
        normalizedCfg.renderedAt = cfgRenderedAt;
      } else {
        delete normalizedCfg.renderedAt;
      }
      const parsedCfg = libraryHeroConfigSchema.safeParse(normalizedCfg);
      if (parsedCfg.success) {
        candidate.heroConfig = parsedCfg.data;
      } else {
        delete candidate.heroConfig;
      }
    } else {
      delete candidate.heroConfig;
    }
    if (typeof raw.bookCount === 'number') {
      candidate.bookCount = raw.bookCount;
    } else {
      delete candidate.bookCount;
    }
    if (
      typeof raw.pendingStagedCount === 'number' &&
      Number.isFinite(raw.pendingStagedCount) &&
      raw.pendingStagedCount >= 0
    ) {
      candidate.pendingStagedCount = Math.floor(raw.pendingStagedCount);
    } else {
      delete candidate.pendingStagedCount;
    }
    if (raw.isVirtual !== undefined) {
      candidate.isVirtual = Boolean(raw.isVirtual);
    } else {
      delete candidate.isVirtual;
    }
    if (createdAt !== undefined) {
      candidate.createdAt = createdAt;
    } else {
      delete candidate.createdAt;
    }
    if (updatedAt !== undefined) {
      candidate.updatedAt = updatedAt;
    } else {
      delete candidate.updatedAt;
    }

    for (const key of Object.keys(candidate)) {
      if (candidate[key] === undefined) {
        delete candidate[key];
      }
    }

    return validateFirestoreReadPayload(storedLibraryDocSchema, candidate, {
      entity: 'StoredLibraryDoc',
      documentPath: `/libraries/${docId}`,
      operation: 'read',
    });
  },
};

/**
 * Lists all libraries accessible to the caller based on requested scopes.
 * If caller is an admin and 'all' is requested, returns the full system catalog.
 */
export async function getUserLibraries(
  userId: string,
  userEmail?: string,
  scopes: LibraryScope[] = ['owned', 'shared'],
  isAdmin = false,
): Promise<{
  libraries: LibraryApiRecord[];
  pendingInvites?: LibraryApiRecord[];
}> {
  const normalizedEmail = userEmail?.trim().toLowerCase();
  const isCallerAdmin = Boolean(isAdmin);

  const activeScopes =
    scopes && scopes.length > 0
      ? scopes
      : (['owned', 'shared'] as LibraryScope[]);

  try {
    const db = getAdminDb();
    const librariesRef = db.collection('libraries');

    const snapshots: FirebaseFirestore.QuerySnapshot[] = [];

    if (activeScopes.includes('all') && isCallerAdmin) {
      snapshots.push(await librariesRef.get());
    } else {
      const wantOwned = activeScopes.includes('owned') && Boolean(userId);
      const trimmedEmail = userEmail?.trim() || '';
      const lowerEmail = trimmedEmail.toLowerCase();
      const canonicalEmail = lowerEmail
        ? canonicalizeEmailForMatch(lowerEmail)
        : '';
      const wantSharedOrPending =
        (activeScopes.includes('shared') ||
          activeScopes.includes('pending_invites')) &&
        lowerEmail.length > 0;

      const [ownedSnap, sharedIndexedSnap] = await Promise.all([
        wantOwned
          ? librariesRef.where('ownerId', '==', userId).get()
          : Promise.resolve(undefined),
        wantSharedOrPending
          ? canonicalEmail !== lowerEmail
            ? librariesRef
                .where('collaboratorEmails', 'array-contains-any', [
                  lowerEmail,
                  canonicalEmail,
                ])
                .get()
            : librariesRef
                .where('collaboratorEmails', 'array-contains', lowerEmail)
                .get()
          : Promise.resolve(undefined),
      ]);

      if (ownedSnap) {
        snapshots.push(ownedSnap);
      }
      if (sharedIndexedSnap) {
        snapshots.push(sharedIndexedSnap);
      }
    }

    const seenIds = new Set<string>();
    const result: LibraryApiRecord[] = [];
    const pendingInvites: LibraryApiRecord[] = [];

    for (const snap of snapshots) {
      snap.forEach(docSnap => {
        if (seenIds.has(docSnap.id)) {
          return;
        }
        seenIds.add(docSnap.id);

        const rawData = (docSnap.data() || {}) as Record<string, unknown>;
        if (rawData.isVirtual === true || docSnap.id.startsWith('virtual_')) {
          return;
        }
        const storedLib = parseAndSelfHealLibrarySnapshot(
          docSnap.id,
          rawData,
          userId,
        );
        libraryMetadataCache.set(docSnap.id, storedLib);
        const ownerId = storedLib.ownerId;
        const accessMap: Record<string, 'owner' | 'editor' | 'viewer'> =
          storedLib.access || {};
        const collaboratorCount = countNonOwnerCollaborators(accessMap);

        let callerRole: 'owner' | 'editor' | 'viewer' | 'admin' | null = null;
        let ownershipType: 'owned' | 'shared' | 'global_admin' = 'owned';
        let inviteStatus: CollaboratorInviteStatus = 'active';
        let invitedBy: string | undefined;
        let invitedAt: string | undefined;
        let includeInPrimaryList = true;

        const collabMatch =
          ownerId === userId
            ? null
            : resolveCollaboratorEntry(userEmail, userId, storedLib);

        if (ownerId === userId) {
          if (
            !activeScopes.includes('owned') &&
            !activeScopes.includes('all')
          ) {
            return;
          }
          callerRole = 'owner';
          ownershipType = 'owned';
          inviteStatus = 'active';
        } else if (collabMatch) {
          inviteStatus = collabMatch.inviteStatus;
          invitedBy = collabMatch.invite?.invitedBy;
          invitedAt = collabMatch.invite?.invitedAt;

          const includeAll = activeScopes.includes('all') && isCallerAdmin;
          const includeActiveShared =
            inviteStatus === 'active' && activeScopes.includes('shared');
          const includePendingInvites =
            inviteStatus === 'pending' &&
            activeScopes.includes('pending_invites');
          const piggybackPendingOnShared =
            inviteStatus === 'pending' && activeScopes.includes('shared');

          if (
            !includeAll &&
            !includeActiveShared &&
            !includePendingInvites &&
            !piggybackPendingOnShared
          ) {
            return;
          }

          includeInPrimaryList =
            includeAll || includeActiveShared || includePendingInvites;
          callerRole = isCallerAdmin ? 'owner' : collabMatch.role;
          ownershipType = 'shared';
        } else if (isCallerAdmin && activeScopes.includes('all')) {
          callerRole = 'admin';
          ownershipType = 'global_admin';
          inviteStatus = 'active';
        }

        if (callerRole) {
          const isOwnerOrAdmin =
            callerRole === 'owner' || callerRole === 'admin';
          const apiRecord: LibraryApiRecord = {
            id: docSnap.id,
            name: storedLib.name || 'Untitled Library',
            ownerId: ownerId || userId,
            ownerName: sanitizeOwnerNameForViewer(
              storedLib.ownerName || undefined,
              isOwnerOrAdmin,
            ),
            callerRole,
            ownershipType,
            inviteStatus,
            ...(invitedBy ? {invitedBy} : {}),
            ...(invitedAt ? {invitedAt} : {}),
            collaboratorCount,
            access: redactAccessMapForCaller(
              accessMap,
              callerRole,
              normalizedEmail,
            ),
            ...(storedLib.activeJobId !== undefined
              ? {activeJobId: storedLib.activeJobId}
              : {}),
            heroConfig: storedLib.heroConfig ?? undefined,
            bookCount: storedLib.bookCount,
            pendingStagedCount: storedLib.pendingStagedCount,
            createdAt: storedLib.createdAt,
            updatedAt: storedLib.updatedAt,
          };
          if (inviteStatus === 'pending') {
            pendingInvites.push(apiRecord);
          }
          if (includeInPrimaryList) {
            result.push(apiRecord);
          }
        }
      });
    }

    return {libraries: result, pendingInvites};
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[LibraryService] Error listing libraries:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to retrieve libraries: ${errMsg}`,
    });
  }
}

/**
 * Retrieves a single library by ID with role metadata for caller.
 * Reuses prefetched library data from libraryProcedure context when available.
 */
export async function getLibrary(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  options?: {
    skipAccessCheck?: boolean;
    prefetchedData?: Record<string, unknown>;
    callerRole?: 'owner' | 'editor' | 'viewer' | null;
  },
): Promise<Library> {
  let data: Record<string, unknown>;
  let fetchedFromFirestore = false;

  if (options?.prefetchedData) {
    data = options.prefetchedData;
  } else {
    if (!options?.skipAccessCheck) {
      await verifyLibraryAccess(userId, userEmail, libraryId, 'viewer');
    }

    const cachedLib = libraryMetadataCache.get(libraryId);
    if (cachedLib) {
      data = cachedLib;
    } else {
      const db = getAdminDb();
      const libRef = db.collection('libraries').doc(libraryId);
      const libSnap = await libRef.get();
      if (!libSnap.exists) {
        if (libraryId === `virtual_${userId}`) {
          data = {
            name: 'Personal Reading Shelf',
            ownerId: userId,
            ownerName: userEmail || 'Reader',
            isVirtual: true,
            bookCount: 0,
          };
        } else {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: `Library '${libraryId}' not found`,
          });
        }
      } else {
        data = libSnap.data() || {};
        fetchedFromFirestore = true;
      }
    }
  }

  const storedLib = parseAndSelfHealLibrarySnapshot(libraryId, data, userId);
  if (fetchedFromFirestore) {
    libraryMetadataCache.set(libraryId, storedLib);
  }
  const ownerId = storedLib.ownerId || userId;
  const accessMap: Record<string, 'owner' | 'editor' | 'viewer'> =
    storedLib.access || {};
  const collaboratorCount = countNonOwnerCollaborators(accessMap);
  const collabMatch =
    ownerId === userId || libraryId === `virtual_${userId}`
      ? null
      : resolveCollaboratorEntry(userEmail, userId, storedLib);

  const callerRole: 'owner' | 'editor' | 'viewer' | null =
    options?.callerRole ??
    (libraryId === `virtual_${userId}`
      ? 'owner'
      : evaluateRoleFromLibraryData(userId, userEmail, storedLib));
  const normalizedCallerEmail = userEmail?.trim().toLowerCase();
  const safeAccessMap = redactAccessMapForCaller(
    accessMap,
    callerRole,
    normalizedCallerEmail,
  );
  const {
    collaboratorEmails: storedCollaboratorEmails,
    collaboratorInvites: storedCollaboratorInvites,
    heroRenderLeaseUntilMs: storedLease,
    ...restStoredLib
  } = storedLib;
  void storedLease;
  void storedCollaboratorInvites;
  const isOwner = callerRole === 'owner';
  const inviteStatus: CollaboratorInviteStatus = isOwner
    ? 'active'
    : (collabMatch?.inviteStatus ?? 'active');
  const canEdit =
    inviteStatus !== 'pending' &&
    (callerRole === 'owner' || callerRole === 'editor');

  return {
    ...restStoredLib,
    activeJobId: storedLib.activeJobId ?? null,
    ...(isOwner && storedCollaboratorEmails
      ? {collaboratorEmails: storedCollaboratorEmails}
      : {}),
    id: libraryId,
    name: storedLib.name,
    ownerId,
    ownerName: sanitizeOwnerNameForViewer(storedLib.ownerName, isOwner) || '',
    access: safeAccessMap,
    collaboratorCount,
    inviteStatus,
    ...(collabMatch?.invite?.invitedBy
      ? {invitedBy: collabMatch.invite.invitedBy}
      : {}),
    ...(collabMatch?.invite?.invitedAt
      ? {invitedAt: collabMatch.invite.invitedAt}
      : {}),
    isVirtual: Boolean(storedLib.isVirtual || libraryId.startsWith('virtual_')),
    callerRole,
    isOwner,
    canEdit,
    createdAt: storedLib.createdAt || new Date().toISOString(),
    updatedAt: storedLib.updatedAt,
  };
}

/**
 * Creates a new library record with default owner access.
 */
export async function createLibrary(
  userId: string,
  userEmail: string | undefined,
  userName: string | undefined,
  input: {name: string},
): Promise<{id: string; library: Library}> {
  if (!userId) {
    throw new TRPCError({code: 'UNAUTHORIZED', message: 'Not authenticated'});
  }

  const emailKey = userEmail?.toLowerCase().trim();
  const access: Record<string, 'owner' | 'editor' | 'viewer'> = {};
  if (emailKey) {
    access[emailKey] = 'owner';
  }

  const now = new Date().toISOString();
  const collaboratorEmails = computeCollaboratorEmails(access);
  const trimmedName = input.name.trim();

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc();
    const createdId = libRef.id;
    const defaultHeroConfig = buildDefaultHeroConfig(
      `${createdId}:${trimmedName}`,
      now,
    );
    const payload = {
      name: trimmedName,
      ownerId: userId,
      ownerName: deriveHumanDisplayName(userName, userEmail),
      access,
      collaboratorEmails,
      heroConfig: defaultHeroConfig,
      bookCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    const firestorePayload = {
      ...payload,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    validateFirestoreWritePayload(storedLibraryDocSchema, firestorePayload, {
      entity: 'StoredLibraryDoc',
      documentPath: `/libraries/${createdId}`,
      operation: 'create',
    });
    await libRef.set(firestorePayload);
    libraryMetadataCache.set(createdId, {
      id: createdId,
      ...payload,
    });

    return {
      id: createdId,
      library: {
        id: createdId,
        ...payload,
      },
    };
  } catch (err: unknown) {
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[LibraryService] Error creating library:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to create library: ${errMsg}`,
    });
  }
}

/**
 * Updates an existing library (name, heroConfig, access roles).
 * Modifying `access` requires 'owner' permission and registers unapproved invitees on the waitlist.
 */
export async function updateLibrary(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  updates: {
    name?: string;
    heroConfig?: LibraryHeroConfig | null;
    access?: Record<string, 'owner' | 'editor' | 'viewer'>;
  },
  options?: {
    skipAccessCheck?: boolean;
    callerRole?: 'owner' | 'editor' | 'viewer' | null;
  },
): Promise<{success: true}> {
  const requiresOwner = updates.access !== undefined;

  if (requiresOwner && options?.callerRole && options.callerRole !== 'owner') {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Only the library owner can modify collaborator access',
    });
  }

  if (!options?.skipAccessCheck || (requiresOwner && !options?.callerRole)) {
    await verifyLibraryAccess(
      userId,
      userEmail,
      libraryId,
      requiresOwner ? 'owner' : 'editor',
    );
  }

  const updatePayload: Record<string, unknown> = {
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (updates.name !== undefined) {
    updatePayload.name = updates.name.trim();
  }
  if (updates.heroConfig !== undefined) {
    updatePayload.heroConfig = updates.heroConfig;
  }
  const callerEmail = userEmail?.trim().toLowerCase();
  let finalNonOwnerEmails: string[] = [];

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(libraryId);

    if (updates.access !== undefined) {
      const incomingAccess = updates.access;
      finalNonOwnerEmails = await db.runTransaction(async tx => {
        const existingSnap = await tx.get(libRef);
        if (!existingSnap.exists) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: `Library '${libraryId}' not found`,
          });
        }
        const existingData = (existingSnap.data() || {}) as Record<
          string,
          unknown
        >;
        const existingOwnerId =
          typeof existingData.ownerId === 'string'
            ? existingData.ownerId
            : undefined;

        const normalizedAccess: Record<string, 'owner' | 'editor' | 'viewer'> =
          {};
        for (const [rawEmail, role] of Object.entries(incomingAccess)) {
          const cleanEmail = rawEmail.trim().toLowerCase();
          if (cleanEmail) {
            normalizedAccess[cleanEmail] = role;
          }
        }
        // Ensure the actual library owner cannot demote or lock themselves out,
        // without injecting support admins into a private library's access map.
        if (
          callerEmail &&
          existingOwnerId === userId &&
          normalizedAccess[callerEmail] !== 'owner'
        ) {
          normalizedAccess[callerEmail] = 'owner';
        }

        const txUpdatePayload: Record<string, unknown> = {
          ...updatePayload,
          access: normalizedAccess,
          collaboratorEmails: computeCollaboratorEmails(normalizedAccess),
        };
        validateFirestoreWritePayload(
          storedLibraryDocSchema.partial(),
          txUpdatePayload,
          {
            entity: 'StoredLibraryDoc',
            documentPath: `/libraries/${libraryId}`,
            operation: 'update',
          },
        );
        tx.update(libRef, txUpdatePayload);

        return Object.entries(normalizedAccess)
          .filter(([, role]) => role !== 'owner')
          .map(([email]) => email);
      });
    } else {
      validateFirestoreWritePayload(
        storedLibraryDocSchema.partial(),
        updatePayload,
        {
          entity: 'StoredLibraryDoc',
          documentPath: `/libraries/${libraryId}`,
          operation: 'update',
        },
      );
      await libRef.update(updatePayload);
    }

    libraryMetadataCache.invalidate(libraryId);

    if (finalNonOwnerEmails.length > 0) {
      try {
        const permsMap = await getAllowlistPermissionsBulk(finalNonOwnerEmails);
        const unapprovedInvitees = finalNonOwnerEmails
          .filter(email => !permsMap.get(email)?.isAppAllowed)
          .map(email => ({
            email,
            invitedByEmail: callerEmail,
            libraryName: updates.name,
          }));
        if (unapprovedInvitees.length > 0) {
          await ensureInvitedWaitlistEntriesBulk(unapprovedInvitees);
        }
      } catch (e) {
        serverLogger.warn(
          {err: e},
          'Failed to register invited users on waitlist:',
        );
      }
    }

    return {success: true};
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[LibraryService] Error updating library:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to update library: ${errMsg}`,
    });
  }
}

/**
 * Deletes a library and all contained books, details, reviews, allowedDuplicates, jobs, and tombstones.
 */
export async function deleteLibrary(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  options?: {skipAccessCheck?: boolean},
): Promise<{success: true}> {
  if (!options?.skipAccessCheck) {
    await verifyLibraryAccess(userId, userEmail, libraryId, 'owner');
  }

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(libraryId);

    if (typeof db.recursiveDelete === 'function') {
      await db.recursiveDelete(libRef);
      libraryMetadataCache.invalidate(libraryId);
      await deleteAllLibraryStorageBlobs(libraryId);
      return {success: true};
    }

    const detailsCol = libRef.collection('bookDetails');

    const [
      booksSnap,
      dupSnap,
      detailsSnap,
      jobsSnap,
      tombstonesSnap,
      stagedSnap,
      computedSnap,
    ] = await Promise.all([
      libRef.collection('books').select().get(),
      libRef.collection('allowedDuplicates').select().get(),
      detailsCol.select().get(),
      libRef.collection('jobs').select().get(),
      libRef.collection('tombstones').select().get(),
      libRef.collection('stagedBooks').select().get(),
      libRef.collection('computed').select().get(),
    ]);

    // Pre-fetch reviews subcollections in bounded concurrency chunks of 25
    const REVIEW_FETCH_CONCURRENCY = 25;
    const reviewSnaps: Array<FirebaseFirestore.QuerySnapshot | undefined> =
      Array.from({length: booksSnap.docs.length}, () => undefined);
    for (
      let start = 0;
      start < booksSnap.docs.length;
      start += REVIEW_FETCH_CONCURRENCY
    ) {
      const slice = booksSnap.docs.slice(
        start,
        start + REVIEW_FETCH_CONCURRENCY,
      );
      const chunkResults = await Promise.all(
        slice.map(bookDoc => bookDoc.ref.collection('reviews').select().get()),
      );
      for (let offset = 0; offset < chunkResults.length; offset++) {
        reviewSnaps[start + offset] = chunkResults[offset];
      }
    }

    const batchSize = 400;
    let batch = db.batch();
    let count = 0;

    const commitIfFull = async () => {
      if (count >= batchSize) {
        await batch.commit();
        batch = db.batch();
        count = 0;
      }
    };

    const deletedDetailIds = new Set<string>();

    for (let i = 0; i < booksSnap.docs.length; i++) {
      const bookDoc = booksSnap.docs[i];
      batch.delete(bookDoc.ref);
      batch.delete(detailsCol.doc(bookDoc.id));
      deletedDetailIds.add(bookDoc.id);
      count += 2;
      await commitIfFull();

      const reviewsSnap = reviewSnaps[i];
      if (reviewsSnap) {
        const revRefs: FirebaseFirestore.DocumentReference[] = [];
        reviewsSnap.forEach(reviewDoc => {
          revRefs.push(reviewDoc.ref);
        });
        for (const revRef of revRefs) {
          batch.delete(revRef);
          count++;
          await commitIfFull();
        }
      }
    }

    for (const detailDoc of detailsSnap.docs) {
      if (!deletedDetailIds.has(detailDoc.id)) {
        batch.delete(detailDoc.ref);
        count++;
        await commitIfFull();
      }
    }

    for (const dupDoc of dupSnap.docs) {
      batch.delete(dupDoc.ref);
      count++;
      await commitIfFull();
    }

    for (const jobDoc of jobsSnap.docs) {
      batch.delete(jobDoc.ref);
      count++;
      await commitIfFull();
    }

    for (const tombstoneDoc of tombstonesSnap.docs) {
      batch.delete(tombstoneDoc.ref);
      count++;
      await commitIfFull();
    }

    for (const stagedDoc of stagedSnap.docs) {
      batch.delete(stagedDoc.ref);
      count++;
      await commitIfFull();
    }

    for (const computedDoc of computedSnap.docs) {
      batch.delete(computedDoc.ref);
      count++;
      await commitIfFull();
    }

    batch.delete(libRef);
    count++;

    await batch.commit();
    libraryMetadataCache.invalidate(libraryId);
    await deleteAllLibraryStorageBlobs(libraryId);
    return {success: true};
  } catch (err: unknown) {
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[LibraryService] Error deleting library:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to delete library: ${errMsg}`,
    });
  }
}
