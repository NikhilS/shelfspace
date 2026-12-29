import {TRPCError} from '@trpc/server';
import {getAdminDb, formatFirestoreAdminError} from './firebaseAdmin';
import {FieldValue} from 'firebase-admin/firestore';
import {
  SchemaValidationError,
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../schemas/common';
import {
  storedUsernameDocSchema,
  storedUserProfileDocSchema,
  type DismissedRecommendationEntry,
  type StoredUsernameDoc,
  type UserProfile,
} from '../../schemas/user';
import {
  validateUsername,
  type UsernameValidationReason,
} from '../../lib/username';
import {normalizeFirestoreTimestamp} from './book';
import {serverLogger} from '../logging/logger';

const MAX_DISMISSED_RECOMMENDATIONS = 120;

export interface StoredUserProfileWritePayload {
  uid?: string;
  email?: string;
  displayName?: string;
  photoURL?: string;
  username?: string;
  usernameKey?: string;
  usernameClaimedAt?: string;
  dismissedRecommendations?: DismissedRecommendationEntry[];
  onboardingCompletedAt?: string | null;
  createdAt?: unknown;
  updatedAt: unknown;
  [key: string]: unknown;
}

export interface StoredUsernameWritePayload {
  usernameKey: string;
  username: string;
  uid: string;
  claimedAt: string;
  [key: string]: unknown;
}

export const usernameReservationConverter = {
  toCreatePayload(entry: {
    usernameKey: string;
    username: string;
    uid: string;
    claimedAt: string;
  }): StoredUsernameWritePayload {
    const payload: StoredUsernameWritePayload = {
      usernameKey: entry.usernameKey,
      username: entry.username,
      uid: entry.uid,
      claimedAt: entry.claimedAt,
    };
    validateFirestoreWritePayload(storedUsernameDocSchema, payload, {
      entity: 'StoredUsernameDoc',
      documentPath: `/usernames/${entry.usernameKey}`,
      operation: 'create',
    });
    return payload;
  },

  fromFirestore(
    usernameKey: string,
    raw: Record<string, unknown>,
  ): StoredUsernameDoc {
    const claimedAt = normalizeFirestoreTimestamp(raw.claimedAt);
    const candidate: Record<string, unknown> = {
      ...raw,
      usernameKey:
        typeof raw.usernameKey === 'string' ? raw.usernameKey : usernameKey,
      ...(claimedAt !== undefined ? {claimedAt} : {}),
    };
    return validateFirestoreReadPayload(storedUsernameDocSchema, candidate, {
      entity: 'StoredUsernameDoc',
      documentPath: `/usernames/${usernameKey}`,
      operation: 'read',
    });
  },
};

export const userProfileConverter = {
  toCreatePayload(user: {
    uid: string;
    email?: string;
    displayName?: string;
    photoURL?: string;
    username?: string;
    usernameKey?: string;
    usernameClaimedAt?: string;
    dismissedRecommendations?: DismissedRecommendationEntry[];
    onboardingCompletedAt?: string | null;
  }): StoredUserProfileWritePayload {
    const payload: StoredUserProfileWritePayload = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || '',
      photoURL: user.photoURL || '',
      ...(user.username ? {username: user.username} : {}),
      ...(user.usernameKey ? {usernameKey: user.usernameKey} : {}),
      ...(user.usernameClaimedAt
        ? {usernameClaimedAt: user.usernameClaimedAt}
        : {}),
      ...(user.dismissedRecommendations
        ? {dismissedRecommendations: user.dismissedRecommendations}
        : {}),
      ...(user.onboardingCompletedAt !== undefined
        ? {onboardingCompletedAt: user.onboardingCompletedAt}
        : {}),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    validateFirestoreWritePayload(storedUserProfileDocSchema, payload, {
      entity: 'StoredUserProfileDoc',
      documentPath: `/users/${user.uid}`,
      operation: 'create',
    });
    return payload;
  },

  toUpdatePayload(user: {
    email?: string;
    displayName?: string;
    photoURL?: string;
  }): StoredUserProfileWritePayload {
    const payload: StoredUserProfileWritePayload = {
      email: user.email || '',
      displayName: user.displayName || '',
      photoURL: user.photoURL || '',
      updatedAt: FieldValue.serverTimestamp(),
    };
    validateFirestoreWritePayload(
      storedUserProfileDocSchema.partial(),
      payload,
      {
        entity: 'StoredUserProfileDoc',
        operation: 'update',
      },
    );
    return payload;
  },

  toDismissedRecommendationsUpdatePayload(
    uid: string,
    dismissedRecommendations: DismissedRecommendationEntry[],
  ): StoredUserProfileWritePayload {
    const payload: StoredUserProfileWritePayload = {
      dismissedRecommendations,
      updatedAt: FieldValue.serverTimestamp(),
    };
    validateFirestoreWritePayload(
      storedUserProfileDocSchema.partial(),
      payload,
      {
        entity: 'StoredUserProfileDoc',
        documentPath: `/users/${uid}`,
        operation: 'update',
      },
    );
    return payload;
  },

  toOnboardingCompletedUpdatePayload(
    uid: string,
    onboardingCompletedAt: string,
  ): StoredUserProfileWritePayload {
    const payload: StoredUserProfileWritePayload = {
      onboardingCompletedAt,
      updatedAt: FieldValue.serverTimestamp(),
    };
    validateFirestoreWritePayload(
      storedUserProfileDocSchema.partial(),
      payload,
      {
        entity: 'StoredUserProfileDoc',
        documentPath: `/users/${uid}`,
        operation: 'update',
      },
    );
    return payload;
  },

  toUsernameClaimUpdatePayload(
    uid: string,
    claim: {
      username: string;
      usernameKey: string;
      usernameClaimedAt: string;
    },
  ): StoredUserProfileWritePayload {
    const payload: StoredUserProfileWritePayload = {
      username: claim.username,
      usernameKey: claim.usernameKey,
      usernameClaimedAt: claim.usernameClaimedAt,
      updatedAt: FieldValue.serverTimestamp(),
    };
    validateFirestoreWritePayload(
      storedUserProfileDocSchema.partial(),
      payload,
      {
        entity: 'StoredUserProfileDoc',
        documentPath: `/users/${uid}`,
        operation: 'update',
      },
    );
    return payload;
  },

  fromFirestore(uid: string, raw: Record<string, unknown>): UserProfile {
    const createdAt = normalizeFirestoreTimestamp(raw.createdAt);
    const updatedAt = normalizeFirestoreTimestamp(raw.updatedAt);

    const candidate: Record<string, unknown> = {
      ...raw,
      uid,
    };
    if (typeof raw.email === 'string') {
      candidate.email = raw.email;
    } else {
      delete candidate.email;
    }
    if (typeof raw.displayName === 'string') {
      candidate.displayName = raw.displayName;
    } else {
      delete candidate.displayName;
    }
    if (typeof raw.photoURL === 'string') {
      candidate.photoURL = raw.photoURL;
    } else {
      delete candidate.photoURL;
    }
    if (typeof raw.username === 'string' && raw.username.trim().length > 0) {
      candidate.username = raw.username;
    } else {
      delete candidate.username;
    }
    if (
      typeof raw.usernameKey === 'string' &&
      raw.usernameKey.trim().length > 0
    ) {
      candidate.usernameKey = raw.usernameKey;
    } else {
      delete candidate.usernameKey;
    }
    const normalizedUsernameClaimedAt = normalizeFirestoreTimestamp(
      raw.usernameClaimedAt,
    );
    if (normalizedUsernameClaimedAt !== undefined) {
      candidate.usernameClaimedAt = normalizedUsernameClaimedAt;
    } else {
      delete candidate.usernameClaimedAt;
    }
    if (Array.isArray(raw.dismissedRecommendations)) {
      candidate.dismissedRecommendations = raw.dismissedRecommendations;
    } else {
      delete candidate.dismissedRecommendations;
    }
    if (raw.onboardingCompletedAt === null) {
      candidate.onboardingCompletedAt = null;
    } else {
      const normalizedOnboarding = normalizeFirestoreTimestamp(
        raw.onboardingCompletedAt,
      );
      if (normalizedOnboarding !== undefined) {
        candidate.onboardingCompletedAt = normalizedOnboarding;
      } else {
        delete candidate.onboardingCompletedAt;
      }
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

    return validateFirestoreReadPayload(storedUserProfileDocSchema, candidate, {
      entity: 'StoredUserProfileDoc',
      documentPath: `/users/${uid}`,
      operation: 'read',
    });
  },
};

/**
 * Ensures a user profile document exists in `/users/{uid}`.
 */
export async function syncUserProfile(user: {
  uid: string;
  email?: string;
  displayName?: string;
  photoURL?: string;
}): Promise<{success: true}> {
  if (!user?.uid) {
    return {success: true};
  }

  try {
    const db = getAdminDb();
    const userRef = db.collection('users').doc(user.uid);
    const snap = await userRef.get();

    if (!snap.exists) {
      await userRef.set(userProfileConverter.toCreatePayload(user));
    } else {
      await userRef.update(userProfileConverter.toUpdatePayload(user));
    }
  } catch (err: unknown) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
    serverLogger.warn(
      {err: formatFirestoreAdminError(err)},
      '[UserService] syncProfile error:',
    );
  }

  return {success: true};
}

/**
 * Retrieves user profile from `/users/{uid}`.
 */
export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  try {
    const db = getAdminDb();
    const snap = await db.collection('users').doc(uid).get();
    if (!snap.exists) {
      return null;
    }
    const raw = (snap.data() || {}) as Record<string, unknown>;
    return userProfileConverter.fromFirestore(snap.id || uid, raw);
  } catch (err: unknown) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
    serverLogger.warn(
      {err: formatFirestoreAdminError(err)},
      '[UserService] getProfile error:',
    );
    return null;
  }
}

