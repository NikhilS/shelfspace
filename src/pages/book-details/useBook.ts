import {useState, useEffect, useMemo, useCallback} from 'react';
import {uploadBase64Image} from '../../lib/storage';
import type {BookEditableFields} from '../../schemas/book';
import type {Book, BookDetailsPayload, FirestoreDate} from '../../types';
import {useAuth} from '../../stores/authStore';
import {useMutation} from '@tanstack/react-query';
import {deleteBookAtomic} from '../../lib/bookActions';
import {trpc, trpcVanilla} from '../../lib/trpc';
import {
  applyOptimisticBookEditPatch,
  applyOptimisticReadingStatusPatch,
  commitBookDeleteDelta,
  commitBookUpsertDelta,
  removeBookFromReadingCaches,
} from '../../lib/reading-status-cache';
import {
  mutateBookReviewOfflineAware,
  mutateReadingProgressOfflineAware,
} from '../../lib/offline-outbox';
import {useCoverTransitionStore} from '../../stores/coverTransitionStore';
import {
  selectBookWithOverlay,
  useEntityCacheStore,
} from '../../stores/entityCacheStore';

export type {Book, BookDetailsPayload, FirestoreDate};

export interface Review {
  id: string;
  userId: string;
  userName: string;
  rating: number;
  text: string;
  createdAt: FirestoreDate | string;
}

type FullBookRecord = Omit<Book, keyof BookDetailsPayload> &
  Omit<BookDetailsPayload, 'updatedAt'> & {updatedAt?: FirestoreDate};

export type OptimisticBookPatch = Partial<FullBookRecord>;

type SerializedFirestoreDate =
  string | number | {seconds?: number; nanoseconds?: number};

function serializeFirestoreDateForWire(
  value: FirestoreDate | undefined,
): SerializedFirestoreDate | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value.toDate === 'function') {
    return value.toDate().toISOString();
  }
  return {
    ...(value.seconds !== undefined ? {seconds: value.seconds} : {}),
    ...(value.nanoseconds !== undefined
      ? {nanoseconds: value.nanoseconds}
      : {}),
  };
}

const EDITABLE_BOOK_KEYS: ReadonlyArray<keyof BookEditableFields> = [
  'title',
  'author',
  'isbn',
  'coverUrl',
  'coverUrlRaw',
  'spineImageUrl',
  'pageCount',
  'publishedDate',
  'primaryGenre',
  'subgenres',
  'isCustomPrimary',
  'series',
  'format',
  'ownershipStatus',
  'synopsis',
  'authorBio',
  'geoMetadata',
  'temporalMetadata',
  'coverCandidates',
  'sources',
  'fieldSources',
  'skippedProviders',
];

function pickEditableBookFields(source: Partial<Book>): BookEditableFields {
  const editable: Record<string, unknown> = {};
  const record = source as Record<string, unknown>;
  for (const key of EDITABLE_BOOK_KEYS) {
    if (record[key] !== undefined) {
      editable[key] = record[key];
    }
  }
  return editable;
}

function extractBookList(cachedData: unknown): FullBookRecord[] | undefined {
  if (Array.isArray(cachedData)) {
    return cachedData as FullBookRecord[];
  }
  if (cachedData && typeof cachedData === 'object') {
    if (Array.isArray((cachedData as {books?: unknown}).books)) {
      return (cachedData as {books: FullBookRecord[]}).books;
    }
    if (Array.isArray((cachedData as {items?: unknown}).items)) {
      return (cachedData as {items: FullBookRecord[]}).items;
    }
  }
  return undefined;
}

