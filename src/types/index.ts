import type {
  BookDetails,
  CoverCandidate,
  GeoLocationReference,
  BookGeoMetadata,
  BookTemporalMetadata,
  EnrichmentTypeStatus,
  BookEnrichmentStatus,
  BookDetailsMetadata,
  ClusterCoordinates,
  BookDetailsPayload,
  StoredBookDetailsDoc,
  StoredBookDoc,
  StoredReviewDoc,
  BookReviewRecord,
  StoredBookTombstoneDoc,
  ReadingStateKeyType,
  MinimalBookStub,
  UserReadingState,
  StoredUserReadingStateDoc,
  UserReadingStateBookSnapshot,
} from '../schemas/book';
import type {
  StoredLibraryDoc,
  StoredAllowedDuplicateDoc,
  StoredEnrichmentJobDoc,
  StoredUserProfileDoc,
  UserProfile,
  LibraryHeroStyle,
  HeroShowcaseItem,
  LibraryHeroConfig,
} from '../schemas/libraryApi';
import type {
  StoredAllowlistUserDoc,
  StoredWaitlistEntryDoc,
} from '../schemas/waitlist';
import type {
  GeolocationCoordinates,
  StoredGeolocationCacheDoc,
} from '../schemas/geolocation';
import type {
  StageBookInputItem,
  StagedBookEditableFields,
  StagedBookEnrichmentStatus,
  StagedBookSource,
  StagedBookStatus,
  StagedDuplicateEntityType,
  StagedDuplicateMatch,
  StagedDuplicateMatchReason,
  StoredStagedBookDoc,
} from '../schemas/staging';
import type {
  OauthClientStatus,
  OauthClientSummary,
  OauthGrantType,
  OauthScope,
  PublicStageBooksRequest,
  PublicStageBooksResponse,
} from '../schemas/oauth';
import {
  computeReadingStateKey,
  resolveReadingStateKeyType,
} from '../schemas/book';

export {
  type BonusCatalogFields,
  type BookGenreData,
  type CanonicalEnrichmentType,
  type CoreBookData,
  type EnrichmentPipelineStage,
  type EnrichmentStageContext,
  type MetadataBulkFetchOptions,
  MetadataKey,
  type MetadataPersistenceContext,
  type MetadataPersistencePatch,
  type MetadataPlugin,
  type MetadataProvider,
  type StageBookOutcome,
  type StageEscalationState,
} from './metadata';
export type {
  ExportReviewEntry,
  ExportReviewsResponse,
  ReadingShelfSummary,
  TrackBookInput,
  TrackedBookItem,
  TrackedShelfStatus,
  UnifiedExternalSearchMatch,
  UnifiedLibrarySearchMatch,
  UnreadLibraryBookItem,
} from './readingTracker';

export type {
  PublicFirebaseConfigOverrides,
  PublicRuntimeConfig,
} from './publicRuntimeConfig';

export {computeReadingStateKey, resolveReadingStateKeyType};

export type {
  BookDetails,
  CoverCandidate,
  GeoLocationReference,
  BookGeoMetadata,
  BookTemporalMetadata,
  EnrichmentTypeStatus,
  BookEnrichmentStatus,
  BookDetailsMetadata,
  ClusterCoordinates,
  BookDetailsPayload,
  StoredBookDetailsDoc,
  StoredBookDoc,
  StoredReviewDoc,
  BookReviewRecord,
  StoredBookTombstoneDoc,
  ReadingStateKeyType,
  MinimalBookStub,
  UserReadingState,
  StoredUserReadingStateDoc,
  UserReadingStateBookSnapshot,
  StoredLibraryDoc,
  StoredAllowedDuplicateDoc,
  StoredEnrichmentJobDoc,
  StoredUserProfileDoc,
  UserProfile,
  LibraryHeroStyle,
  HeroShowcaseItem,
  LibraryHeroConfig,
  StoredAllowlistUserDoc,
  StoredWaitlistEntryDoc,
  GeolocationCoordinates,
  StoredGeolocationCacheDoc,
  StageBookInputItem,
  StagedBookEditableFields,
  StagedBookEnrichmentStatus,
  StagedBookSource,
  StagedBookStatus,
  StagedDuplicateEntityType,
  StagedDuplicateMatch,
  StagedDuplicateMatchReason,
  StoredStagedBookDoc,
  OauthClientStatus,
  OauthClientSummary,
  OauthGrantType,
  OauthScope,
  PublicStageBooksRequest,
  PublicStageBooksResponse,
};

export interface Timestamp {
  seconds?: number;
  nanoseconds?: number;
  toDate?: () => Date;
  toMillis?: () => number;
}

export type FirestoreDate = Timestamp | Date | string | number;

export type ReadingStatusValue =
  'unset' | 'want_to_read' | 'reading' | 'finished' | 'abandoned';

export type OwnershipStatus = 'owned' | 'unowned';

export interface Library {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string;
  access?: Record<string, 'owner' | 'editor' | 'viewer'>;
  collaboratorEmails?: string[];
  activeJobId?: string | null;
  createdAt: Timestamp | string;
  updatedAt?: Timestamp | string;
  heroImageUrl?: string | null;
  heroConfig?: LibraryHeroConfig | null;
  bookCount?: number;
  pendingStagedCount?: number;
  isVirtual?: boolean;
  callerRole?: 'owner' | 'editor' | 'viewer' | 'admin' | null;
  ownershipType?: 'owned' | 'shared' | 'global_admin';
  isOwner?: boolean;
  canEdit?: boolean;
}

export interface Book extends Omit<
  BookDetails,
  'synopsis' | 'authorBio' | 'isbn' | 'coverUrl' | 'publishedDate'
> {
  id: string;
  libraryId?: string;
  libraryName?: string;
  isVirtual?: boolean;
  canEnrichBook?: boolean;
  readingStatus?: ReadingStatusValue;
  userRating?: number;
  readStatusReviewedAt?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  isbn?: string;
  coverUrl?: string;
  publishedDate?: string;
  primaryGenreLower?: string;
  missingFlags?: string[];
  ownershipStatus?: OwnershipStatus;
  addedBy?: string | null;
  addedAt: FirestoreDate;
  updatedAt?: FirestoreDate;
  geoMetadata?: BookGeoMetadata;
  temporalMetadata?: BookTemporalMetadata;
  enrichmentStatus?: BookEnrichmentStatus;
  bookDetailsMetadata?: BookDetailsMetadata;
  cleanIsbn?: string;
  dedupeKey?: string;
  searchTokens?: string[];
  hasSearchTokens?: boolean;
  coverUrlRaw?: string;
  synopsis?: string;
  authorBio?: string;
  embedding?: number[];
  clusterCoordinates?: ClusterCoordinates;
}

export interface TelemetryLogPayload {
  fromCache?: boolean;
  durationMs?: number;
  byteSize?: number;
  status?: string;
  path?: string;
  operation?: string;
  [key: string]: unknown;
}