/**
 * Reads persisted dismissed recommendation entries for `/users/{uid}`.
 */
export async function getDismissedRecommendations(
  uid: string,
): Promise<DismissedRecommendationEntry[]> {
  const profile = await getUserProfile(uid);
  return profile?.dismissedRecommendations ?? [];
}

/**
 * Atomically persists a dismissed recommendation entry on `/users/{uid}` in a
 * bounded FIFO list (max 120 items) inside a Firestore transaction.
 */
export async function addDismissedRecommendation(
  uid: string,
  entry: DismissedRecommendationEntry,
): Promise<DismissedRecommendationEntry[]> {
  const db = getAdminDb();
  const userRef = db.collection('users').doc(uid);

  return await db.runTransaction(async tx => {
    const snap = await tx.get(userRef);

    if (!snap.exists) {
      const initialList = [entry];
      tx.create(
        userRef,
        userProfileConverter.toCreatePayload({
          uid,
          dismissedRecommendations: initialList,
        }),
      );
      return initialList;
    }

    const raw = (snap.data() || {}) as Record<string, unknown>;
    const existingProfile = userProfileConverter.fromFirestore(
      snap.id || uid,
      raw,
    );
    const existingList = existingProfile.dismissedRecommendations ?? [];
    const deduped = existingList.filter(item => item.key !== entry.key);
    const nextList = [...deduped, entry].slice(-MAX_DISMISSED_RECOMMENDATIONS);

    tx.update(
      userRef,
      userProfileConverter.toDismissedRecommendationsUpdatePayload(
        uid,
        nextList,
      ),
    );
    return nextList;
  });
}

