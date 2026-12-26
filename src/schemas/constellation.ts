import {z} from 'zod';
import {safeIdSchema} from './common';

export const constellationNeighborSummarySchema = z
  .object({
    bookId: safeIdSchema,
    clusterId: z.number().int().min(-1).max(256),
    similarity: z.number().min(-1).max(1),
  })
  .strict();

export const constellationTopologyPointSchema = z
  .object({
    bookId: safeIdSchema,
    libraryId: safeIdSchema.optional(),
    x: z.number().finite(),
    y: z.number().finite(),
    clusterId: z.number().int().min(-1).max(256),
    secondaryClusterId: z.number().int().min(0).max(256).optional(),
    secondaryWeight: z.number().min(0).max(1).optional(),
    neighbors: z.array(constellationNeighborSummarySchema).max(8),
  })
  .strict();

export const constellationClusterMetaSchema = z
  .object({
    id: z.number().int().min(0).max(256),
    name: z.string().min(1).max(200),
    thesis: z.string().max(600),
  })
  .strict();

export const constellationBridgeSchema = z
  .object({
    sourceIndex: z.number().int().nonnegative(),
    targetIndex: z.number().int().nonnegative(),
    sourceClusterId: z.number().int().min(0).max(256),
    targetClusterId: z.number().int().min(0).max(256),
    similarity: z.number().min(-1).max(1),
  })
  .strict();

/**
 * Stored Firestore document schema for precomputed constellation topology caches:
 * - `/libraries/{libraryId}/computed/constellation`
 * - `/users/{userId}/computed/readingConstellation`
 */
export const storedConstellationTopologyDocSchema = z
  .object({
    version: z.literal(1),
    layoutVersion: z.number().int().min(1).max(10).optional(),
    scope: z.enum(['library', 'reading']),
    libraryId: safeIdSchema.optional(),
    includeWantToRead: z.boolean().optional(),
    bookCount: z.number().int().nonnegative().max(10000),
    embeddedBookIdsHash: z.string().min(1).max(128),
    clusters: z.array(constellationClusterMetaSchema).max(64),
    points: z.array(constellationTopologyPointSchema).max(2000),
    bridges: z.array(constellationBridgeSchema).max(120),
    updatedAt: z.string().max(100),
  })
  .strict();

export const saveConstellationTopologyInputSchema = z
  .object({
    libraryId: safeIdSchema.optional(),
    includeWantToRead: z.boolean().optional(),
    layoutVersion: z.number().int().min(1).max(10).optional(),
    bookCount: z.number().int().nonnegative().max(10000),
    embeddedBookIdsHash: z.string().min(1).max(128),
    clusters: z.array(constellationClusterMetaSchema).max(64),
    points: z.array(constellationTopologyPointSchema).max(2000),
    bridges: z.array(constellationBridgeSchema).max(120),
    syncBookDetails: z.boolean().optional(),
  })
  .strict();

export const saveClusterCoordinatesEntrySchema = z
  .object({
    bookId: safeIdSchema,
    x: z.number().finite(),
    y: z.number().finite(),
    z: z.number().finite().optional(),
    clusterId: z.number().int().min(-1).max(256),
    clusterName: z.string().max(200).optional(),
    clusterThesis: z.string().max(600).optional(),
  })
  .strict();

export const saveClusterCoordinatesInputSchema = z
  .object({
    libraryId: safeIdSchema,
    entries: z.array(saveClusterCoordinatesEntrySchema).min(1).max(2000),
  })
  .strict();

export type ConstellationNeighborSummary = z.infer<
  typeof constellationNeighborSummarySchema
>;
export type ConstellationTopologyPoint = z.infer<
  typeof constellationTopologyPointSchema
>;
export type ConstellationClusterMeta = z.infer<
  typeof constellationClusterMetaSchema
>;
export type ConstellationBridgeRecord = z.infer<
  typeof constellationBridgeSchema
>;
export type StoredConstellationTopologyDoc = z.infer<
  typeof storedConstellationTopologyDocSchema
>;
export type SaveConstellationTopologyInput = z.infer<
  typeof saveConstellationTopologyInputSchema
>;
export type SaveClusterCoordinatesEntry = z.infer<
  typeof saveClusterCoordinatesEntrySchema
>;
export type SaveClusterCoordinatesInput = z.infer<
  typeof saveClusterCoordinatesInputSchema
>;

/**
 * Computes a deterministic compact FNV-1a fingerprint over sorted book IDs
 * so warm constellation caches can detect library/shelf composition changes in O(N).
 */
export function computeConstellationBookIdsHash(
  bookIds: readonly string[],
): string {
  const sorted = Array.from(new Set(bookIds.filter(Boolean))).sort();
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (const id of sorted) {
    for (let i = 0; i < id.length; i++) {
      const code = id.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= code + i;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    h1 ^= 0x2c;
    h1 = Math.imul(h1, 0x01000193);
  }
  return `v1_${sorted.length}_${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}
