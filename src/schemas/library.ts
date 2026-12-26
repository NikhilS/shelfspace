import {z} from 'zod';
import {safeIdSchema, safeImageUrlSchema} from './common';
import {canonicalEnrichmentTypeEnum} from './enrichmentJob';

/** Collaborator permission level on a library (`owner`, `editor`, or `viewer`). */
export const libraryAccessRoleEnum = z.enum(['owner', 'editor', 'viewer']);
export type LibraryAccessRole = z.infer<typeof libraryAccessRoleEnum>;

/** Supported hero showcase presentation styles for a library header and card. */
export const LIBRARY_HERO_STYLES = [
  'collector_spines',
  'cover_mosaic',
  'archival_illustration',
  'vitsoe_rail',
  'studio_knolling',
  'ideal_stacks',
  'exhibition_plinth',
  'swiss_grid',
  'ai_illustration',
] as const;

export const libraryHeroStyleEnum = z.enum(LIBRARY_HERO_STYLES);
export type LibraryHeroStyle = z.infer<typeof libraryHeroStyleEnum>;

/** Verified book cover/spine item curated into a library's hero artwork strip. */
export const heroShowcaseItemSchema = z
  .object({
    bookId: safeIdSchema,
    title: z.string().trim().min(1).max(300),
    author: z.string().trim().max(200).optional(),
    publishedDate: z.string().max(40).optional(),
    coverUrl: safeImageUrlSchema,
    spineImageUrl: safeImageUrlSchema.optional(),
    pageCount: z.number().int().min(1).max(50000).optional(),
    accentHex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    clusterId: z.number().int().min(0).max(200).optional(),
  })
  .strict();

export type HeroShowcaseItem = z.infer<typeof heroShowcaseItemSchema>;

/** Persisted hero showcase style, seed, and curated cover items on a library document. */
export const libraryHeroConfigSchema = z
  .object({
    style: libraryHeroStyleEnum,
    items: z.array(heroShowcaseItemSchema).max(48),
    totalClusters: z.number().int().min(0).max(200).optional(),
    seed: z.number().int().min(0).max(2147483647),
    updatedAt: z.string().max(100).optional(),
  })
  .strict();

export type LibraryHeroConfig = z.infer<typeof libraryHeroConfigSchema>;

/** Input schema for `library.curateHero` mutations. */
export const libraryCurateHeroSchema = z.object({
  libraryId: safeIdSchema,
  style: libraryHeroStyleEnum.optional(),
  reshuffle: z.boolean().optional(),
});

/** Stored Firestore document schema for `/libraries/{libraryId}`. */
export const storedLibraryDocSchema = z
  .object({
    id: safeIdSchema.optional(),
    name: z.string().max(200),
    ownerId: safeIdSchema,
    ownerName: z.string().max(200).optional(),
    access: z.record(z.string(), libraryAccessRoleEnum).optional(),
    collaboratorEmails: z.array(z.string().max(254)).max(200).optional(),
    activeJobId: safeIdSchema.nullable().optional(),
    heroImageUrl: safeImageUrlSchema.nullable().optional(),
    heroConfig: libraryHeroConfigSchema.nullable().optional(),
    bookCount: z.number().int().min(0).optional(),
    pendingStagedCount: z.number().int().min(0).optional(),
    isVirtual: z.boolean().optional(),
    createdAt: z.string().max(100).optional(),
    updatedAt: z.string().max(100).optional(),
  })
  .strict();

export type StoredLibraryDoc = z.infer<typeof storedLibraryDocSchema>;

/** Stored Firestore document schema for `/libraries/{libraryId}/allowedDuplicates/{groupId}`. */
export const storedAllowedDuplicateDocSchema = z
  .object({
    id: safeIdSchema.optional(),
    bookIds: z.array(safeIdSchema).min(2).max(100),
    createdAt: z.string().max(100).optional(),
  })
  .strict();

export type StoredAllowedDuplicateDoc = z.infer<
  typeof storedAllowedDuplicateDocSchema
>;

/** Scope filter for listing owned, shared, or all (admin) libraries. */
export const libraryScopeSchema = z.enum(['owned', 'shared', 'all']);
export type LibraryScope = z.infer<typeof libraryScopeSchema>;

/** Input schema for `library.list` queries. */
export const libraryListSchema = z
  .object({
    scopes: z
      .array(libraryScopeSchema)
      .max(3)
      .optional()
      .default(['owned', 'shared']),
  })
  .optional()
  .default({scopes: ['owned', 'shared']});

/** Input schema for `library.resetMetadata` mutations. */
export const libraryResetMetadataSchema = z.object({
  libraryId: safeIdSchema,
  metadataType: canonicalEnrichmentTypeEnum,
});

/** Input schema for `library.uploadImage` mutations. */
export const libraryUploadImageSchema = z.object({
  libraryId: safeIdSchema,
  path: z
    .string()
    .trim()
    .min(1, 'path is required')
    .max(300, 'path exceeds maximum length')
    .refine(
      val => !val.includes('..') && !val.includes('//') && !val.includes('\\'),
      'Invalid storage path',
    ),
  base64Data: z
    .string()
    .min(1, 'base64Data is required')
    .max(10 * 1024 * 1024, 'Image payload exceeds maximum allowed size'),
});
