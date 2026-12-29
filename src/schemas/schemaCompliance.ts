/**
 * @fileoverview Centralized schema compliance registry and typed test fixture
 * builders validated by our strict Firestore stored document Zod schemas.
 * Ensures every collection and test suite uses 100% schema-validated payloads.
 */
import {
  storedBookDocSchema,
  storedBookDetailsDocSchema,
  storedBookTombstoneDocSchema,
  storedReviewDocSchema,
  type StoredBookDoc,
  type StoredBookDetailsDoc,
  type StoredBookTombstoneDoc,
  type StoredReviewDoc,
} from './book';
import {validateFirestoreReadPayload} from './common';
import {
  storedConstellationTopologyDocSchema,
  type StoredConstellationTopologyDoc,
} from './constellation';
import {
  DEDUPE_ALGORITHM_VERSION,
  storedDeduplicationReportDocSchema,
  type StoredDeduplicationReportDoc,
} from './deduplication';
import {
  storedGeolocationCacheDocSchema,
  type StoredGeolocationCacheDoc,
} from './geolocation';
import {
  storedAllowedDuplicateDocSchema,
  storedLibraryDocSchema,
  type StoredAllowedDuplicateDoc,
  type StoredLibraryDoc,
} from './library';
import {
  storedEnrichmentJobDocSchema,
  type StoredEnrichmentJobDoc,
} from './enrichmentJob';
import {storedUserProfileDocSchema, type StoredUserProfileDoc} from './user';
import {
  storedPickOfTheDayCacheDocSchema,
  type StoredPickOfTheDayCacheDoc,
} from './pickOfTheDay';
import {
  storedRecommendationsCacheDocSchema,
  type StoredRecommendationsCacheDoc,
} from './recommendation';
import {
  storedUserReadingStateDocSchema,
  type StoredUserReadingStateDoc,
} from './readingState';
import {
  storedAllowlistUserDocSchema,
  storedWaitlistEntryDocSchema,
  type StoredAllowlistUserDoc,
  type StoredWaitlistEntryDoc,
} from './waitlist';
import {storedStagedBookDocSchema, type StoredStagedBookDoc} from './staging';
import {
  storedOauthAuthCodeDocSchema,
  storedOauthClientDocSchema,
  storedOauthTokenDocSchema,
  type StoredOauthAuthCodeDoc,
  type StoredOauthClientDoc,
  type StoredOauthTokenDoc,
} from './oauth';

/**
 * Registry of all 16 persisted Firestore stores and their corresponding
 * strict Zod schemas.
 */
export const STORED_DOCUMENT_SCHEMAS = {
  users: storedUserProfileDocSchema,
  readingStates: storedUserReadingStateDocSchema,
  libraries: storedLibraryDocSchema,
  books: storedBookDocSchema,
  bookDetails: storedBookDetailsDocSchema,
  stagedBooks: storedStagedBookDocSchema,
  reviews: storedReviewDocSchema,
  allowedDuplicates: storedAllowedDuplicateDocSchema,
  jobs: storedEnrichmentJobDocSchema,
  tombstones: storedBookTombstoneDocSchema,
  allowlist: storedAllowlistUserDocSchema,
  waitlist: storedWaitlistEntryDocSchema,
  geolocationCache: storedGeolocationCacheDocSchema,
  oauthClients: storedOauthClientDocSchema,
  oauthAuthCodes: storedOauthAuthCodeDocSchema,
  oauthTokens: storedOauthTokenDocSchema,
  constellationTopology: storedConstellationTopologyDocSchema,
  deduplicationReport: storedDeduplicationReportDocSchema,
  recommendationsCache: storedRecommendationsCacheDocSchema,
  pickOfTheDayCache: storedPickOfTheDayCacheDocSchema,
} as const;

export type StoredCollectionName = keyof typeof STORED_DOCUMENT_SCHEMAS;

/**
 * Builds a schema-validated `StoredUserProfileDoc` fixture for tests.
 */