export function useBook(
  libraryId: string | undefined,
  bookId: string | undefined,
  passedCanEdit?: boolean,
  isLive = true,
) {
  const {user, isOptimisticShell = false} = useAuth() ?? {};
  const canFetchLive = Boolean(isLive && !isOptimisticShell);
  const utils = trpc.useUtils();
  const [canEditLocal, setCanEditLocal] = useState(false);

  const canEdit = passedCanEdit !== undefined ? passedCanEdit : canEditLocal;

  // 1. Library query for permissions
  const libraryQuery = trpc.libraries.get.useQuery(
    {libraryId: libraryId || ''},
    {
      enabled: Boolean(
        passedCanEdit === undefined && libraryId && user && canFetchLive,
      ),
      staleTime: 1000 * 60 * 5,
    },
  );

  useEffect(() => {
    if (passedCanEdit !== undefined) {
      return;
    }
    if (!libraryQuery.data || !user) {
      return;
    }

    const data = libraryQuery.data as Record<string, unknown>;
    const isOwner =
      data.callerRole === 'owner' ||
      data.callerRole === 'admin' ||
      data.ownerId === user.uid;
    const isEditor = data.callerRole === 'editor' || data.canEdit === true;
    setCanEditLocal(isOwner || isEditor);
  }, [libraryQuery.data, user, passedCanEdit]);

  // 2. Book query via tRPC (Single source of truth for book & heavy details)
  const resolveCachedBook = useCallback((): FullBookRecord | undefined => {
    if (!libraryId || !bookId) {
      return undefined;
    }
    const cachedDetail = utils.books?.get?.getData?.({
      libraryId,
      bookId,
    }) as FullBookRecord | undefined;
    const fromEntityStore = selectBookWithOverlay(
      useEntityCacheStore.getState(),
      libraryId,
      bookId,
    ) as FullBookRecord | undefined;
    if (cachedDetail) {
      if (!fromEntityStore) {
        return cachedDetail;
      }
      return {
        ...cachedDetail,
        ...fromEntityStore,
        synopsis: fromEntityStore.synopsis ?? cachedDetail.synopsis,
        authorBio: fromEntityStore.authorBio ?? cachedDetail.authorBio,
        embedding: fromEntityStore.embedding ?? cachedDetail.embedding,
        clusterCoordinates:
          fromEntityStore.clusterCoordinates ?? cachedDetail.clusterCoordinates,
      };
    }
    if (fromEntityStore) {
      return fromEntityStore;
    }
    const cachedData = utils.books?.list?.getData?.({libraryId});
    const cachedBooks = extractBookList(cachedData);
    const fromLibraryList = cachedBooks?.find(b => b.id === bookId);
    if (fromLibraryList) {
      return fromLibraryList;
    }
    const shelfData =
      utils.readingStates?.list?.getData?.({status: 'all'}) ??
      utils.readingStates?.list?.getData?.();
    const shelfBooks = extractBookList(shelfData);
    const fromShelf = shelfBooks?.find(b => b.id === bookId);
    if (fromShelf) {
      return fromShelf;
    }

    const unreadData = utils.books?.list?.getData?.({
      libraryId: '-',
      filter: {status: 'unread'},
    });
    const unreadBooks = extractBookList(unreadData);
    const fromUnread = unreadBooks?.find(b => b.id === bookId);
    if (fromUnread) {
      return {
        ...fromUnread,
        addedAt: fromUnread.addedAt ?? '',
      };
    }

    const activeTransition =
      useCoverTransitionStore.getState().activeTransition;
    if (
      activeTransition &&
      activeTransition.libraryId === libraryId &&
      activeTransition.bookId === bookId
    ) {
      const preview = activeTransition.coverPreview;
      return {
        id: bookId,
        libraryId,
        title: preview.title,
        author: preview.author,
        coverUrl: preview.coverUrl,
        publishedDate: preview.publishedDate,
        primaryGenre: preview.primaryGenre,
        subgenres: preview.subgenres,
        series: preview.series,
        synopsis: preview.synopsis,
        readingStatus: preview.readingStatus as Book['readingStatus'],
        ownershipStatus: preview.ownershipStatus,
        format: preview.format,
        isbn: preview.isbn,
        addedAt: '',
      };
    }

    return undefined;
  }, [libraryId, bookId, utils]);

  const hasFullCachedDetail = Boolean(
    libraryId &&
    bookId &&
    utils.books?.get?.getData?.({
      libraryId,
      bookId,
    }),
  );

  const trpcBookQuery = trpc.books.get.useQuery(
    {libraryId: libraryId || '', bookId: bookId || ''},
    {
      enabled: Boolean(libraryId && bookId && canFetchLive),
      initialData: () => {
        const cached = resolveCachedBook();
        if (!cached) {
          return undefined;
        }
        const serializedAddedAt =
          serializeFirestoreDateForWire(cached.addedAt) ?? '';
        const serializedUpdatedAt = serializeFirestoreDateForWire(
          cached.updatedAt,
        );
        return {
          ...cached,
          addedAt: serializedAddedAt,
          ...(serializedUpdatedAt !== undefined
            ? {updatedAt: serializedUpdatedAt}
            : {updatedAt: undefined}),
          synopsis: cached.synopsis ?? undefined,
          authorBio: cached.authorBio ?? undefined,
          embedding: cached.embedding ?? undefined,
          clusterCoordinates: cached.clusterCoordinates ?? undefined,
        };
      },
      initialDataUpdatedAt: hasFullCachedDetail ? undefined : 0,
      staleTime: 1000 * 60 * 5,
    },
  );

  // 3. Reviews query via tRPC (only active on the settled center slide)
  const trpcReviewsQuery = trpc.reviews.list.useQuery(
    {libraryId: libraryId || '', bookId: bookId || ''},
    {
      enabled: Boolean(libraryId && bookId && canFetchLive),
      staleTime: 1000 * 60 * 2,
    },
  );

  const rawBook =
    (trpcBookQuery.data as FullBookRecord | null | undefined) ??
    resolveCachedBook() ??
    null;

  const bookBase = useMemo<Book | null>(() => {
    if (!rawBook) {
      return null;
    }
    const base = {...rawBook};
    delete base.synopsis;
    delete base.authorBio;
    delete base.embedding;
    delete base.clusterCoordinates;
    return base as Book;
  }, [rawBook]);

  const bookDetails = useMemo<BookDetailsPayload | null>(() => {
    if (!rawBook) {
      return null;
    }
    return {
      synopsis: rawBook.synopsis,
      authorBio: rawBook.authorBio,
      embedding: rawBook.embedding,
      clusterCoordinates: rawBook.clusterCoordinates,
    };
  }, [rawBook]);

  const book = useMemo<Book | null>(() => {
    if (!rawBook) {
      return null;
    }
    return {
      ...rawBook,
      synopsis: rawBook.synopsis ?? undefined,
      authorBio: rawBook.authorBio ?? undefined,
      embedding: rawBook.embedding ?? undefined,
      clusterCoordinates: rawBook.clusterCoordinates ?? undefined,
    };
  }, [rawBook]);

  const reviews = useMemo<Review[]>(() => {
    const data = trpcReviewsQuery.data as
      {reviews?: Review[]} | Review[] | undefined;
    if (Array.isArray(data)) {
      return data;
    }
    if (data && Array.isArray(data.reviews)) {
      return data.reviews;
    }
    return [];
  }, [trpcReviewsQuery.data]);

  const libraryName = useMemo<string | undefined>(() => {
    if (!libraryId) {
      return undefined;
    }
    if (libraryId.startsWith('virtual_')) {
      return 'Personal Reading Room';
    }
    const queryName = (libraryQuery.data as {name?: unknown} | undefined)?.name;
    if (typeof queryName === 'string' && queryName.trim()) {
      return queryName.trim();
    }
    const cachedSingle = utils.libraries?.get?.getData?.({libraryId}) as
      {name?: unknown} | undefined;
    if (typeof cachedSingle?.name === 'string' && cachedSingle.name.trim()) {
      return cachedSingle.name.trim();
    }
    const entityLib = useEntityCacheStore.getState().librariesById[libraryId];
    if (typeof entityLib?.name === 'string' && entityLib.name.trim()) {
      return entityLib.name.trim();
    }
    const cachedList = utils.libraries?.list?.getData?.() as
      | Array<{id?: string; name?: string}>
      | {libraries?: Array<{id?: string; name?: string}>}
      | undefined;
    const librariesArray = Array.isArray(cachedList)
      ? cachedList
      : cachedList?.libraries;
    const matchedLib = librariesArray?.find(l => l.id === libraryId);
    if (typeof matchedLib?.name === 'string' && matchedLib.name.trim()) {
      return matchedLib.name.trim();
    }
    if (
      typeof rawBook?.libraryName === 'string' &&
      rawBook.libraryName.trim()
    ) {
      return rawBook.libraryName.trim();
    }
    return undefined;
  }, [libraryId, libraryQuery.data, rawBook?.libraryName, utils]);

  const isLoading =
    (trpcBookQuery.isLoading ||
      Boolean(libraryId && bookId && isLive && isOptimisticShell)) &&
    !book;

  const isFetchingDetails = Boolean(
    !hasFullCachedDetail &&
    (trpcBookQuery.isFetching ||
      Boolean(libraryId && bookId && isLive && isOptimisticShell)),
  );

  const isLoadingReviews = Boolean(
    trpcReviewsQuery.isLoading ||
    (libraryId &&
      bookId &&
      isLive &&
      isOptimisticShell &&
      trpcReviewsQuery.data === undefined),
  );

  const applyOptimisticBookPatch = useCallback(
    (partialBook: OptimisticBookPatch): (() => void) => {
      if (!libraryId || !bookId) {
        return () => {};
      }
      return applyOptimisticBookEditPatch(utils, {
        libraryId,
        bookId,
        patch: partialBook as Partial<Book>,
        bookHint: book ?? undefined,
      });
    },
    [libraryId, bookId, utils, book],
  );

  // Mutations
  const deleteBookMutation = useMutation({
    mutationFn: async () => {
      if (!libraryId || !bookId) {
        return;
      }
      await deleteBookAtomic(libraryId, bookId);
    },
    onMutate: async () => {
      if (!libraryId || !bookId) {
        return {};
      }
      const rollback = removeBookFromReadingCaches(utils, {
        libraryId,
        bookId,
      });
      return {rollback};
    },
    onError: (_err, _vars, context) => {
      context?.rollback?.();
    },
    onSuccess: () => {
      if (libraryId && bookId) {
        commitBookDeleteDelta(utils, {
          libraryId,
          bookId,
          bookCountDelta: -1,
        });
      }
    },
  });

  const updateReadingStatusMutation = useMutation({
    mutationFn: async ({
      status,
      rating,
    }: {
      status: 'unset' | 'want_to_read' | 'reading' | 'finished' | 'abandoned';
      rating?: number;
    }) => {
      if (!libraryId || !bookId || !user) {
        return undefined;
      }
      return mutateReadingProgressOfflineAware(
        {
          libraryId,
          bookId,
          status,
          ...(typeof rating === 'number' ? {rating} : {}),
          bookTitle: book?.title,
          bookAuthor: book?.author,
          ...(book?.title
            ? {
                bookHint: {
                  title: book.title,
                  author: book.author || 'Unknown Author',
                  libraryName,
                  coverUrl: book.coverUrl,
                  coverUrlRaw: book.coverUrlRaw,
                  isbn: book.isbn,
                  publishedDate: book.publishedDate,
                  primaryGenre: book.primaryGenre,
                  subgenres: book.subgenres,
                  series: book.series,
                  synopsis: book.synopsis,
                  format: book.format,
                  ownershipStatus: book.ownershipStatus,
                },
              }
            : {}),
        },
        {
          uid: user.uid,
          utils,
          skipLocalOverlay: true,
        },
      );
    },
    onMutate: async ({status: newStatus, rating}) => {
      if (!user || !libraryId || !bookId) {
        return {};
      }
      const rollback = applyOptimisticReadingStatusPatch(utils, {
        libraryId,
        bookId,
        status: newStatus,
        ...(typeof rating === 'number' ? {rating} : {}),
        userId: user.uid,
        bookHint: book ?? undefined,
      });

      return {rollback};
    },
    onError: (_err, _vars, context) => {
      context?.rollback?.();
    },
  });

  const addReviewMutation = useMutation({
    mutationFn: async ({rating, text}: {rating: number; text: string}) => {
      if (!libraryId || !bookId || !user) {
        return undefined;
      }
      const existingList =
        (
          utils.reviews?.list?.getData?.({libraryId, bookId}) as
            {reviews?: Array<{userId: string; userName?: string}>} | undefined
        )?.reviews ?? [];
      const existingOwn = existingList.find(r => r.userId === user.uid);
      const userName =
        existingOwn?.userName ||
        user.displayName ||
        user.email ||
        'Unknown User';

      return mutateBookReviewOfflineAware(
        {
          libraryId,
          bookId,
          rating,
          text,
          userName,
          bookTitle: book?.title,
          bookAuthor: book?.author,
        },
        {
          uid: user.uid,
          utils,
          skipLocalOverlay: true,
        },
      );
    },
    onMutate: async newReview => {
      if (!user || !libraryId || !bookId) {
        return {};
      }
      const prevReviews = utils.reviews?.list?.getData?.({
        libraryId,
        bookId,
      });
      const prevBookGet = utils.books?.get?.getData?.({libraryId, bookId});
      const nowIso = new Date().toISOString();

      utils.reviews?.list?.setData?.({libraryId, bookId}, old => {
        const existingList = Array.isArray(old?.reviews) ? old.reviews : [];
        const existingOwn = existingList.find(r => r.userId === user.uid);
        const optimisticEntry = {
          id: existingOwn?.id || user.uid,
          userId: user.uid,
          userName:
            existingOwn?.userName ||
            user.displayName ||
            user.email ||
            'Unknown User',
          rating: newReview.rating,
          text: newReview.text,
          createdAt: nowIso,
        };
        const remaining = existingList.filter(
          r => r.userId !== user.uid && !String(r.id).startsWith('temp-'),
        );
        return {
          reviews: [optimisticEntry, ...remaining],
        };
      });
      utils.books?.get?.setData?.({libraryId, bookId}, old =>
        old ? {...old, userRating: newReview.rating} : old,
      );
      return {prevReviews, prevBookGet};
    },
    onError: (_err, _newReview, context) => {
      if (!libraryId || !bookId) {
        return;
      }
      if (context?.prevReviews !== undefined) {
        utils.reviews?.list?.setData?.(
          {libraryId, bookId},
          context.prevReviews,
        );
      }
      if (context?.prevBookGet !== undefined) {
        utils.books?.get?.setData?.({libraryId, bookId}, context.prevBookGet);
      }
    },
  });

  const updateBookMutation = useMutation({
    mutationFn: async (cleanForm: Partial<FullBookRecord>) => {
      if (!libraryId || !bookId || !book) {
        return undefined;
      }
      const {
        synopsis,
        authorBio,
        embedding,
        clusterCoordinates,
        updatedAt,
        ...restForm
      } = cleanForm;
      // Omit absent heavy-detail fields so partial edits never erase cached
      // synopsis, authorBio, embedding, or clusterCoordinates from client caches.
      const cargo: Partial<Book> = {
        ...restForm,
        ...(synopsis !== undefined && synopsis !== null ? {synopsis} : {}),
        ...(authorBio !== undefined && authorBio !== null ? {authorBio} : {}),
        ...(embedding !== undefined && embedding !== null ? {embedding} : {}),
        ...(clusterCoordinates !== undefined && clusterCoordinates !== null
          ? {clusterCoordinates}
          : {}),
        ...(typeof updatedAt === 'string' ? {updatedAt} : {}),
      };

      if (cargo.coverUrl && cargo.coverUrl.startsWith('data:')) {
        const storagePath = `libraries/${libraryId}/books/${bookId}/cover.png`;
        cargo.coverUrl = await uploadBase64Image(cargo.coverUrl, storagePath);
      }

      if (cargo.coverUrlRaw && cargo.coverUrlRaw.startsWith('data:')) {
        const storagePath = `libraries/${libraryId}/books/${bookId}/cover_raw.png`;
        cargo.coverUrlRaw = await uploadBase64Image(
          cargo.coverUrlRaw,
          storagePath,
        );
      }

      const editablePatch = pickEditableBookFields(cargo);
      const result = await trpcVanilla.books.update.mutate({
        libraryId,
        bookId,
        book: editablePatch,
      });
      return {result, cargo};
    },
    onMutate: async partialBook => {
      if (!libraryId || !bookId) {
        return {};
      }
      const rollback = applyOptimisticBookPatch(partialBook);
      return {rollback};
    },
    onError: (_err, _newBook, context) => {
      context?.rollback?.();
    },
    onSuccess: payload => {
      if (!libraryId || !bookId || !book || !payload) {
        return;
      }
      const mergedBook: Book = {
        ...book,
        ...payload.cargo,
        id: bookId,
        libraryId,
        title: payload.cargo.title ?? book.title,
        author: payload.cargo.author ?? book.author,
        updatedAt: payload.result?.updatedAt ?? new Date().toISOString(),
      };
      commitBookUpsertDelta(utils, {
        libraryId,
        book: mergedBook,
        bookCountDelta: 0,
      });
    },
  });

  return {
    book,
    bookBase,
    bookDetails,
    libraryName,
    reviews,
    isLoading,
    isFetchingDetails,
    isLoadingReviews,
    canEdit,
    deleteBook: async (): Promise<void> => {
      await deleteBookMutation.mutateAsync();
    },
    updateReadingStatus: async (
      status: 'unset' | 'want_to_read' | 'reading' | 'finished' | 'abandoned',
      options?: {rating?: number},
    ): Promise<void> => {
      await updateReadingStatusMutation.mutateAsync({
        status,
        ...(typeof options?.rating === 'number'
          ? {rating: options.rating}
          : {}),
      });
    },
    addReview: async (rating: number, text: string): Promise<void> => {
      await addReviewMutation.mutateAsync({rating, text});
    },
    updateBook: async (cleanForm: Partial<FullBookRecord>): Promise<void> => {
      await updateBookMutation.mutateAsync(cleanForm);
    },
    updateBookOptimistically: (partialBook: Partial<FullBookRecord>) => {
      applyOptimisticBookPatch(partialBook);
    },
  };
}
