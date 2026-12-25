import {z} from 'zod';

export const pickOfTheDayEntrySchema = z
  .object({
    title: z.string().min(1).max(500),
    author: z.string().min(1).max(500),
    reason: z.string().min(1).max(2000),
  })
  .strict();

/**
 * Stored Firestore document schema for `/users/{userId}/computed/pickOfTheDay`.
 * Caches daily Gemini curated recommendations keyed by UTC date + library fingerprint.
 */
export const storedPickOfTheDayCacheDocSchema = z
  .object({
    dateKey: z.string().min(8).max(32),
    booksFingerprint: z.string().min(1).max(128),
    picks: z.array(pickOfTheDayEntrySchema).max(20),
    updatedAt: z.string().max(100),
  })
  .strict();

export type PickOfTheDayEntry = z.infer<typeof pickOfTheDayEntrySchema>;
export type StoredPickOfTheDayCacheDoc = z.infer<
  typeof storedPickOfTheDayCacheDocSchema
>;
