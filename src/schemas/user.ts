import {z} from 'zod';
import {safeIdSchema, safeUrlSchema} from './common';

export const USER_EDITABLE_FIELD_NAMES = [
  'displayName',
  'photoURL',
  'completeOnboarding',
] as const;

export const userEditableFieldEnum = z.enum(USER_EDITABLE_FIELD_NAMES);

export const updateMeInputSchema = z
  .object({
    displayName: z.string().trim().max(120).optional(),
    photoURL: safeUrlSchema.optional(),
    completeOnboarding: z.boolean().optional(),
    updateMask: z.array(userEditableFieldEnum).min(1).max(3).optional(),
  })
  .strict()
  .optional();

export type UpdateMeInput = z.infer<typeof updateMeInputSchema>;

/** Persisted dismissed recommendation entry stored on `/users/{uid}`. */
export const dismissedRecommendationEntrySchema = z
  .object({
    key: z.string().trim().min(1).max(320),
    title: z.string().trim().max(300).optional(),
    isbn: z.string().trim().max(64).optional(),
    dismissedAt: z.string().max(100),
  })
  .strict();

export type DismissedRecommendationEntry = z.infer<
  typeof dismissedRecommendationEntrySchema
>;

/** Stored Firestore document schema for `/users/{userId}`. */
export const storedUserProfileDocSchema = z
  .object({
    uid: safeIdSchema,
    email: z.string().max(254).optional(),
    displayName: z.string().max(120).optional(),
    photoURL: safeUrlSchema.optional(),
    dismissedRecommendations: z
      .array(dismissedRecommendationEntrySchema)
      .max(150)
      .optional(),
    onboardingCompletedAt: z.string().max(100).nullable().optional(),
    createdAt: z.string().max(100).optional(),
    updatedAt: z.string().max(100).optional(),
  })
  .strict();

export type StoredUserProfileDoc = z.infer<typeof storedUserProfileDocSchema>;
export type UserProfile = StoredUserProfileDoc;
