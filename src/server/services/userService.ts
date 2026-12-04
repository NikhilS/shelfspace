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
} from '../../schemas/libraryApi';
import {normalizeFirestoreTimestamp} from './book/bookPartitioner';
import {canRunBackgroundSelfHeal} from './book/bookLegacySelfHealer';

const DEPRECATED_USER_PROFILE_KEYS = [
  'id',
  'role',
  'isAdmin',
  'lastLoginAt',
] as const;

const MAX_DISMISSED_RECOMMENDATIONS = 120;

const inFlightUserHeals = new Set<string>();

export interface StoredUserProfileWritePayload {
  uid?: string;
  email?: string;
  displayName?: string;
  photoURL?: string;
  dismissedRecommendations?: DismissedRecommendationEntry[];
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
  }): StoredUserProfileWritePayload {
    const payload: StoredUserProfileWritePayload = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || '',
      photoURL: user.photoURL || '',
      ...(user.dismissedRecommendations
        ? {dismissedRecommendations: user.dismissedRecommendations}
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

    const deletePatch: Record<string, unknown> = {};
    for (const depKey of DEPRECATED_USER_PROFILE_KEYS) {
      if (Object.prototype.hasOwnProperty.call(raw, depKey)) {
        delete candidate[depKey];
        deletePatch[depKey] = FieldValue.delete();
      }
    }

    for (const key of Object.keys(candidate)) {
      if (candidate[key] === undefined) {
        delete candidate[key];
      }
    }

    const parsedProfile = validateFirestoreReadPayload(
      storedUserProfileDocSchema,
      candidate,
      {
        entity: 'StoredUserProfileDoc',
        documentPath: `/users/${uid}`,
        operation: 'read',
      },
    );

    if (
      Object.keys(deletePatch).length > 0 &&
      canRunBackgroundSelfHeal() &&
      !inFlightUserHeals.has(uid)
    ) {
      inFlightUserHeals.add(uid);
      validateFirestoreWritePayload(
        storedUserProfileDocSchema.partial(),
        deletePatch,
        {
          entity: 'StoredUserProfileDoc',
          documentPath: `/users/${uid}`,
          operation: 'update',
        },
      );
      void getAdminDb()
        .collection('users')
        .doc(uid)
        .update(deletePatch)
        .catch(() => {})
        .finally(() => {
          inFlightUserHeals.delete(uid);
        });
    }

    return parsedProfile;
  },
};

export class UserService {
  /**
   * Ensures a user profile document exists in `/users/{uid}`.
   */
  static async syncProfile(user: {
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
      console.warn(
        '[UserService] syncProfile error:',
        formatFirestoreAdminError(err),
      );
    }

    return {success: true};
  }

  /**
   * Retrieves user profile from `/users/{uid}`.
   */
  static async getProfile(uid: string): Promise<UserProfile | null> {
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
      console.warn(
        '[UserService] getProfile error:',
        formatFirestoreAdminError(err),
      );
      return null;
    }
  }

  /**
   * Reads persisted dismissed recommendation entries for `/users/{uid}`.
   */
  static async getDismissedRecommendations(
    uid: string,
  ): Promise<DismissedRecommendationEntry[]> {
    const profile = await UserService.getProfile(uid);
    return profile?.dismissedRecommendations ?? [];
  }

  /**
   * Persists a dismissed recommendation entry on `/users/{uid}` in a bounded
   * FIFO list (max 120 items) using strict Zod converter validation.
   */
  static async addDismissedRecommendation(
    uid: string,
    entry: DismissedRecommendationEntry,
  ): Promise<DismissedRecommendationEntry[]> {
    const db = getAdminDb();
    const userRef = db.collection('users').doc(uid);
    const snap = await userRef.get();

    if (!snap.exists) {
      const initialList = [entry];
      await userRef.set(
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

    await userRef.update(
      userProfileConverter.toDismissedRecommendationsUpdatePayload(
        uid,
        nextList,
      ),
    );
    return nextList;
  }
}
