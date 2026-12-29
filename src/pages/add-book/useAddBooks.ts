import {useState} from 'react';
import {
  type BookDetails,
  type StageBookInputItem,
  type TrackedShelfStatus,
} from '../../types';
import {toast} from 'sonner';
import {
  triggerHaptics,
  normalizeBookDetails,
  toTitleCase,
} from '../../lib/utils';
import {uploadBase64Image} from '../../lib/storage';
import {trpc, trpcVanilla} from '../../lib/trpc';
import {
  applyOptimisticReadingStatusPatch,
  commitBookUpsertDelta,
  commitReadingStatusDelta,
  setLibraryPendingStagedCountInCaches,
} from '../../lib/reading-status-cache';
import {useAuth} from '../../stores/authStore';
import {enrichmentLiveStore} from '../../stores/enrichmentLiveStore';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';

const MAX_CONCURRENT_IMAGE_UPLOADS = 3;

function generateBookId(index: number): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  }
  return `book_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 8)}`;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = Array.from<R>({length: items.length});
  let nextIndex = 0;

  const runLane = async () => {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      results[current] = await worker(items[current], current);
    }
  };

  const lanes = Array.from({length: Math.min(concurrency, items.length)}, () =>
    runLane(),
  );
  await Promise.all(lanes);
  return results;
}

export type AddBookDestination = 'shelf' | 'staging';

export interface UseAddBooksOptions {
  mode?: 'library' | 'reading';
  initialStatus?: TrackedShelfStatus | 'unset';
  destination?: AddBookDestination;
  sourceLabel?: string;
  onOpenStagingQueue?: () => void;
}

