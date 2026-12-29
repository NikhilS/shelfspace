import {getAdminDb, formatFirestoreAdminError} from './firebaseAdmin';
import {FieldValue} from 'firebase-admin/firestore';
import {
  SchemaValidationError,
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../schemas/common';
import {
  storedUserProfileDocSchema,
  type DismissedRecommendationEntry,
  type UserProfile,
} from '../../schemas/user';
import {normalizeFirestoreTimestamp} from './book';
import {serverLogger} from '../logging/logger';

const MAX_DISMISSED_RECOMMENDATIONS = 120;

export interface StoredUserProfileWritePayload {
  uid?: string;
  email?: string;
  displayName?: string;
  photoURL?: string;
  dismissedRecommendations?: DismissedRecommendationEntry[];
  onboardingCompletedAt?: string | null;
  createdAt?: unknown;
  updatedAt: unknown;
  [key: string]: unknown;
}

export const userProfileConverter = {
  toCreatePayload(user: {
    uid: string;
    email?: string;
    displayName?: string;
    photoURL?: string;
    dismissedRecommendations?: DismissedRecommendationEntry[];
    onboardingCompletedAt?: string | null;
  }): StoredUserProfileWritePayload {
    const payload: StoredUserProfileWritePayload = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || '',
      photoURL: user.photoURL || '',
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
