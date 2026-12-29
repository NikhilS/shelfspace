import {z} from 'zod';
import {
  computeUsernameReservationKey,
  normalizeUsernameDisplay,
  validateUsername,
} from '../lib/username';
import {safeIdSchema, safeUrlSchema} from './common';

export const USER_EDITABLE_FIELD_NAMES = [
  'displayName',
  'photoURL',
  'completeOnboarding',
] as const;

export const userEditableFieldEnum = z.enum(USER_EDITABLE_FIELD_NAMES);

/**
 * Canonical Unicode username (NFKC lowercase, preserving accents and non-Latin scripts).
 */
export const usernameSchema = z
  .string()
  .trim()
  .min(1, 'Username is required')
  .max(64, 'Username exceeds maximum length')
  .superRefine((val, ctx) => {
    const result = validateUsername(val);
    if (!result.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: result.message,
      });
    }
  })
  .transform(val => normalizeUsernameDisplay(val));

/**
 * Accent-folded canonical reservation key used as the `/usernames/{usernameKey}` doc ID.
 */
export const usernameKeySchema = z
  .string()
  .trim()
  .min(1, 'Username reservation key is required')
  .max(64, 'Username reservation key exceeds maximum length')
  .superRefine((val, ctx) => {
    const result = validateUsername(val);
    if (!result.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: result.message,
      });
      return;
    }
    if (val !== result.usernameKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Username reservation key must be accent-folded and lowercase',
      });
    }
  })
  .transform(val => computeUsernameReservationKey(val));

export const checkUsernameAvailabilityInputSchema = z
  .object({
    username: z.string().trim().min(1).max(64),
  })
  .strict();

export const claimUsernameInputSchema = z
  .object({
    username: usernameSchema,
  })
  .strict();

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

/** Stored Firestore document schema for `/usernames/{usernameKey}`. */
export const storedUsernameDocSchema = z
  .object({
    usernameKey: usernameKeySchema,
    username: usernameSchema,
    uid: safeIdSchema,
    claimedAt: z.string().max(100),
  })
  .strict();

export type StoredUsernameDoc = z.infer<typeof storedUsernameDocSchema>;

/** Stored Firestore document schema for `/users/{userId}`. */
export const storedUserProfileDocSchema = z
  .object({
    uid: safeIdSchema,
    email: z.string().max(254).optional(),
    displayName: z.string().max(120).optional(),
    photoURL: safeUrlSchema.optional(),
    username: usernameSchema.optional(),
    usernameKey: usernameKeySchema.optional(),
    usernameClaimedAt: z.string().max(100).optional(),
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
