import {z} from 'zod';
import {libraryIdOrWildcardSchema} from './aip';
import {safeEmailSchema, safeIdSchema, safeImageUrlSchema} from './common';
import {canonicalEnrichmentTypeEnum} from './enrichmentJob';

/** Collaborator permission level on a library (`owner`, `editor`, or `viewer`). */
export const libraryAccessRoleEnum = z.enum(['owner', 'editor', 'viewer']);
export type LibraryAccessRole = z.infer<typeof libraryAccessRoleEnum>;

/** Collaborator invitation lifecycle state (`pending` until accepted, then `active`). */
export const collaboratorInviteStatusEnum = z.enum(['pending', 'active']);
export type CollaboratorInviteStatus = z.infer<
  typeof collaboratorInviteStatusEnum
>;

/** Stored per-collaborator invitation metadata on `/libraries/{libraryId}`. */
export const storedCollaboratorInviteSchema = z
  .object({
    status: collaboratorInviteStatusEnum,
    invitedAt: z.string().max(100),
    invitedBy: z.string().max(200).optional(),
    acceptedAt: z.string().max(100).optional(),
    uid: safeIdSchema.optional(),
  })
  .strict();

export type StoredCollaboratorInvite = z.infer<
  typeof storedCollaboratorInviteSchema
>;

/**
 * Library hero cover art styles. Every style is rendered once on the server into
 * static WebP renditions (see `src/server/services/library/hero-art`).
 */
export const LIBRARY_HERO_STYLES = [
  'cover_mosaic',
  'spectrum',
  'gallery_tilt',
  'spotlight',
  'duotone_press',
  'studio_poster',
  'ai_illustration',
] as const;

export const libraryHeroStyleEnum = z.enum(LIBRARY_HERO_STYLES);
export type LibraryHeroStyle = z.infer<typeof libraryHeroStyleEnum>;

export const HERO_RENDITION_KEYS = ['panorama', 'standard', 'compact'] as const;
export type HeroRenditionKey = (typeof HERO_RENDITION_KEYS)[number];

export const heroRenditionsSchema = z
  .object({
    panorama: safeImageUrlSchema,
    standard: safeImageUrlSchema,
    compact: safeImageUrlSchema,
  })
  .strict();

export type HeroRenditions = z.infer<typeof heroRenditionsSchema>;

export const heroPlaceholderSchema = z
  .object({
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    lqip: z
      .string()
      .max(4000)
      .regex(/^data:image\/webp;base64,[A-Za-z0-9+/=]+$/),
  })
  .strict();

export type HeroPlaceholder = z.infer<typeof heroPlaceholderSchema>;

export const heroFeaturedBookSchema = z
  .object({
    bookId: safeIdSchema,
    title: z.string().trim().min(1).max(300),
    author: z.string().trim().max(200).optional(),
    coverUrl: safeImageUrlSchema,
  })
  .strict();

export type HeroFeaturedBook = z.infer<typeof heroFeaturedBookSchema>;

export const heroCompositionSchema = z
  .object({
    genres: z.array(z.string().trim().max(120)).max(8),
    regions: z.array(z.string().trim().max(60)).max(8),
  })
  .strict();

export type HeroComposition = z.infer<typeof heroCompositionSchema>;

/** Persisted static full-bleed hero artwork metadata on a library document. */
export const libraryHeroConfigSchema = z
  .object({
    style: libraryHeroStyleEnum,
    seed: z.number().int().min(0).max(2147483647),
    source: z.enum(['rendered', 'bundled']),
    bundledIndex: z.number().int().min(0).max(31).optional(),
    renderId: safeIdSchema.optional(),
    renditions: heroRenditionsSchema.optional(),
    placeholder: heroPlaceholderSchema.optional(),
    featured: z.array(heroFeaturedBookSchema).max(48),
    composition: heroCompositionSchema.optional(),
    renderedBookCount: z.number().int().min(0).optional(),
    renderedAt: z.string().max(100).optional(),
  })
  .strict();

