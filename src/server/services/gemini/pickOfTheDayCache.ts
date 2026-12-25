import {
  storedPickOfTheDayCacheDocSchema,
  type PickOfTheDayEntry,
  type StoredPickOfTheDayCacheDoc,
} from '../../../schemas/pickOfTheDay';
import {
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {getAdminDb} from '../firebaseAdmin';
import {normalizeFirestoreTimestamp} from '../book/bookPartitioner';

const MAX_L1_PICK_ENTRIES = 250;

interface CachedPickEntry {
  dateKey: string;
  booksFingerprint: string;
  picks: PickOfTheDayEntry[];
}

const l1PickCache = new Map<string, CachedPickEntry>();
let pickCacheEnabledForTests: boolean | null = null;

export function setPickOfTheDayCacheEnabledForTests(
  enabled: boolean | null,
): void {
  pickCacheEnabledForTests = enabled;
  if (!enabled) {
    l1PickCache.clear();
  }
}

export function clearPickOfTheDayCacheForTests(): void {
  l1PickCache.clear();
}

function isPickCacheActive(): boolean {
  if (pickCacheEnabledForTests !== null) {
    return pickCacheEnabledForTests;
  }
  const isTestRuntime =
    process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
  return !isTestRuntime;
}

export function getUtcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function computePickOfTheDayBooksFingerprint(
  books: ReadonlyArray<{title: string; author: string}>,
): string {
  const normalized = books
    .map(
      b => `${b.title.trim().toLowerCase()}::${b.author.trim().toLowerCase()}`,
    )
    .sort();
  let h = 0x811c9dc5;
  for (const key of normalized) {
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0x7c;
    h = Math.imul(h, 0x01000193);
  }
  return `pod_${normalized.length}_${(h >>> 0).toString(16)}`;
}

export const pickOfTheDayCacheConverter = {
  fromFirestore(
    userId: string,
    raw: Record<string, unknown>,
  ): StoredPickOfTheDayCacheDoc {
    const updatedAt =
      normalizeFirestoreTimestamp(raw.updatedAt) || new Date().toISOString();
    const candidate: Record<string, unknown> = {
      ...raw,
      updatedAt,
    };
    return validateFirestoreReadPayload(
      storedPickOfTheDayCacheDocSchema,
      candidate,
      {
        entity: 'StoredPickOfTheDayCacheDoc',
        documentPath: `/users/${userId}/computed/pickOfTheDay`,
        operation: 'read',
      },
    );
  },

  toFirestoreWrite(
    userId: string,
    payload: StoredPickOfTheDayCacheDoc,
  ): StoredPickOfTheDayCacheDoc {
    validateFirestoreWritePayload(storedPickOfTheDayCacheDocSchema, payload, {
      entity: 'StoredPickOfTheDayCacheDoc',
      documentPath: `/users/${userId}/computed/pickOfTheDay`,
      operation: 'upsert',
    });
    return payload;
  },
};

export async function getCachedPickOfTheDay(
  userId: string,
  booksFingerprint: string,
  dateKey: string = getUtcDateKey(),
): Promise<PickOfTheDayEntry[] | null> {
  if (!isPickCacheActive() || !userId || !booksFingerprint) {
    return null;
  }

  const l1Key = `${userId}::${booksFingerprint}`;
  const l1 = l1PickCache.get(l1Key);
  if (l1 && l1.dateKey === dateKey) {
    l1PickCache.delete(l1Key);
    l1PickCache.set(l1Key, l1);
    return l1.picks;
  }

  try {
    const db = getAdminDb();
    const snap = await db
      .collection('users')
      .doc(userId)
      .collection('computed')
      .doc('pickOfTheDay')
      .get();
    if (!snap.exists) {
      return null;
    }
    const doc = pickOfTheDayCacheConverter.fromFirestore(
      userId,
      snap.data() || {},
    );
    if (
      doc.dateKey !== dateKey ||
      doc.booksFingerprint !== booksFingerprint ||
      doc.picks.length === 0
    ) {
      return null;
    }
    if (l1PickCache.size >= MAX_L1_PICK_ENTRIES) {
      const oldestKey = l1PickCache.keys().next().value;
      if (oldestKey !== undefined) {
        l1PickCache.delete(oldestKey);
      }
    }
    l1PickCache.set(l1Key, {
      dateKey: doc.dateKey,
      booksFingerprint: doc.booksFingerprint,
      picks: doc.picks,
    });
    return doc.picks;
  } catch {
    return null;
  }
}

export async function setCachedPickOfTheDay(
  userId: string,
  booksFingerprint: string,
  picks: PickOfTheDayEntry[],
  dateKey: string = getUtcDateKey(),
): Promise<void> {
  if (
    !isPickCacheActive() ||
    !userId ||
    !booksFingerprint ||
    picks.length === 0
  ) {
    return;
  }

  const l1Key = `${userId}::${booksFingerprint}`;
  if (l1PickCache.has(l1Key)) {
    l1PickCache.delete(l1Key);
  } else if (l1PickCache.size >= MAX_L1_PICK_ENTRIES) {
    const oldestKey = l1PickCache.keys().next().value;
    if (oldestKey !== undefined) {
      l1PickCache.delete(oldestKey);
    }
  }
  l1PickCache.set(l1Key, {dateKey, booksFingerprint, picks});

  try {
    const db = getAdminDb();
    const doc: StoredPickOfTheDayCacheDoc = {
      dateKey,
      booksFingerprint,
      picks: picks.slice(0, 20),
      updatedAt: new Date().toISOString(),
    };
    const validated = pickOfTheDayCacheConverter.toFirestoreWrite(userId, doc);
    await db
      .collection('users')
      .doc(userId)
      .collection('computed')
      .doc('pickOfTheDay')
      .set(validated);
  } catch {
    // Non-fatal daily cache write error
  }
}
