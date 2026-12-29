import type {
  BookDetails,
  CoverCandidate,
  GeoMacroRegion,
  GeoCoordinates,
  GeoSublocation,
  GeoCountrySetting,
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
  ReadMarker,
  ReadingStateKeyType,
  MinimalBookStub,
  UserReadingState,
  StoredUserReadingStateDoc,
  UserReadingStateBookSnapshot,
} from '../schemas/book';
import type {
  StoredLibraryDoc,
  CollaboratorInviteStatus,
  StoredCollaboratorInvite,
  StoredAllowedDuplicateDoc,
  LibraryHeroStyle,
  HeroRenditionKey,
  HeroRenditions,
  HeroPlaceholder,
  HeroFeaturedBook,
  HeroComposition,
  LibraryHeroConfig,
} from '../schemas/library';
import type {StoredEnrichmentJobDoc} from '../schemas/enrichmentJob';
import type {StoredUserProfileDoc, UserProfile} from '../schemas/user';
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
  PublicBatchCreateStagedBooksRequest,
  PublicBatchCreateStagedBooksResponse,
  PublicCreateStagedBookRequest,
  PublicListLibrariesResponse,
  PublicListStagedBooksResponse,
  PublicStageableLibrarySummary,
  PublicStagedBookResource,
} from '../schemas/oauth';
import {
  computeReadingStateKey,
  resolveReadingStateKeyType,
} from '../schemas/book';

export {
  type BonusCatalogFields,
  type BookGenreData,
  type CanonicalEnrichmentType,
  type EnrichableBook,
  type EnrichmentKind,
  MetadataKey,
  type MetadataPersistenceContext,
  type MetadataPersistencePatch,
  type ProviderBackpressureSignal,
  type ProviderBookOutcome,
  type ProviderThrottleState,
  type UpstreamBottleneckInfo,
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
  GeoMacroRegion,
  GeoCoordinates,
  GeoSublocation,
  GeoCountrySetting,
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
  ReadMarker,
  ReadingStateKeyType,
  MinimalBookStub,
  UserReadingState,
  StoredUserReadingStateDoc,
  UserReadingStateBookSnapshot,
  StoredLibraryDoc,
  CollaboratorInviteStatus,
  StoredCollaboratorInvite,
  StoredAllowedDuplicateDoc,
  StoredEnrichmentJobDoc,
  StoredUserProfileDoc,
  UserProfile,
  LibraryHeroStyle,
  HeroRenditionKey,
  HeroRenditions,
  HeroPlaceholder,
  HeroFeaturedBook,
  HeroComposition,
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
  PublicBatchCreateStagedBooksRequest,
  PublicBatchCreateStagedBooksResponse,
  PublicCreateStagedBookRequest,
  PublicListLibrariesResponse,
  PublicListStagedBooksResponse,
  PublicStageableLibrarySummary,
  PublicStagedBookResource,
};

/** Firestore-compatible timestamp shape accepted across client and Admin SDK boundaries. */
export interface Timestamp {
  seconds?: number;
  nanoseconds?: number;
  toDate?: () => Date;
  toMillis?: () => number;
}

/** Normalized date representation accepted by date utilities across client and server. */
export type FirestoreDate = Timestamp | Date | string | number;

/** Canonical per-user reading progress status for a catalog or external book. */
export type ReadingStatusValue =
  'unset' | 'want_to_read' | 'reading' | 'finished' | 'abandoned';

/** Distinguishes physical/digital shelf copies (`owned`) from virtual reading-only entries (`unowned`). */
export type OwnershipStatus = 'owned' | 'unowned';

/** Client-facing library record hydrated with caller RBAC metadata and optional hero showcase config. */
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
  heroConfig?: LibraryHeroConfig | null;
  bookCount?: number;
  pendingStagedCount?: number;
  isVirtual?: boolean;
  callerRole?: 'owner' | 'editor' | 'viewer' | 'admin' | null;
  ownershipType?: 'owned' | 'shared' | 'global_admin';
  inviteStatus?: CollaboratorInviteStatus;
  invitedBy?: string;
  invitedAt?: string;
  collaboratorCount?: number;
  isOwner?: boolean;
  canEdit?: boolean;
}

/** Unified client-facing book view combining slim `/books/{id}` core fields, optional heavy `/bookDetails/{id}` prose, and per-user `readingStates` overlay. */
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
  readMarker?: ReadMarker | null;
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
  authorKey?: string;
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

/** Structured diagnostic telemetry payload emitted across client and server instrumentation choke points. */
export interface TelemetryLogPayload {
  fromCache?: boolean;
  durationMs?: number;
  byteSize?: number;
  status?: string;
  path?: string;
  operation?: string;
  [key: string]: unknown;
}