export function buildValidStoredUserProfileFixture(
  overrides: Partial<StoredUserProfileDoc> = {},
): StoredUserProfileDoc {
  const candidate: StoredUserProfileDoc = {
    uid: 'user-1',
    displayName: 'Ada Lovelace',
    email: 'ada@example.com',
    photoURL: 'https://example.com/ada.jpg',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(storedUserProfileDocSchema, candidate, {
    entity: 'StoredUserProfileDoc',
    documentPath: 'users/user-1',
    operation: 'read',
  });
}

/**
 * Builds a schema-validated `StoredUserReadingStateDoc` fixture for tests.
 */
export function buildValidStoredReadingStateFixture(
  overrides: Partial<StoredUserReadingStateDoc> = {},
): StoredUserReadingStateDoc {
  const candidate: StoredUserReadingStateDoc = {
    id: 'book:lib-1:book-1',
    userId: 'user-1',
    keyType: 'book',
    cleanIsbn: '9780140449136',
    bookId: 'book-1',
    libraryId: 'lib-1',
    status: 'want_to_read',
    bookSnapshot: {
      title: 'The Analytical Engine',
      author: 'Ada Lovelace',
      coverUrl: 'https://example.com/cover.jpg',
    },
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(
    storedUserReadingStateDocSchema,
    candidate,
    {
      entity: 'StoredUserReadingStateDoc',
      documentPath: 'users/user-1/readingStates/book:lib-1:book-1',
      operation: 'read',
    },
  );
}

/**
 * Builds a schema-validated `StoredLibraryDoc` fixture for tests.
 */
export function buildValidStoredLibraryFixture(
  overrides: Partial<StoredLibraryDoc> = {},
): StoredLibraryDoc {
  const candidate: StoredLibraryDoc = {
    id: 'lib-1',
    name: 'Home Library',
    ownerId: 'user-1',
    collaboratorEmails: ['ada@example.com'],
    bookCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(storedLibraryDocSchema, candidate, {
    entity: 'StoredLibraryDoc',
    documentPath: 'libraries/lib-1',
    operation: 'read',
  });
}

/**
 * Builds a schema-validated `StoredBookDoc` fixture for tests.
 */
export function buildValidStoredBookFixture(
  overrides: Partial<StoredBookDoc> = {},
): StoredBookDoc {
  const candidate: StoredBookDoc = {
    id: 'book-1',
    title: 'Notes on the Analytical Engine',
    author: 'Ada Lovelace',
    isbn: '9780140449136',
    cleanIsbn: '9780140449136',
    primaryGenre: 'Science',
    primaryGenreLower: 'science',
    missingFlags: ['geo', 'temporal', 'synopsis', 'coverImage', 'series'],
    addedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(storedBookDocSchema, candidate, {
    entity: 'StoredBookDoc',
    documentPath: 'libraries/lib-1/books/book-1',
    operation: 'read',
  });
}

/**
 * Builds a schema-validated `StoredBookDetailsDoc` fixture for tests.
 */
export function buildValidStoredBookDetailsFixture(
  overrides: Partial<StoredBookDetailsDoc> = {},
): StoredBookDetailsDoc {
  const candidate: StoredBookDetailsDoc = {
    synopsis: 'Pioneering treatise on mechanical computation.',
    authorBio: 'English mathematician and writer.',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(storedBookDetailsDocSchema, candidate, {
    entity: 'StoredBookDetailsDoc',
    documentPath: 'libraries/lib-1/bookDetails/book-1',
    operation: 'read',
  });
}

/**
 * Builds a schema-validated `StoredReviewDoc` fixture for tests.
 */
export function buildValidStoredReviewFixture(
  overrides: Partial<StoredReviewDoc> = {},
): StoredReviewDoc {
  const candidate: StoredReviewDoc = {
    id: 'user-1',
    userId: 'user-1',
    userName: 'Ada Lovelace',
    rating: 5,
    text: 'Remarkable clarity.',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(storedReviewDocSchema, candidate, {
    entity: 'StoredReviewDoc',
    documentPath: 'libraries/lib-1/books/book-1/reviews/user-1',
    operation: 'read',
  });
}

/**
 * Builds a schema-validated `StoredAllowedDuplicateDoc` fixture for tests.
 */
export function buildValidStoredAllowedDuplicateFixture(
  overrides: Partial<StoredAllowedDuplicateDoc> = {},
): StoredAllowedDuplicateDoc {
  const candidate: StoredAllowedDuplicateDoc = {
    id: 'dup-1',
    bookIds: ['book-1', 'book-2'],
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(
    storedAllowedDuplicateDocSchema,
    candidate,
    {
      entity: 'StoredAllowedDuplicateDoc',
      documentPath: 'libraries/lib-1/allowedDuplicates/dup-1',
      operation: 'read',
    },
  );
}

/**
 * Builds a schema-validated `StoredEnrichmentJobDoc` fixture for tests.
 */
export function buildValidStoredEnrichmentJobFixture(
  overrides: Partial<StoredEnrichmentJobDoc> = {},
): StoredEnrichmentJobDoc {
  const candidate: StoredEnrichmentJobDoc = {
    id: 'job-1',
    libraryId: 'lib-1',
    ownerUid: 'user-1',
    leaseOwnerId: 'worker-1',
    leaseExpiresAtMs: 1735689650000,
    enrichmentTypes: ['genre'],
    status: 'running',
    totalBooks: 10,
    completedBooks: 4,
    checkedBooks: 1,
    failedBooks: 0,
    settledBooks: 5,
    taskCounters: {
      totalTasks: 10,
      settledTasks: 5,
      enrichedTasks: 4,
      notApplicableTasks: 1,
      unresolvedTasks: 0,
      failedTasks: 0,
    },
    dagStages: [
      {
        stageIndex: 1,
        kinds: ['genre'],
        status: 'running',
        totalTasks: 10,
        settledTasks: 5,
        enrichedTasks: 4,
      },
    ],
    lockedBookIds: ['book-6', 'book-7'],
    overwrite: false,
    cancelRequested: false,
    pendingBookIds: ['book-6', 'book-7'],
    startedAt: 1735689600000,
    updatedAtMs: 1735689605000,
    updatedAt: '2026-01-01T00:00:05.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(storedEnrichmentJobDocSchema, candidate, {
    entity: 'StoredEnrichmentJobDoc',
    documentPath: 'libraries/lib-1/jobs/job-1',
    operation: 'read',
  });
}

/**
 * Builds a schema-validated `StoredBookTombstoneDoc` fixture for tests.
 */
export function buildValidStoredBookTombstoneFixture(
  overrides: Partial<StoredBookTombstoneDoc> = {},
): StoredBookTombstoneDoc {
  const candidate: StoredBookTombstoneDoc = {
    id: 'book-1',
    bookId: 'book-1',
    deletedAtMs: 1735689600000,
    deletedBy: 'user-1',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(storedBookTombstoneDocSchema, candidate, {
    entity: 'StoredBookTombstoneDoc',
    documentPath: 'libraries/lib-1/tombstones/book-1',
    operation: 'read',
  });
}

/**
 * Builds a schema-validated `StoredAllowlistUserDoc` fixture for tests.
 */
export function buildValidStoredAllowlistFixture(
  overrides: Partial<StoredAllowlistUserDoc> = {},
): StoredAllowlistUserDoc {
  const candidate: StoredAllowlistUserDoc = {
    email: 'ada@example.com',
    role: 'user',
    addedBy: 'admin@example.com',
    addedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(storedAllowlistUserDocSchema, candidate, {
    entity: 'StoredAllowlistUserDoc',
    documentPath: 'appSettings/allowlist/users/ada@example.com',
    operation: 'read',
  });
}

/**
 * Builds a schema-validated `StoredWaitlistEntryDoc` fixture for tests.
 */
export function buildValidStoredWaitlistFixture(
  overrides: Partial<StoredWaitlistEntryDoc> = {},
): StoredWaitlistEntryDoc {
  const candidate: StoredWaitlistEntryDoc = {
    email: 'babbage@example.com',
    displayName: 'Charles Babbage',
    status: 'pending',
    requestedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(storedWaitlistEntryDocSchema, candidate, {
    entity: 'StoredWaitlistEntryDoc',
    documentPath: 'appSettings/waitlist/entries/babbage@example.com',
    operation: 'read',
  });
}

/**
 * Builds a schema-validated `StoredGeolocationCacheDoc` fixture for tests.
 */
export function buildValidStoredGeolocationFixture(
  overrides: Partial<StoredGeolocationCacheDoc> = {},
): StoredGeolocationCacheDoc {
  const candidate: StoredGeolocationCacheDoc = {
    id: 'london_uk',
    name: 'London, UK',
    lat: 51.5074,
    lng: -0.1278,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(
    storedGeolocationCacheDocSchema,
    candidate,
    {
      entity: 'StoredGeolocationCacheDoc',
      documentPath: 'geolocationCache/london_uk',
      operation: 'read',
    },
  );
}

/**
 * Builds a schema-validated `StoredStagedBookDoc` fixture for tests.
 */
export function buildValidStoredStagedBookFixture(
  overrides: Partial<StoredStagedBookDoc> = {},
): StoredStagedBookDoc {
  const candidate: StoredStagedBookDoc = {
    id: 'staged-1',
    title: 'Notes on the Analytical Engine',
    author: 'Ada Lovelace',
    isbn: '9780140449136',
    cleanIsbn: '9780140449136',
    dedupeKey: 'notes on the analytical engine::ada lovelace',
    coverUrl: 'https://example.com/cover.jpg',
    primaryGenre: 'Science',
    status: 'pending',
    source: 'ui',
    enrichmentStatus: 'enriched',
    stagedByUid: 'user-1',
    stagedByName: 'Ada Lovelace',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(storedStagedBookDocSchema, candidate, {
    entity: 'StoredStagedBookDoc',
    documentPath: 'libraries/lib-1/stagedBooks/staged-1',
    operation: 'read',
  });
}

/**
 * Builds a schema-validated `StoredOauthClientDoc` fixture for tests.
 */
export function buildValidStoredOauthClientFixture(
  overrides: Partial<StoredOauthClientDoc> = {},
): StoredOauthClientDoc {
  const candidate: StoredOauthClientDoc = {
    id: 'bk_client_fixture1',
    name: 'Email Purchase Scanner',
    description: 'Scans order confirmation emails and stages new books.',
    ownerUid: 'user-1',
    ownerEmail: 'ada@example.com',
    ownerName: 'Ada Lovelace',
    clientSecretHash: 'a'.repeat(128),
    clientSecretSalt: 'b'.repeat(32),
    secretPrefix: 'bk_cs_fixture',
    grantTypes: ['authorization_code', 'client_credentials'],
    redirectUris: ['https://hooks.example.com/oauth/callback'],
    scopes: ['staging:write'],
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(storedOauthClientDocSchema, candidate, {
    entity: 'StoredOauthClientDoc',
    documentPath: 'oauthClients/bk_client_fixture1',
    operation: 'read',
  });
}

/**
 * Builds a schema-validated `StoredOauthAuthCodeDoc` fixture for tests.
 */
export function buildValidStoredOauthAuthCodeFixture(
  overrides: Partial<StoredOauthAuthCodeDoc> = {},
): StoredOauthAuthCodeDoc {
  const codeHash = 'c'.repeat(64);
  const candidate: StoredOauthAuthCodeDoc = {
    id: codeHash,
    clientId: 'bk_client_fixture1',
    userId: 'user-1',
    userEmail: 'ada@example.com',
    userName: 'Ada Lovelace',
    redirectUri: 'https://hooks.example.com/oauth/callback',
    scopes: ['staging:write'],
    codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    codeChallengeMethod: 'S256',
    expiresAtMs: 1767225900000,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(storedOauthAuthCodeDocSchema, candidate, {
    entity: 'StoredOauthAuthCodeDoc',
    documentPath: `oauthAuthCodes/${candidate.id}`,
    operation: 'read',
  });
}

/**
 * Builds a schema-validated `StoredOauthTokenDoc` fixture for tests.
 */
export function buildValidStoredOauthTokenFixture(
  overrides: Partial<StoredOauthTokenDoc> = {},
): StoredOauthTokenDoc {
  const tokenHash = 'd'.repeat(64);
  const candidate: StoredOauthTokenDoc = {
    id: tokenHash,
    tokenType: 'access',
    grantId: 'grant_fixture1',
    grantType: 'client_credentials',
    clientId: 'bk_client_fixture1',
    userId: 'user-1',
    userEmail: 'ada@example.com',
    userName: 'Ada Lovelace',
    scopes: ['staging:write'],
    expiresAtMs: 1767229200000,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(storedOauthTokenDocSchema, candidate, {
    entity: 'StoredOauthTokenDoc',
    documentPath: `oauthTokens/${candidate.id}`,
    operation: 'read',
  });
}

/**
 * Builds a schema-validated `StoredConstellationTopologyDoc` fixture for tests.
 */
export function buildValidStoredConstellationTopologyFixture(
  overrides: Partial<StoredConstellationTopologyDoc> = {},
): StoredConstellationTopologyDoc {
  const candidate: StoredConstellationTopologyDoc = {
    version: 1,
    scope: 'library',
    libraryId: 'lib-1',
    bookCount: 3,
    embeddedBookIdsHash: 'v1_3_abc123_def456',
    clusters: [
      {
        id: 0,
        name: 'Galactic Empires',
        thesis: 'Interstellar politics and desert ecology.',
      },
    ],
    points: [
      {
        bookId: 'book-1',
        libraryId: 'lib-1',
        x: -12.5,
        y: 8.25,
        clusterId: 0,
        neighbors: [{bookId: 'book-2', clusterId: 0, similarity: 0.91}],
      },
    ],
    bridges: [],
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(
    storedConstellationTopologyDocSchema,
    candidate,
    {
      entity: 'StoredConstellationTopologyDoc',
      documentPath: 'libraries/lib-1/computed/constellation',
      operation: 'read',
    },
  );
}

/**
 * Builds a schema-validated `StoredRecommendationsCacheDoc` fixture for tests.
 */
export function buildValidStoredRecommendationsCacheFixture(
  overrides: Partial<StoredRecommendationsCacheDoc> = {},
): StoredRecommendationsCacheDoc {
  const candidate: StoredRecommendationsCacheDoc = {
    cacheKey: 'all|balanced|12|1|fp_abc',
    expiresAtMs: 1767229200000,
    payload: {
      items: [
        {
          id: 'rec-1',
          title: 'Hyperion',
          author: 'Dan Simmons',
          source: 'ai_curator',
          reason: 'Shared mythic space-opera ambition.',
          matchTag: 'Because you loved Dune',
        },
      ],
      tasteSummary: {
        topGenres: ['Science Fiction'],
        topAuthors: ['Frank Herbert'],
        activeSeries: ['Dune Chronicles'],
        finishedCount: 5,
        unreadShelfCount: 12,
      },
    },
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(
    storedRecommendationsCacheDocSchema,
    candidate,
    {
      entity: 'StoredRecommendationsCacheDoc',
      documentPath: 'users/user-1/computed/recommendations',
      operation: 'read',
    },
  );
}

/**
 * Builds a schema-validated `StoredPickOfTheDayCacheDoc` fixture for tests.
 */
export function buildValidStoredPickOfTheDayCacheFixture(
  overrides: Partial<StoredPickOfTheDayCacheDoc> = {},
): StoredPickOfTheDayCacheDoc {
  const candidate: StoredPickOfTheDayCacheDoc = {
    dateKey: '2026-12-25',
    booksFingerprint: 'pod_10_abc123',
    picks: [
      {
        title: 'Piranesi',
        author: 'Susanna Clarke',
        reason: 'Labyrinthine wonder echoing your literary fantasy shelf.',
      },
    ],
    updatedAt: '2026-12-25T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(
    storedPickOfTheDayCacheDocSchema,
    candidate,
    {
      entity: 'StoredPickOfTheDayCacheDoc',
      documentPath: 'users/user-1/computed/pickOfTheDay',
      operation: 'read',
    },
  );
}

/**
 * Builds a schema-validated `StoredDeduplicationReportDoc` fixture for tests.
 */
export function buildValidStoredDeduplicationReportFixture(
  overrides: Partial<StoredDeduplicationReportDoc> = {},
): StoredDeduplicationReportDoc {
  const candidate: StoredDeduplicationReportDoc = {
    version: 1,
    algorithmVersion: DEDUPE_ALGORITHM_VERSION,
    libraryId: 'lib-1',
    catalogFingerprint: '2026-01-01T00:00:00.000Z:10:none',
    summary: {
      totalClusters: 1,
      authorClusterCount: 1,
      bookClusterCount: 0,
      highConfidenceCount: 1,
      scannedBooks: 10,
      uniqueAuthors: 6,
    },
    clusters: [
      {
        id: 'author:p g wodehouse',
        kind: 'author',
        clusterSignature: 'author:p g wodehouse:P. G. Wodehouse|PG Wodehouse',
        canonicalKey: 'p g wodehouse',
        confidence: 99,
        tier: 1,
        reason: 'Initials & Punctuation',
        recommendedWinnerId: 'P. G. Wodehouse',
        recommendedCanonical: 'P. G. Wodehouse',
        isSynthesizedRecommendation: false,
        isAutoResolvable: true,
        totalBooks: 5,
        booksToUpdateCount: 2,
        willPropagateAuthorBio: true,
        bioRecipientCount: 2,
        rescueSummary: ['Shares Author Bio to 2 books'],
        candidates: [
          {
            id: 'P. G. Wodehouse',
            rawName: 'P. G. Wodehouse',
            bookCount: 3,
            bookIds: ['b1', 'b2', 'b3'],
            hasAuthorBio: true,
            isRecommended: true,
            isSynthesized: false,
            sampleBooks: [{id: 'b1', title: 'Right Ho, Jeeves'}],
          },
          {
            id: 'PG Wodehouse',
            rawName: 'PG Wodehouse',
            bookCount: 2,
            bookIds: ['b4', 'b5'],
            hasAuthorBio: false,
            isRecommended: false,
            isSynthesized: false,
            sampleBooks: [{id: 'b4', title: 'Carry On, Jeeves'}],
          },
        ],
      },
    ],
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  return validateFirestoreReadPayload(
    storedDeduplicationReportDocSchema,
    candidate,
    {
      entity: 'StoredDeduplicationReportDoc',
      documentPath: 'libraries/lib-1/computed/duplicates',
      operation: 'read',
    },
  );
}