/**
 * Marks the first-time Welcome Showcase onboarding tour complete on `/users/{uid}`.
 */
export async function completeUserOnboarding(user: {
  uid: string;
  email?: string;
  displayName?: string;
  photoURL?: string;
}): Promise<{success: true; onboardingCompletedAt: string}> {
  const completedAt = new Date().toISOString();
  if (!user?.uid) {
    return {success: true, onboardingCompletedAt: completedAt};
  }

  try {
    const db = getAdminDb();
    const userRef = db.collection('users').doc(user.uid);
    const snap = await userRef.get();

    if (!snap.exists) {
      await userRef.set(
        userProfileConverter.toCreatePayload({
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
          photoURL: user.photoURL,
          onboardingCompletedAt: completedAt,
        }),
      );
    } else {
      const raw = (snap.data() || {}) as Record<string, unknown>;
      const existing = normalizeFirestoreTimestamp(raw.onboardingCompletedAt);
      if (existing) {
        return {success: true, onboardingCompletedAt: existing};
      }
      await userRef.update(
        userProfileConverter.toOnboardingCompletedUpdatePayload(
          user.uid,
          completedAt,
        ),
      );
    }
  } catch (err: unknown) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
    serverLogger.warn(
      {err: formatFirestoreAdminError(err)},
      '[UserService] completeOnboarding error:',
    );
  }

  return {success: true, onboardingCompletedAt: completedAt};
}

