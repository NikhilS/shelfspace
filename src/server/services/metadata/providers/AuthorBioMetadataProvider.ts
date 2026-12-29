import {FieldValue} from 'firebase-admin/firestore';
import {z} from 'zod';
import {computeAuthorCanonicalKey} from '../../../../lib/authorNormalization';
import {
  type EnrichableBook,
  MetadataKey,
  type MetadataPersistenceContext,
  type MetadataPersistencePatch,
  type ProviderBookOutcome,
} from '../../../../types';
import {getAdminDb} from '../../firebaseAdmin';
import {bookDetailsDocConverter, bookDocConverter} from '../../book';
import {serverLogger} from '../../../logging/logger';
import {wikipediaProvider} from '../../catalog';
import {generateAuthorBiosBatch} from '../../gemini';
import {geminiLimiter, wikipediaThrottler} from '../../scheduler';
import {
  AbstractEnrichmentProvider,
  type EnrichmentProviderContext,
} from '../abstractEnrichmentProvider';

const authorBioOutputSchema: z.ZodType<string> = z
  .string()
  .trim()
  .min(1)
  .max(50000);

function normalizeAuthorLookupKey(rawAuthor?: string): string {
  return computeAuthorCanonicalKey(rawAuthor);
}

async function findExistingLibrarySiblingAuthorBio(
  libraryId: string | undefined,
  authorKey: string,
): Promise<string | null> {
  if (!libraryId || !authorKey) {
    return null;
  }
  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(libraryId);
    const snap = await libRef
      .collection('books')
      .where('authorKey', '==', authorKey)
      .orderBy('addedAt', 'desc')
      .limit(5)
      .select('id', 'title', 'author', 'authorKey', 'bookDetailsMetadata')
      .get();

    for (const docSnap of snap.docs) {
      const parsed = bookDocConverter.fromFirestore(
        docSnap.id,
        docSnap.data() || {},
        `/libraries/${libraryId}/books/${docSnap.id}`,
        {isPartialProjection: true},
      );
      if (!parsed.bookDetailsMetadata?.hasAuthorBio) {
        continue;
      }
      const detailSnap = await libRef
        .collection('bookDetails')
        .doc(docSnap.id)
        .get();
      if (!detailSnap.exists) {
        continue;
      }
      const detail = bookDetailsDocConverter.fromFirestore(
        docSnap.id,
        detailSnap.data() || {},
        `/libraries/${libraryId}/bookDetails/${docSnap.id}`,
      );
      if (typeof detail.authorBio === 'string' && detail.authorBio.trim()) {
        return detail.authorBio.trim();
      }
    }
  } catch {
    // Graceful fallback to external providers when index or mock is unavailable
  }
  return null;
}

export class AuthorBioMetadataProvider extends AbstractEnrichmentProvider<string> {
  readonly kind = 'authorBio' as const;
  readonly metadataKey = MetadataKey.AUTHOR_BIO;
  readonly label = 'Wikipedia + Gemini AI';
  readonly maxBatchSize = 15;
  readonly requiresAiPlan = false;
  override readonly supportsHybridAiFallback = true;
  readonly outputSchema = authorBioOutputSchema;
  readonly throttlers = [wikipediaThrottler, geminiLimiter];
  protected override readonly throttlerGateMode = 'any' as const;

  isSatisfied(book: EnrichableBook): boolean {
    const status = book.enrichmentStatus?.authorBio;
    return Boolean(
      (typeof book.authorBio === 'string' &&
        book.authorBio.trim().length > 0) ||
      book.bookDetailsMetadata?.hasAuthorBio ||
      status === 'completed' ||
      status === 'unsupported',
    );
  }

  applyToBook(
    book: EnrichableBook,
    outcome: ProviderBookOutcome<string>,
  ): EnrichableBook {
    if (outcome.status === 'enriched') {
      return {
        ...book,
        authorBio: outcome.value,
        bookDetailsMetadata: {
          ...(book.bookDetailsMetadata ?? {}),
          hasAuthorBio: true,
        },
        enrichmentStatus: {
          ...(book.enrichmentStatus ?? {}),
          authorBio: 'completed',
        },
      };
    }
    if (outcome.status === 'not_applicable') {
      return {
        ...book,
        enrichmentStatus: {
          ...(book.enrichmentStatus ?? {}),
          authorBio: 'unsupported',
        },
      };
    }
    return book;
  }

