import {FieldValue} from 'firebase-admin/firestore';
import {
  storedConstellationTopologyDocSchema,
  type SaveClusterCoordinatesEntry,
  type SaveConstellationTopologyInput,
  type StoredConstellationTopologyDoc,
} from '../../../schemas/constellation';
import {
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {getAdminDb} from '../firebaseAdmin';
import {
  bookDetailsDocConverter,
  normalizeFirestoreTimestamp,
} from './bookPartitioner';
import {serverLogger} from '../../logging/logger';

const MAX_CLUSTER_COORD_BATCH_SIZE = 400;

function roundCompactFloat(val: number): number {
  return Math.round(val * 10000) / 10000;
}

function resolveTopologyDocRef(
  db: FirebaseFirestore.Firestore,
  userId: string,
  libraryId?: string,
): {ref: FirebaseFirestore.DocumentReference; path: string} {
  if (libraryId) {
    return {
      ref: db
        .collection('libraries')
        .doc(libraryId)
        .collection('computed')
        .doc('constellation'),
      path: `/libraries/${libraryId}/computed/constellation`,
    };
  }
  return {
    ref: db
      .collection('users')
      .doc(userId)
      .collection('computed')
      .doc('readingConstellation'),
    path: `/users/${userId}/computed/readingConstellation`,
  };
}

export const constellationTopologyConverter = {
  fromFirestore(
    raw: Record<string, unknown>,
    documentPath: string,
  ): StoredConstellationTopologyDoc {
    const updatedAt =
      normalizeFirestoreTimestamp(raw.updatedAt) || new Date().toISOString();
    const candidate: Record<string, unknown> = {
      ...raw,
      updatedAt,
    };
    for (const key of Object.keys(candidate)) {
      if (candidate[key] === undefined) {
        delete candidate[key];
      }
    }
    return validateFirestoreReadPayload(
      storedConstellationTopologyDocSchema,
      candidate,
      {
        entity: 'StoredConstellationTopologyDoc',
        documentPath,
        operation: 'read',
      },
    );
  },

  toFirestoreWrite(
    payload: StoredConstellationTopologyDoc,
    documentPath: string,
  ): StoredConstellationTopologyDoc {
    validateFirestoreWritePayload(
      storedConstellationTopologyDocSchema,
      payload,
      {
        entity: 'StoredConstellationTopologyDoc',
        documentPath,
        operation: 'upsert',
      },
    );
    return payload;
  },
};

/**
 * Loads the precomputed constellation topology document (1 Firestore read, ~20–80 KB)
 * for either a library (`/libraries/{id}/computed/constellation`) or the caller's
 * Reading Room (`/users/{uid}/computed/readingConstellation`).
 */
export async function getConstellationTopology(
  userId: string,
  options?: {libraryId?: string},
): Promise<StoredConstellationTopologyDoc | null> {
  const db = getAdminDb();
  const {ref, path} = resolveTopologyDocRef(db, userId, options?.libraryId);
  const snap = await ref.get();
  if (!snap.exists) {
    return null;
  }
  try {
    return constellationTopologyConverter.fromFirestore(
      snap.data() || {},
      path,
    );
  } catch (err) {
    serverLogger.warn(
      {err},
      `[ConstellationTopology] Ignoring invalid cached topology at ${path}:`,
    );
    return null;
  }
}

/**
 * Persists `clusterCoordinates` exclusively into `/libraries/{libraryId}/bookDetails/{bookId}`
 * without writing to `/books/{bookId}` or bumping `books.updatedAt`, preventing false
 * `book.syncChanges` invalidation storms across connected clients.
 */
export async function saveClusterCoordinates(
  libraryId: string,
  entries: readonly SaveClusterCoordinatesEntry[],
): Promise<{success: true; updatedCount: number}> {
  if (entries.length === 0) {
    return {success: true, updatedCount: 0};
  }
  const db = getAdminDb();
  const detailsCol = db
    .collection('libraries')
    .doc(libraryId)
    .collection('bookDetails');

  for (let i = 0; i < entries.length; i += MAX_CLUSTER_COORD_BATCH_SIZE) {
    const slice = entries.slice(i, i + MAX_CLUSTER_COORD_BATCH_SIZE);
    const batch = db.batch();
    for (const entry of slice) {
      const detailRef = detailsCol.doc(entry.bookId);
      const coords = {
        x: roundCompactFloat(entry.x),
        y: roundCompactFloat(entry.y),
        ...(typeof entry.z === 'number' ? {z: roundCompactFloat(entry.z)} : {}),
        clusterId: entry.clusterId,
        ...(entry.clusterName
          ? {clusterName: entry.clusterName.slice(0, 200)}
          : {}),
        ...(entry.clusterThesis
          ? {clusterThesis: entry.clusterThesis.slice(0, 600)}
          : {}),
      };
      const payload = bookDetailsDocConverter.toFirestoreWrite(
        entry.bookId,
        {
          clusterCoordinates: coords,
          updatedAt: FieldValue.serverTimestamp(),
        },
        'update',
        `/libraries/${libraryId}/bookDetails/${entry.bookId}`,
      );
      batch.set(detailRef, payload, {merge: true});
    }
    await batch.commit();
  }

  return {success: true, updatedCount: entries.length};
}

/**
 * Persists a precomputed constellation topology document (~20–80 KB) for instant warm loads
 * and offline IDB persistence. When `libraryId` is set (and `syncBookDetails !== false`),
 * also updates `/libraries/{libraryId}/bookDetails/{bookId}.clusterCoordinates` without
 * touching `/books/{bookId}.updatedAt`.
 */
export async function saveConstellationTopology(
  userId: string,
  input: SaveConstellationTopologyInput,
): Promise<StoredConstellationTopologyDoc> {
  const db = getAdminDb();
  const {ref, path} = resolveTopologyDocRef(db, userId, input.libraryId);
  const nowIso = new Date().toISOString();

  const compactPoints = input.points.map(pt => ({
    bookId: pt.bookId,
    ...(pt.libraryId ? {libraryId: pt.libraryId} : {}),
    x: roundCompactFloat(pt.x),
    y: roundCompactFloat(pt.y),
    clusterId: pt.clusterId,
    ...(pt.secondaryClusterId !== undefined
      ? {secondaryClusterId: pt.secondaryClusterId}
      : {}),
    ...(pt.secondaryWeight !== undefined
      ? {secondaryWeight: roundCompactFloat(pt.secondaryWeight)}
      : {}),
    neighbors: pt.neighbors.slice(0, 6).map(n => ({
      bookId: n.bookId,
      clusterId: n.clusterId,
      similarity: roundCompactFloat(n.similarity),
    })),
  }));

  const compactBridges = input.bridges.slice(0, 100).map(b => ({
    sourceIndex: b.sourceIndex,
    targetIndex: b.targetIndex,
    sourceClusterId: b.sourceClusterId,
    targetClusterId: b.targetClusterId,
    similarity: roundCompactFloat(b.similarity),
  }));

  const doc: StoredConstellationTopologyDoc = {
    version: 1,
    ...(input.layoutVersion !== undefined
      ? {layoutVersion: input.layoutVersion}
      : {}),
    scope: input.libraryId ? 'library' : 'reading',
    ...(input.libraryId ? {libraryId: input.libraryId} : {}),
    ...(input.includeWantToRead !== undefined
      ? {includeWantToRead: input.includeWantToRead}
      : {}),
    bookCount: input.bookCount,
    embeddedBookIdsHash: input.embeddedBookIdsHash,
    clusters: input.clusters.map(c => ({
      id: c.id,
      name: c.name.slice(0, 200),
      thesis: c.thesis.slice(0, 600),
    })),
    points: compactPoints,
    bridges: compactBridges,
    updatedAt: nowIso,
  };

  const validated = constellationTopologyConverter.toFirestoreWrite(doc, path);
  await ref.set(validated);

  if (input.libraryId && input.syncBookDetails !== false) {
    const clusterById = new Map(doc.clusters.map(c => [c.id, c]));
    const coordEntries: SaveClusterCoordinatesEntry[] = compactPoints.map(
      pt => {
        const meta = clusterById.get(pt.clusterId);
        return {
          bookId: pt.bookId,
          x: pt.x,
          y: pt.y,
          clusterId: pt.clusterId,
          ...(meta?.name ? {clusterName: meta.name} : {}),
          ...(meta?.thesis ? {clusterThesis: meta.thesis} : {}),
        };
      },
    );
    await saveClusterCoordinates(input.libraryId, coordEntries);
  }

  return validated;
}