export interface UsernameAvailabilityResult {
  available: boolean;
  username?: string;
  usernameKey?: string;
  reason?: UsernameValidationReason | 'taken';
  message?: string;
}

/**
 * Checks whether a candidate Unicode username is valid, not reserved, and not
 * already claimed under its accent-folded reservation key in `/usernames/{usernameKey}`.
 */
export async function checkUsernameAvailability(
  rawUsername: string,
): Promise<UsernameAvailabilityResult> {
  const parsed = validateUsername(rawUsername);
  if (!parsed.valid) {
    return {
      available: false,
      reason: parsed.reason,
      message: parsed.message,
    };
  }

  const db = getAdminDb();
  const handleSnap = await db
    .collection('usernames')
    .doc(parsed.usernameKey)
    .get();

  if (handleSnap.exists) {
    return {
      available: false,
      username: parsed.username,
      usernameKey: parsed.usernameKey,
      reason: 'taken',
      message: 'That username is already taken.',
    };
  }

  return {
    available: true,
    username: parsed.username,
    usernameKey: parsed.usernameKey,
  };
}

function isFirestoreAlreadyExistsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const code = (err as {code?: unknown}).code;
  const rawMessage = (err as {message?: unknown}).message;
  const message = typeof rawMessage === 'string' ? rawMessage : '';
  return (
    code === 6 ||
    code === 'already-exists' ||
    message.includes('ALREADY_EXISTS')
  );
}

/**
 * Atomically claims a permanent, one-time Unicode username for `/users/{uid}`
 * by reserving its accent-folded key in `/usernames/{usernameKey}` inside a
 * single Firestore transaction.
 */
export async function claimUsername(user: {
  uid: string;
  email?: string;
  displayName?: string;
  photoURL?: string;
  username: string;
}): Promise<{
  username: string;
  usernameKey: string;
  usernameClaimedAt: string;
}> {
  const parsed = validateUsername(user.username);
  if (!parsed.valid) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: parsed.message,
    });
  }

  const db = getAdminDb();
  const userRef = db.collection('users').doc(user.uid);
  const handleRef = db.collection('usernames').doc(parsed.usernameKey);
  const claimedAt = new Date().toISOString();

  try {
    return await db.runTransaction(async tx => {
      const [userSnap, handleSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(handleRef),
      ]);

      if (userSnap.exists) {
        const rawUser = (userSnap.data() || {}) as Record<string, unknown>;
        const existingProfile = userProfileConverter.fromFirestore(
          userSnap.id || user.uid,
          rawUser,
        );
        if (existingProfile.username || existingProfile.usernameKey) {
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message:
              'You have already claimed a username and it cannot be changed.',
          });
        }
      }

      if (handleSnap.exists) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'That username is already taken.',
        });
      }

      tx.create(
        handleRef,
        usernameReservationConverter.toCreatePayload({
          usernameKey: parsed.usernameKey,
          username: parsed.username,
          uid: user.uid,
          claimedAt,
        }),
      );

      if (userSnap.exists) {
        tx.update(
          userRef,
          userProfileConverter.toUsernameClaimUpdatePayload(user.uid, {
            username: parsed.username,
            usernameKey: parsed.usernameKey,
            usernameClaimedAt: claimedAt,
          }),
        );
      } else {
        tx.create(
          userRef,
          userProfileConverter.toCreatePayload({
            uid: user.uid,
            email: user.email,
            displayName: user.displayName,
            photoURL: user.photoURL,
            username: parsed.username,
            usernameKey: parsed.usernameKey,
            usernameClaimedAt: claimedAt,
          }),
        );
      }

      return {
        username: parsed.username,
        usernameKey: parsed.usernameKey,
        usernameClaimedAt: claimedAt,
      };
    });
  } catch (err: unknown) {
    if (err instanceof TRPCError || err instanceof SchemaValidationError) {
      throw err;
    }
    if (isFirestoreAlreadyExistsError(err)) {
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'That username is already taken.',
      });
    }
    serverLogger.error(
      {err: formatFirestoreAdminError(err), uid: user.uid},
      '[UserService] claimUsername transaction failed:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Unable to claim username right now. Please try again.',
    });
  }
}