  protected async executeBatch(
    books: readonly EnrichableBook[],
    context: EnrichmentProviderContext,
  ): Promise<Map<string, ProviderBookOutcome<string>>> {
    const outcomes = new Map<string, ProviderBookOutcome<string>>();
    const priority = context.priority ?? 'BATCH';
    const inFlightByAuthor = new Map<string, Promise<string | null>>();
    const residualForAi: EnrichableBook[] = [];

    await Promise.all(
      books.map(async book => {
        if (context.signal?.aborted) {
          return;
        }
        const authorKey = normalizeAuthorLookupKey(book.author);
        if (!authorKey) {
          outcomes.set(book.id, {
            status: 'not_applicable',
            reason: 'unknown_author',
          });
          return;
        }

        let promise = inFlightByAuthor.get(authorKey);
        if (!promise) {
          promise = (async () => {
            const siblingBio = await findExistingLibrarySiblingAuthorBio(
              context.libraryId,
              authorKey,
            );
            if (siblingBio) {
              return siblingBio;
            }
            return await wikipediaProvider
              .fetchAuthorBio(book.author, {
                priority,
                tenantKey: context.tenantKey,
                signal: context.signal,
              })
              .catch(err => {
                if ((err as Error)?.name !== 'AbortError') {
                  serverLogger.error(
                    {err},
                    `AuthorBioMetadataProvider Wikipedia lookup failed for "${book.author}":`,
                  );
                }
                return null;
              });
          })();
          inFlightByAuthor.set(authorKey, promise);
        }

        const bio = await promise;
        if (typeof bio === 'string' && bio.trim()) {
          outcomes.set(book.id, {
            status: 'enriched',
            value: bio.trim(),
            source: 'Wikipedia',
          });
        } else {
          residualForAi.push(book);
        }
      }),
    );

    if (
      residualForAi.length > 0 &&
      !context.signal?.aborted &&
      this.canUseAi(context)
    ) {
      // Deduplicate AI requests by normalized author within the batch as well
      const representativeByAuthor = new Map<string, EnrichableBook>();
      const booksByAuthor = new Map<string, EnrichableBook[]>();
      for (const book of residualForAi) {
        const key = normalizeAuthorLookupKey(book.author);
        if (!representativeByAuthor.has(key)) {
          representativeByAuthor.set(key, book);
        }
        const list = booksByAuthor.get(key) ?? [];
        list.push(book);
        booksByAuthor.set(key, list);
      }

      try {
        const representatives = Array.from(representativeByAuthor.values());
        const aiBios = await generateAuthorBiosBatch(
          representatives.map(b => ({
            id: b.id,
            title: b.title,
            author: b.author,
          })),
          {
            priority,
            tenantKey: context.tenantKey,
            signal: context.signal,
          },
        );

        for (const [authorKey, rep] of representativeByAuthor.entries()) {
          const matchingBooks = booksByAuthor.get(authorKey) ?? [];
          const resolvedBio = aiBios?.[rep.id];
          for (const b of matchingBooks) {
            if (typeof resolvedBio === 'string' && resolvedBio.trim()) {
              outcomes.set(b.id, {
                status: 'enriched',
                value: resolvedBio.trim(),
                source: 'gemini_generative',
              });
            } else {
              outcomes.set(b.id, {
                status: 'unresolved',
                reason: 'no_author_bio_found',
              });
            }
          }
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          throw err;
        }
        serverLogger.warn(
          {err},
          'AuthorBioMetadataProvider Gemini fallback failed:',
        );
        for (const b of residualForAi) {
          if (!outcomes.has(b.id)) {
            outcomes.set(b.id, {
              status: 'unresolved',
              reason: 'ai_fallback_error',
            });
          }
        }
      }
    } else {
      for (const b of residualForAi) {
        outcomes.set(b.id, {
          status: 'unresolved',
          reason: this.canUseAi(context)
            ? 'no_author_bio_found'
            : 'wikipedia_only_unresolved',
        });
      }
    }

    return outcomes;
  }

  toPersistencePatch({
    book,
    value,
    existingStatus,
    existingDetailsMeta,
  }: MetadataPersistenceContext<string>): MetadataPersistencePatch {
    const nextDetailsMeta = {
      ...existingDetailsMeta,
      hasAuthorBio: true,
    };
    return {
      bookUpdate: {
        bookDetailsMetadata: nextDetailsMeta,
        enrichmentStatus: {
          ...existingStatus,
          authorBio: 'completed',
        },
      },
      detailsUpdate: {
        authorBio: value,
        updatedAt: FieldValue.serverTimestamp(),
      },
      resultPreview: {
        id: book.id,
        bookDetailsMetadata: nextDetailsMeta,
      },
    };
  }
}
