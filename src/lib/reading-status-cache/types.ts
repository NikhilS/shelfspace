import type {UserReadingStateBookSnapshot} from '../../schemas/readingState';
import type {
  Book,
  CanonicalEnrichmentType,
  Library,
  ReadMarker,
  TrackedShelfStatus,
} from '../../types';

export type CanonicalReadingStatus = TrackedShelfStatus | 'unset';

export interface TrpcCacheSlot<Input, Data> {
  getData?(input?: Input): Data | undefined;
  setData?(
    input: Input,
    updater: Data | ((old: Data | undefined) => Data | undefined),
  ): void;
  cancel?(input?: Input): unknown;
  invalidate?(input?: Input): unknown;
}

export interface ReadingStatusCacheUtils {
  books?: {
    get?: TrpcCacheSlot<{libraryId: string; bookId: string}, unknown>;
    list?: TrpcCacheSlot<
      {
        libraryId: string;
        filter?: {
          author?: string;
          primaryGenre?: string;
          status?: TrackedShelfStatus | 'unset' | 'unread';
        };
        pageToken?: string;
        pageSize?: number;
      },
      unknown
    >;
  };
  reviews?: {
    list?: TrpcCacheSlot<{libraryId: string; bookId: string}, unknown>;
  };
  constellations?: {
    get?: TrpcCacheSlot<{libraryId?: string} | undefined, unknown>;
  };
  readingStates?: {
    list?: TrpcCacheSlot<
      | {
          status?: TrackedShelfStatus | 'all';
          view?: 'DEFAULT' | 'WITH_REVIEWS';
        }
      | undefined,
      unknown
    >;
  };
  recommendations?: {
    list?: TrpcCacheSlot<undefined, unknown>;
  };
  libraries?: {
    get?: TrpcCacheSlot<{libraryId: string}, unknown>;
    list?: TrpcCacheSlot<
      {scopes?: Array<'owned' | 'shared' | 'all'>} | undefined,
      unknown
    >;
  };
  duplicateClusters?: {
    getReport?: TrpcCacheSlot<{libraryId: string}, unknown>;
  };
  collaborators?: {
    list?: TrpcCacheSlot<
      {libraryId: string; excludeLibraryId?: string},
      unknown
    >;
  };
}

export interface OptimisticReadingStatusParams {
  libraryId: string;
  bookId: string;
  status: string | null | undefined;
  rating?: number;
  userId?: string;
  reviewedAtIso?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  readMarker?: ReadMarker | null;
  bookHint?: Partial<Book> & {libraryName?: string};
}

export interface OptimisticBookEditParams {
  libraryId: string;
  bookId: string;
  patch: Partial<Book>;
  bookHint?: Partial<Book> & {libraryName?: string};
}

export interface CommitReadingStatusDeltaParams {
  libraryId: string;
  bookId: string;
  status: string | null | undefined;
  reviewedAt?: string | null;
  rating?: number;
  userId?: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  readMarker?: ReadMarker | null;
  bookSnapshot?: Partial<UserReadingStateBookSnapshot>;
  bookHint?: Partial<Book> & {libraryName?: string};
}

export interface CommitBookUpsertDeltaParams {
  libraryId: string;
  book: Partial<Book> & {id: string; title: string; author: string};
  libraryName?: string;
  bookCountDelta?: number;
}

export interface CommitBookDeleteDeltaParams {
  libraryId: string;
  bookId: string;
  bookCountDelta?: number;
  alreadyRemovedOptimistically?: boolean;
}

export interface CommitBookReviewDeltaParams {
  libraryId: string;
  bookId: string;
  review: {
    id: string;
    userId: string;
    userName: string;
    rating: number;
    text: string;
    createdAt: string;
  };
}

export interface CommitRecommendationDismissalTarget {
  title: string;
  bookId?: string;
  libraryId?: string;
}

export interface CommitLibraryRenamedDeltaParams {
  libraryId: string;
  name: string;
}

export interface CommitAuthorMergeDeltaParams {
  libraryId: string;
  canonicalAuthor: string;
  updatedBookIds: string[];
  propagatedAuthorBio?: string;
}

export interface CommitLibraryMetadataResetDeltaParams {
  libraryId: string;
  metadataType: CanonicalEnrichmentType;
}

export interface CommitPlaceholderCoversClearedDeltaParams {
  libraryId: string;
  clearedBookIds: string[];
}

export type LibraryCacheUpdater = (
  old: Library | undefined,
) => Library | undefined;