export function useAddBooks(libraryId?: string, options?: UseAddBooksOptions) {
  const {user} = useAuth();
  const isOnline = useOnlineStatus();
  const utils = trpc.useUtils();
  const [isAddingAll, setIsAddingAll] = useState(false);

  const isReadingMode =
    options?.mode === 'reading' ||
    !libraryId ||
    libraryId.startsWith('virtual_');
  const isStagingDestination =
    !isReadingMode && options?.destination === 'staging';
  const effectiveLibraryId =
    libraryId || (user?.uid ? `virtual_${user.uid}` : undefined);

  const addBooks = async (booksToAdd: BookDetails[]) => {
    if (!user?.uid || !effectiveLibraryId || booksToAdd.length === 0) {
      return [];
    }

    if (!isOnline) {
      toast.error(
        "You're offline. Reconnect to the internet to add books to your shelf.",
      );
      return [];
    }

    const ownershipStatus: 'owned' | 'unowned' = isReadingMode
      ? 'unowned'
      : 'owned';
    const targetStatus: TrackedShelfStatus | 'unset' =
      options?.initialStatus ?? (isReadingMode ? 'want_to_read' : 'unset');

    setIsAddingAll(true);
    try {
      const validBooksToAdd = booksToAdd.map(b => normalizeBookDetails(b));

      // Upload any base64 camera photos with bounded concurrency before sending to server
      const preparedOperations = await mapWithConcurrency(
        validBooksToAdd,
        MAX_CONCURRENT_IMAGE_UPLOADS,
        async (book, idx) => {
          const bookId = generateBookId(idx);
          let finalCoverUrl = book.coverUrl?.trim() || '';
          let finalCoverUrlRaw =
            (
              book as BookDetails & {coverUrlRaw?: string}
            ).coverUrlRaw?.trim() || undefined;

          if (finalCoverUrl.startsWith('//')) {
            finalCoverUrl = `https:${finalCoverUrl}`;
          }
          if (finalCoverUrlRaw?.startsWith('//')) {
            finalCoverUrlRaw = `https:${finalCoverUrlRaw}`;
          }

          if (finalCoverUrl && finalCoverUrl.startsWith('data:image/')) {
            try {
              const path = `libraries/${effectiveLibraryId}/covers/${bookId}.jpg`;
              finalCoverUrl = await uploadBase64Image(finalCoverUrl, path);
            } catch (e) {
              console.error('Failed to upload base64 cover image', e);
              if (finalCoverUrl.length > 2048) {
                finalCoverUrl = '';
              }
            }
          }

          if (finalCoverUrlRaw && finalCoverUrlRaw.startsWith('data:image/')) {
            try {
              const rawPath = `libraries/${effectiveLibraryId}/covers/${bookId}_raw.jpg`;
              finalCoverUrlRaw = await uploadBase64Image(
                finalCoverUrlRaw,
                rawPath,
              );
            } catch (e) {
              console.error('Failed to upload raw base64 cover image', e);
              if (finalCoverUrlRaw.length > 2048) {
                finalCoverUrlRaw = undefined;
              }
            }
          }

          if (finalCoverUrl.length > 2048) {
            finalCoverUrl = '';
          }
          if (finalCoverUrlRaw && finalCoverUrlRaw.length > 2048) {
            finalCoverUrlRaw = undefined;
          }

          let finalSpineImageUrl = book.spineImageUrl?.trim() || undefined;
          if (finalSpineImageUrl?.startsWith('//')) {
            finalSpineImageUrl = `https:${finalSpineImageUrl}`;
          }
          if (finalSpineImageUrl) {
            const isCompactDataUri =
              finalSpineImageUrl.startsWith('data:image/') &&
              finalSpineImageUrl.length <= 40_000;
            const isRemoteUrl =
              (finalSpineImageUrl.startsWith('https://') ||
                finalSpineImageUrl.startsWith('http://')) &&
              finalSpineImageUrl.length <= 2048;
            if (!isCompactDataUri && !isRemoteUrl) {
              finalSpineImageUrl = undefined;
            }
          }

          const validPageCount =
            typeof book.pageCount === 'number' &&
            Number.isInteger(book.pageCount) &&
            book.pageCount >= 1 &&
            book.pageCount <= 50_000
              ? book.pageCount
              : undefined;

          const format: 'digital' | 'physical' =
            book.format === 'digital' ? 'digital' : 'physical';

          const bookData = {
            title: (book.title?.trim() || 'Unknown Title').slice(0, 500),
            author: (book.author?.trim() || 'Unknown Author').slice(0, 500),
            isbn: (book.isbn?.trim() || '').slice(0, 64),
            coverUrl: finalCoverUrl,
            ...(finalCoverUrlRaw !== undefined
              ? {coverUrlRaw: finalCoverUrlRaw}
              : {}),
            ...(finalSpineImageUrl !== undefined
              ? {spineImageUrl: finalSpineImageUrl}
              : {}),
            ...(validPageCount !== undefined
              ? {pageCount: validPageCount}
              : {}),
            publishedDate: (book.publishedDate?.trim() || '').slice(0, 100),
            ...(book.primaryGenre
              ? {primaryGenre: book.primaryGenre.trim().slice(0, 200)}
              : {}),
            subgenres: Array.isArray(book.subgenres)
              ? book.subgenres
                  .map(s => String(s).trim().slice(0, 200))
                  .filter(Boolean)
                  .slice(0, 50)
              : [],
            isCustomPrimary: Boolean(book.isCustomPrimary),
            series: book.series ? book.series.trim().slice(0, 300) : '',
            synopsis: book.synopsis ? book.synopsis.slice(0, 50000) : '',
            authorBio: book.authorBio ? book.authorBio.slice(0, 50000) : '',
            format,
            ownershipStatus,
            ...(targetStatus !== 'unset' ? {readingStatus: targetStatus} : {}),
            ...(targetStatus === 'finished'
              ? {readMarker: 'bulk' as const}
              : {}),
            ...(book.fieldSources && Object.keys(book.fieldSources).length > 0
              ? {fieldSources: book.fieldSources}
              : {}),
          };

          return {
            type: 'create' as const,
            bookId,
            data: bookData,
          };
        },
      );

      if (isStagingDestination) {
        const cleanNote = options?.sourceLabel?.trim() || undefined;
        const stageItems: StageBookInputItem[] = preparedOperations.map(op => ({
          title: op.data.title,
          author: op.data.author,
          ...(op.data.isbn ? {isbn: op.data.isbn} : {}),
          ...(op.data.coverUrl ? {coverUrl: op.data.coverUrl} : {}),
          ...(op.data.coverUrlRaw ? {coverUrlRaw: op.data.coverUrlRaw} : {}),
          ...(op.data.spineImageUrl
            ? {spineImageUrl: op.data.spineImageUrl}
            : {}),
          ...(op.data.pageCount !== undefined
            ? {pageCount: op.data.pageCount}
            : {}),
          ...(op.data.publishedDate
            ? {publishedDate: op.data.publishedDate}
            : {}),
          ...(op.data.primaryGenre ? {primaryGenre: op.data.primaryGenre} : {}),
          ...(op.data.subgenres.length > 0
            ? {subgenres: op.data.subgenres}
            : {}),
          ...(op.data.isCustomPrimary ? {isCustomPrimary: true} : {}),
          ...(op.data.series ? {series: op.data.series} : {}),
          ...(op.data.synopsis ? {synopsis: op.data.synopsis} : {}),
          ...(op.data.authorBio ? {authorBio: op.data.authorBio} : {}),
          format: op.data.format,
          ...(op.data.readingStatus
            ? {targetReadingStatus: op.data.readingStatus}
            : {}),
          ...(op.data.fieldSources ? {fieldSources: op.data.fieldSources} : {}),
        }));

        const stageRes = await trpcVanilla.staging.stageBooks.mutate({
          libraryId: effectiveLibraryId,
          books: stageItems,
          source: 'ui',
          ...(cleanNote ? {sourceLabel: cleanNote} : {}),
          autoEnrich: true,
        });

        setLibraryPendingStagedCountInCaches(
          utils,
          effectiveLibraryId,
          stageRes.pendingStagedCount,
        );
        void utils.staging?.list?.invalidate?.({libraryId: effectiveLibraryId});

        triggerHaptics(20);
        const toastMsg =
          validBooksToAdd.length === 1
            ? `Staged "${validBooksToAdd[0].title}" for review!`
            : `Staged ${validBooksToAdd.length} books for review!`;
        if (options?.onOpenStagingQueue) {
          toast.success(toastMsg, {
            action: {
              label: 'Review Queue',
              onClick: options.onOpenStagingQueue,
            },
          });
        } else {
          toast.success(toastMsg);
        }

        return validBooksToAdd;
      }

      // Single-pass server ingestion + server-side fast-tier catalog & metadata hydration
      const batchRes = await trpcVanilla.book.batchUpsert.mutate({
        libraryId: effectiveLibraryId,
        operations: preparedOperations,
        enrichOnCreate: true,
      });

      const createdById = new Map(
        (batchRes.createdBooks ?? []).map(b => [b.id, b]),
      );
      const nowIso = new Date().toISOString();
      for (const op of preparedOperations) {
        const hydrated = createdById.get(op.bookId);
        commitBookUpsertDelta(utils, {
          libraryId: effectiveLibraryId,
          book: {
            ...(hydrated ?? {}),
            id: op.bookId,
            libraryId: effectiveLibraryId,
            title: hydrated?.title ?? op.data.title,
            author: hydrated?.author ?? op.data.author,
            isbn: hydrated?.isbn ?? (op.data.isbn || undefined),
            coverUrl: hydrated?.coverUrl ?? (op.data.coverUrl || undefined),
            coverUrlRaw: hydrated?.coverUrlRaw ?? op.data.coverUrlRaw,
            spineImageUrl: hydrated?.spineImageUrl ?? op.data.spineImageUrl,
            pageCount: hydrated?.pageCount ?? op.data.pageCount,
            publishedDate:
              hydrated?.publishedDate ?? (op.data.publishedDate || undefined),
            primaryGenre: hydrated?.primaryGenre ?? op.data.primaryGenre,
            subgenres: hydrated?.subgenres ?? op.data.subgenres,
            isCustomPrimary:
              hydrated?.isCustomPrimary ?? op.data.isCustomPrimary,
            series: hydrated?.series ?? (op.data.series || undefined),
            synopsis: hydrated?.synopsis ?? (op.data.synopsis || undefined),
            authorBio: hydrated?.authorBio ?? (op.data.authorBio || undefined),
            format: hydrated?.format ?? op.data.format,
            ownershipStatus:
              hydrated?.ownershipStatus ?? op.data.ownershipStatus,
            readingStatus: op.data.readingStatus ?? 'unset',
            ...(op.data.readingStatus === 'finished'
              ? {readMarker: 'bulk' as const, finishedAt: null}
              : {}),
            addedAt:
              typeof hydrated?.addedAt === 'string' ? hydrated.addedAt : nowIso,
            updatedAt: nowIso,
          },
          bookCountDelta: 1,
        });
      }

      if (!isReadingMode && effectiveLibraryId && batchRes.enrichmentJob) {
        enrichmentLiveStore.notifyServerStartedJob(
          effectiveLibraryId,
          batchRes.enrichmentJob,
        );
      }

      triggerHaptics(20);
      const destinationLabel = isReadingMode ? 'reading list' : 'library';
      if (validBooksToAdd.length === 1) {
        const addedTitle =
          batchRes.createdBooks?.[0]?.title || validBooksToAdd[0].title;
        toast.success(`Added "${addedTitle}" to ${destinationLabel}!`);
      } else {
        toast.success(
          `Added ${validBooksToAdd.length} books to ${destinationLabel}!`,
        );
      }

      return validBooksToAdd;
    } catch (err) {
      console.error('Failed to add books:', err);
      triggerHaptics([50, 100, 50]);
      toast.error(
        isReadingMode
          ? 'Failed to save books to reading list.'
          : isStagingDestination
            ? 'Failed to stage books for review.'
            : 'Failed to save books to library.',
      );
      throw err;
    } finally {
      setIsAddingAll(false);
    }
  };

  const trackExistingBook = async (match: {
    libraryId: string;
    bookId: string;
    title: string;
  }) => {
    if (!isOnline) {
      toast.error(
        "You're offline. Reconnect to the internet to update your reading list.",
      );
      return;
    }

    const rawStatus = options?.initialStatus;
    const effectiveStatus: TrackedShelfStatus =
      !rawStatus || rawStatus === 'unset' ? 'want_to_read' : rawStatus;

    const rollback = applyOptimisticReadingStatusPatch(utils, {
      libraryId: match.libraryId,
      bookId: match.bookId,
      status: effectiveStatus,
      bookHint: {title: match.title},
    });

    try {
      const response = await trpcVanilla.readingTracker.trackBook.mutate({
        source: 'library',
        libraryId: match.libraryId,
        bookId: match.bookId,
        status: effectiveStatus,
      });

      if (response?.book?.id && response.book.title) {
        commitBookUpsertDelta(utils, {
          libraryId: match.libraryId,
          book: {
            ...response.book,
            readingStatus: response.status ?? effectiveStatus,
          },
          libraryName: response.book.libraryName,
        });
      } else {
        commitReadingStatusDelta(utils, {
          libraryId: match.libraryId,
          bookId: match.bookId,
          status: response?.status ?? effectiveStatus,
          rating: response?.rating,
          bookHint: {title: match.title},
        });
      }

      triggerHaptics(18);
      toast.success(
        `Tracked "${toTitleCase(match.title)}" on your reading list!`,
      );
    } catch (err) {
      rollback();
      console.error('Failed to track existing library book:', err);
      toast.error('Failed to update reading status.');
      throw err;
    }
  };

  return {
    addBooks,
    trackExistingBook,
    isAddingAll,
  };
}