export type LibraryHeroConfig = z.infer<typeof libraryHeroConfigSchema>;

/** Input schema for `library.renderHero` mutations. */
export const libraryRenderHeroSchema = z.object({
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
    collaboratorInvites: z
      .record(z.string(), storedCollaboratorInviteSchema)
      .optional(),
    collaboratorEmails: z.array(z.string().max(254)).max(200).optional(),
    activeJobId: safeIdSchema.nullable().optional(),
    heroConfig: libraryHeroConfigSchema.nullable().optional(),
    heroRenderLeaseUntilMs: z.number().int().nonnegative().optional(),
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
    kind: z.enum(['book', 'author']).optional(),
    bookIds: z.array(safeIdSchema).min(2).max(100).optional(),
    authorVariants: z
      .array(z.string().trim().min(1).max(300))
      .min(2)
      .max(30)
      .optional(),
    createdAt: z.string().max(100).optional(),
  })
  .strict();

export type StoredAllowedDuplicateDoc = z.infer<
  typeof storedAllowedDuplicateDocSchema
>;

/** Scope filter for listing owned, active shared, pending invitations, or all (admin) libraries. */
export const libraryScopeSchema = z.enum([
  'owned',
  'shared',
  'pending_invites',
  'all',
]);
export type LibraryScope = z.infer<typeof libraryScopeSchema>;

/** Input schema for `library.list` queries. */
export const libraryListSchema = z
  .object({
    scopes: z
      .array(libraryScopeSchema)
      .max(4)
      .optional()
      .default(['owned', 'shared']),
  })
  .optional()
  .default({scopes: ['owned', 'shared']});

/** Input schema for `libraries.update` mutations (AIP-134 with optional `updateMask`). */
export const libraryUpdateSchema = z
  .object({
    libraryId: safeIdSchema,
    name: z.string().trim().min(1).max(120).optional(),
    heroConfig: libraryHeroConfigSchema.nullable().optional(),
    updateMask: z
      .array(z.enum(['name', 'heroConfig']))
      .min(1)
      .max(2)
      .optional(),
  })
  .strict();

export type LibraryUpdateInput = z.infer<typeof libraryUpdateSchema>;

/** Input schema for `collaborators.list` (supports AIP-159 `libraryId: '-'` cross-library known collaborators). */
export const collaboratorListSchema = z
  .object({
    libraryId: libraryIdOrWildcardSchema,
    excludeLibraryId: safeIdSchema.optional(),
  })
  .strict();

export const collaboratorUpsertSchema = z
  .object({
    libraryId: safeIdSchema,
    email: safeEmailSchema,
    role: z.enum(['editor', 'viewer']),
  })
  .strict();

export const collaboratorDeleteSchema = z
  .object({
    libraryId: safeIdSchema,
    email: z.union([safeEmailSchema, z.literal('me')]).optional(),
  })
  .strict();

/** Input schema for `libraries.resetMetadata` mutations. */
export const libraryResetMetadataSchema = z
  .object({
    libraryId: safeIdSchema,
    metadataType: canonicalEnrichmentTypeEnum,
  })
  .strict();

/** Input schema for `libraries.uploadMedia` mutations. */
export const libraryUploadMediaSchema = z
  .object({
    libraryId: safeIdSchema,
    path: z
      .string()
      .trim()
      .min(1, 'path is required')
      .max(300, 'path exceeds maximum length')
      .refine(
        val =>
          !val.includes('..') && !val.includes('//') && !val.includes('\\'),
        'Invalid storage path',
      ),
    base64Data: z
      .string()
      .min(1, 'base64Data is required')
      .max(10 * 1024 * 1024, 'Image payload exceeds maximum allowed size'),
  })
  .strict();

export const libraryUploadImageSchema = libraryUploadMediaSchema;
