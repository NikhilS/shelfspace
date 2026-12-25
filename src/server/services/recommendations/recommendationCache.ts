import {
  storedRecommendationsCacheDocSchema,
  type GetRecommendationsOutput,
  type StoredRecommendationsCacheDoc,
} from '../../../schemas/recommendation';
import {
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {getAdminDb} from '../firebaseAdmin';
import {normalizeFirestoreTimestamp} from '../book/bookPartitioner';

const RECOMMENDATION_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_L1_RECOMMENDATION_ENTRIES = 250;

interface CachedRecommendationEntry {
  cacheKey: string;
  expiresAtMs: number;
  payload: GetRecommendationsOutput;
}

const l1RecommendationCache = new Map<string, CachedRecommendationEntry>();
let cacheEnabledForTests: boolean | null = null;

export function setRecommendationCacheEnabledForTests(
  enabled: boolean | null,
): void {
  cacheEnabledForTests = enabled;
  if (!enabled) {
    l1RecommendationCache.clear();
  }
}

export function clearRecommendationCacheForTests(): void {
  l1RecommendationCache.clear();
}

function isRecommendationCacheActive(): boolean {
  if (cacheEnabledForTests !== null) {
    return cacheEnabledForTests;
  }
  const isTestRuntime =
    process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
  return !isTestRuntime;
}

export const recommendationCacheConverter = {
  fromFirestore(
    userId: string,
    raw: Record<string, unknown>,
  ): StoredRecommendationsCacheDoc {
    const updatedAt =
      normalizeFirestoreTimestamp(raw.updatedAt) || new Date().toISOString();
    const candidate: Record<string, unknown> = {
      ...raw,
      updatedAt,
    };
    return validateFirestoreReadPayload(
      storedRecommendationsCacheDocSchema,
      candidate,
      {
        entity: 'StoredRecommendationsCacheDoc',
        documentPath: `/users/${userId}/computed/recommendations`,
        operation: 'read',
      },
    );
  },

  toFirestoreWrite(
    userId: string,
    payload: StoredRecommendationsCacheDoc,
  ): StoredRecommendationsCacheDoc {
    validateFirestoreWritePayload(
      storedRecommendationsCacheDocSchema,
      payload,
      {
        entity: 'StoredRecommendationsCacheDoc',
        documentPath: `/users/${userId}/computed/recommendations`,
        operation: 'upsert',
      },
    );
    return payload;
  },
};

export function buildRecommendationCacheKey(params: {
  filter: string;
  mood: string;
  limit: number;
  includeAi: boolean;
  shelfCount: number;
  unreadCount: number;
  dismissedCount: number;
  anchorFingerprint: string;
}): string {
  return [
    params.filter,
    params.mood,
    String(params.limit),
    params.includeAi ? '1' : '0',
    String(params.shelfCount),
    String(params.unreadCount),
    String(params.dismissedCount),
    params.anchorFingerprint,
  ]
    .join('|')
    .slice(0, 250);
}

export function computeRecommendationFingerprint(
  tokens: readonly string[],
): string {
  let h = 0x811c9dc5;
  for (const token of tokens) {
    for (let i = 0; i < token.length; i++) {
      h ^= token.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0x7c;
    h = Math.imul(h, 0x01000193);
  }
  return `fp_${tokens.length}_${(h >>> 0).toString(16)}`;
}

export async function getCachedRecommendationsForUser(
  userId: string,
  cacheKey: string,
): Promise<GetRecommendationsOutput | null> {
  if (!isRecommendationCacheActive() || !userId || !cacheKey) {
    return null;
  }

  const now = Date.now();
  const l1 = l1RecommendationCache.get(userId);
  if (l1 && l1.cacheKey === cacheKey && l1.expiresAtMs > now) {
    l1RecommendationCache.delete(userId);
    l1RecommendationCache.set(userId, l1);
    return l1.payload;
  }

  try {
    const db = getAdminDb();
    const snap = await db
      .collection('users')
      .doc(userId)
      .collection('computed')
      .doc('recommendations')
      .get();
    if (!snap.exists) {
      return null;
    }
    const doc = recommendationCacheConverter.fromFirestore(
      userId,
      snap.data() || {},
    );
    if (doc.cacheKey !== cacheKey || doc.expiresAtMs <= now) {
      return null;
    }
    if (l1RecommendationCache.size >= MAX_L1_RECOMMENDATION_ENTRIES) {
      const oldestKey = l1RecommendationCache.keys().next().value;
      if (oldestKey !== undefined) {
        l1RecommendationCache.delete(oldestKey);
      }
    }
    l1RecommendationCache.set(userId, {
      cacheKey: doc.cacheKey,
      expiresAtMs: doc.expiresAtMs,
      payload: doc.payload,
    });
    return doc.payload;
  } catch {
    return null;
  }
}

export async function setCachedRecommendationsForUser(
  userId: string,
  cacheKey: string,
  payload: GetRecommendationsOutput,
): Promise<void> {
  if (!isRecommendationCacheActive() || !userId || !cacheKey) {
    return;
  }
  const now = Date.now();
  const expiresAtMs = now + RECOMMENDATION_CACHE_TTL_MS;

  if (l1RecommendationCache.has(userId)) {
    l1RecommendationCache.delete(userId);
  } else if (l1RecommendationCache.size >= MAX_L1_RECOMMENDATION_ENTRIES) {
    const oldestKey = l1RecommendationCache.keys().next().value;
    if (oldestKey !== undefined) {
      l1RecommendationCache.delete(oldestKey);
    }
  }
  l1RecommendationCache.set(userId, {cacheKey, expiresAtMs, payload});

  try {
    const db = getAdminDb();
    const doc: StoredRecommendationsCacheDoc = {
      cacheKey,
      expiresAtMs,
      payload,
      updatedAt: new Date(now).toISOString(),
    };
    const validated = recommendationCacheConverter.toFirestoreWrite(
      userId,
      doc,
    );
    await db
      .collection('users')
      .doc(userId)
      .collection('computed')
      .doc('recommendations')
      .set(validated);
  } catch {
    // Non-fatal cache persistence error
  }
}

export async function invalidateCachedRecommendationsForUser(
  userId: string,
): Promise<void> {
  if (!userId) {
    return;
  }
  l1RecommendationCache.delete(userId);
  if (!isRecommendationCacheActive()) {
    return;
  }
  try {
    const db = getAdminDb();
    await db
      .collection('users')
      .doc(userId)
      .collection('computed')
      .doc('recommendations')
      .delete();
  } catch {
    // Best-effort cache invalidation
  }
}
