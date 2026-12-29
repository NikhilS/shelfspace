/**
 * @fileoverview Architectural schema compliance test suite (`src/lib/schema.test.ts`).
 * Iterates through all persisted Firestore collections and subcollections to verify:
 * 1. Every collection has a registered `.strict()` Zod schema in `STORED_DOCUMENT_SCHEMAS`.
 * 2. Every collection's typed Firestore converter (`fromFirestore` / `toFirestore*`)
 *    produces and parses documents that strictly conform to its Zod schema.
 * 3. Simulated Firestore collection/subcollection snapshot traversals validate 100%
 *    of documents and immediately reject schema drift (unknown fields, type mismatches,
 *    or legacy embedded fields).
 * 4. Every `.collection('<name>')` call in `src/server/**` maps to a known,
 *    schema-governed collection, preventing unvalidated collections from being introduced.
 */
import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  SchemaValidationError,
  stripFirestoreSentinels,
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../schemas/common';
import {
  STORED_DOCUMENT_SCHEMAS,
  buildValidStoredAllowedDuplicateFixture,
  buildValidStoredAllowlistFixture,
  buildValidStoredBookDetailsFixture,
  buildValidStoredBookFixture,
  buildValidStoredBookTombstoneFixture,
  buildValidStoredConstellationTopologyFixture,
  buildValidStoredDeduplicationReportFixture,
  buildValidStoredEnrichmentJobFixture,
  buildValidStoredGeolocationFixture,
  buildValidStoredLibraryFixture,
  buildValidStoredOauthAuthCodeFixture,
  buildValidStoredOauthClientFixture,
  buildValidStoredOauthTokenFixture,
  buildValidStoredPickOfTheDayCacheFixture,
  buildValidStoredReadingStateFixture,
  buildValidStoredRecommendationsCacheFixture,
  buildValidStoredReviewFixture,
  buildValidStoredStagedBookFixture,
  buildValidStoredUserProfileFixture,
  buildValidStoredWaitlistFixture,
  type StoredCollectionName,
} from '../schemas/schemaCompliance';
import {allowlistDocConverter} from '../server/auth/allowlistService';
import {waitlistDocConverter} from '../server/auth/waitlistService';
import {
  bookDetailsDocConverter,
  bookDocConverter,
  partitionCreatePayload,
} from '../server/services/book/bookPartitioner';
import {reviewDocConverter} from '../server/services/book/bookReviewService';
import {bookTombstoneConverter} from '../server/services/book/bookTombstoneLedger';
import {constellationTopologyConverter} from '../server/services/book/constellationTopologyService';
import {readingStateConverter} from '../server/services/book/readingStateLedger';
import {enrichmentJobConverter} from '../server/services/enrichment-job-coordinator';
import {pickOfTheDayCacheConverter} from '../server/services/gemini/pickOfTheDayCache';
import {geolocationCacheConverter} from '../server/services/geolocation';
import {
  allowedDuplicateConverter,
  deduplicationReportConverter,
} from '../server/services/deduplication';
import {libraryDocConverter} from '../server/services/library/libraryCrudService';
import {recommendationCacheConverter} from '../server/services/recommendations/recommendationCache';
import {stagedBookDocConverter} from '../server/services/staging';
import {
  oauthAuthCodeDocConverter,
  oauthClientDocConverter,
  oauthTokenDocConverter,
} from '../server/services/oauth';
import {userProfileConverter} from '../server/services/userService';

interface SimulatedFirestoreDocSnapshot {
  id: string;
  documentPath: string;
  data: () => Record<string, unknown>;
}

interface CollectionVerificationSpec {
  collection: StoredCollectionName;
  firestorePathPattern: string;
  snapshots: SimulatedFirestoreDocSnapshot[];
  parseWithConverter: (snapshot: SimulatedFirestoreDocSnapshot) => unknown;
  createWritePayload: () => Record<string, unknown>;
}

function createFakeFirestoreTimestamp(isoString: string): {toDate: () => Date} {
  return {
    toDate: () => new Date(isoString),
  };
}

function collectServerSourceFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, {withFileTypes: true});
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectServerSourceFiles(fullPath));
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.ts') &&
      !entry.name.endsWith('.test.ts')
    ) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('Firestore Collection Schema Architecture (src/lib/schema.test.ts)', () => {
  const fixedIso = '2026-01-15T12:00:00.000Z';
  const fakeTimestamp = createFakeFirestoreTimestamp(fixedIso);

  const collectionSpecs: CollectionVerificationSpec[] = [
    {
      collection: 'users',
      firestorePathPattern: '/users/{userId}',
      snapshots: [
        {
          id: 'user-1',
          documentPath: '/users/user-1',
          data: () => ({
            ...buildValidStoredUserProfileFixture({uid: 'user-1'}),
            createdAt: fakeTimestamp,
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        userProfileConverter.fromFirestore(snap.id, snap.data()),
      createWritePayload: () =>
        userProfileConverter.toCreatePayload({
          uid: 'user-1',
          email: 'ada@example.com',
          displayName: 'Ada Lovelace',
          photoURL: 'https://example.com/ada.jpg',
        }),
    },
    {
      collection: 'readingStates',
      firestorePathPattern: '/users/{userId}/readingStates/{stateKey}',
      snapshots: [
        {
          id: 'book:lib-1:book-1',
          documentPath: '/users/user-1/readingStates/book:lib-1:book-1',
          data: () => ({
            ...buildValidStoredReadingStateFixture({
              id: 'book:lib-1:book-1',
              userId: 'user-1',
            }),
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        readingStateConverter.fromFirestore(snap.id, snap.data(), 'user-1'),
      createWritePayload: () => {
        const {payload} = readingStateConverter.toUpsertDoc({
          userId: 'user-1',
          bookId: 'book-1',
          libraryId: 'lib-1',
          isbn: '9780140449136',
          status: 'reading',
          rating: 5,
          bookData: {
            title: 'The Odyssey',
            author: 'Homer',
            isbn: '9780140449136',
          },
        });
        return payload as unknown as Record<string, unknown>;
      },
    },
    {
      collection: 'libraries',
      firestorePathPattern: '/libraries/{libraryId}',
      snapshots: [
        {
          id: 'lib-1',
          documentPath: '/libraries/lib-1',
          data: () => ({
            ...buildValidStoredLibraryFixture({id: 'lib-1', ownerId: 'user-1'}),
            createdAt: fakeTimestamp,
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        libraryDocConverter.fromFirestore(snap.id, snap.data(), 'user-1'),
      createWritePayload: () => ({
        ...buildValidStoredLibraryFixture({id: 'lib-1', ownerId: 'user-1'}),
      }),
    },
    {
      collection: 'books',
      firestorePathPattern: '/libraries/{libraryId}/books/{bookId}',
      snapshots: [
        {
          id: 'book-1',
          documentPath: '/libraries/lib-1/books/book-1',
          data: () => ({
            ...buildValidStoredBookFixture({id: 'book-1'}),
            addedAt: fakeTimestamp,
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        bookDocConverter.fromFirestore(snap.id, snap.data(), snap.documentPath),
      createWritePayload: () => {
        const {cleanCore} = partitionCreatePayload(
          {
            title: 'Notes on the Analytical Engine',
            author: 'Ada Lovelace',
            isbn: '9780140449136',
            primaryGenre: 'Science',
          },
          'book-1',
          'user-1',
          fixedIso,
        );
        return cleanCore;
      },
    },
    {
      collection: 'bookDetails',
      firestorePathPattern: '/libraries/{libraryId}/bookDetails/{bookId}',
      snapshots: [
        {
          id: 'book-1',
          documentPath: '/libraries/lib-1/bookDetails/book-1',
          data: () => ({
            ...buildValidStoredBookDetailsFixture(),
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        bookDetailsDocConverter.fromFirestore(
          snap.id,
          snap.data(),
          snap.documentPath,
        ),
      createWritePayload: () =>
        bookDetailsDocConverter.toFirestoreWrite(
          'book-1',
          {
            ...buildValidStoredBookDetailsFixture(),
          },
          'create',
          '/libraries/lib-1/bookDetails/book-1',
        ),
    },
    {
      collection: 'stagedBooks',
      firestorePathPattern: '/libraries/{libraryId}/stagedBooks/{stagedBookId}',
      snapshots: [
        {
          id: 'staged-1',
          documentPath: '/libraries/lib-1/stagedBooks/staged-1',
          data: () => ({
            ...buildValidStoredStagedBookFixture({id: 'staged-1'}),
            createdAt: fakeTimestamp,
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        stagedBookDocConverter.fromFirestore(
          snap.id,
          snap.data(),
          snap.documentPath,
        ),
      createWritePayload: () =>
        stagedBookDocConverter.toFirestoreWrite(
          'staged-1',
          {
            ...buildValidStoredStagedBookFixture({
              id: 'staged-1',
              createdAt: fixedIso,
              updatedAt: fixedIso,
            }),
          },
          'create',
          '/libraries/lib-1/stagedBooks/staged-1',
        ),
    },
    {
      collection: 'reviews',
      firestorePathPattern:
        '/libraries/{libraryId}/books/{bookId}/reviews/{userId}',
      snapshots: [
        {
          id: 'user-1',
          documentPath: '/libraries/lib-1/books/book-1/reviews/user-1',
          data: () => ({
            ...buildValidStoredReviewFixture({id: 'user-1', userId: 'user-1'}),
            createdAt: fakeTimestamp,
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        reviewDocConverter.fromFirestore(snap.id, snap.data()),
      createWritePayload: () => ({
        id: 'user-1',
        ...reviewDocConverter.toFirestoreWrite({
          userId: 'user-1',
          userName: 'Ada Lovelace',
          rating: 5,
          text: 'Essential foundational work.',
        }),
      }),
    },
    {
      collection: 'allowedDuplicates',
      firestorePathPattern:
        '/libraries/{libraryId}/allowedDuplicates/{allowedId}',
      snapshots: [
        {
          id: 'dup-1',
          documentPath: '/libraries/lib-1/allowedDuplicates/dup-1',
          data: () => ({
            ...buildValidStoredAllowedDuplicateFixture({id: 'dup-1'}),
            createdAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        allowedDuplicateConverter.fromFirestore('lib-1', snap.id, snap.data()),
      createWritePayload: () => ({
        id: 'dup-1',
        ...allowedDuplicateConverter.toFirestoreWrite('lib-1', 'dup-1', [
          'book-1',
          'book-2',
        ]),
      }),
    },
    {
      collection: 'jobs',
      firestorePathPattern: '/libraries/{libraryId}/jobs/{jobId}',
      snapshots: [
        {
          id: 'job-1',
          documentPath: '/libraries/lib-1/jobs/job-1',
          data: () => ({
            ...buildValidStoredEnrichmentJobFixture({id: 'job-1'}),
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        enrichmentJobConverter.fromFirestore('lib-1', snap.id, snap.data()),
      createWritePayload: () => ({
        ...enrichmentJobConverter.toFirestoreWrite('lib-1', 'job-1', {
          ownerUid: 'user-1',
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
          startedAt: 1735689600000,
          updatedAtMs: 1735689605000,
          updatedAt: fixedIso,
        }),
      }),
    },
    {
      collection: 'tombstones',
      firestorePathPattern: '/libraries/{libraryId}/tombstones/{bookId}',
      snapshots: [
        {
          id: 'book-1',
          documentPath: '/libraries/lib-1/tombstones/book-1',
          data: () => ({
            ...buildValidStoredBookTombstoneFixture({
              id: 'book-1',
              bookId: 'book-1',
            }),
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        bookTombstoneConverter.fromFirestore('lib-1', snap.id, snap.data()),
      createWritePayload: () => ({
        ...bookTombstoneConverter.toFirestoreWrite('lib-1', 'book-1', {
          deletedAtMs: 1735689600000,
          deletedBy: 'user-1',
          updatedAt: fixedIso,
        }),
      }),
    },
    {
      collection: 'allowlist',
      firestorePathPattern: '/appSettings/allowlist/users/{email}',
      snapshots: [
        {
          id: 'ada@example.com',
          documentPath: '/appSettings/allowlist/users/ada@example.com',
          data: () => ({
            ...buildValidStoredAllowlistFixture({email: 'ada@example.com'}),
            addedAt: fakeTimestamp,
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        allowlistDocConverter.fromFirestore(snap.id, snap.data()),
      createWritePayload: () =>
        allowlistDocConverter.toFirestoreWrite('ada@example.com', {
          role: 'user',
          hasAiPlan: true,
          isCreate: true,
        }),
    },
    {
      collection: 'waitlist',
      firestorePathPattern: '/appSettings/waitlist/entries/{email}',
      snapshots: [
        {
          id: 'babbage@example.com',
          documentPath: '/appSettings/waitlist/entries/babbage@example.com',
          data: () => ({
            ...buildValidStoredWaitlistFixture({email: 'babbage@example.com'}),
            requestedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        waitlistDocConverter.fromFirestore(snap.id, snap.data()),
      createWritePayload: () =>
        waitlistDocConverter.toFirestoreWrite(
          'babbage@example.com',
          buildValidStoredWaitlistFixture({email: 'babbage@example.com'}),
          'create',
        ),
    },
    {
      collection: 'geolocationCache',
      firestorePathPattern: '/geolocationCache/{locationKey}',
      snapshots: [
        {
          id: 'london_uk',
          documentPath: '/geolocationCache/london_uk',
          data: () => ({
            ...buildValidStoredGeolocationFixture({id: 'london_uk'}),
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        geolocationCacheConverter.fromFirestore(snap.id, snap.data()),
      createWritePayload: () =>
        geolocationCacheConverter.toFirestoreWrite('london_uk', {
          name: 'London, UK',
          lat: 51.5074,
          lng: -0.1278,
          updatedAt: fixedIso,
        }),
    },
    {
      collection: 'oauthClients',
      firestorePathPattern: '/oauthClients/{clientId}',
      snapshots: [
        {
          id: 'bk_client_fixture1',
          documentPath: '/oauthClients/bk_client_fixture1',
          data: () => ({
            ...buildValidStoredOauthClientFixture({id: 'bk_client_fixture1'}),
            createdAt: fakeTimestamp,
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        oauthClientDocConverter.fromFirestore(
          snap.id,
          snap.data(),
          snap.documentPath,
        ),
      createWritePayload: () =>
        oauthClientDocConverter.toFirestoreWrite(
          'bk_client_fixture1',
          buildValidStoredOauthClientFixture({
            id: 'bk_client_fixture1',
            createdAt: fixedIso,
            updatedAt: fixedIso,
          }),
          'create',
          '/oauthClients/bk_client_fixture1',
        ),
    },
    {
      collection: 'oauthAuthCodes',
      firestorePathPattern: '/oauthAuthCodes/{codeHash}',
      snapshots: [
        {
          id: 'c'.repeat(64),
          documentPath: `/oauthAuthCodes/${'c'.repeat(64)}`,
          data: () => ({
            ...buildValidStoredOauthAuthCodeFixture({id: 'c'.repeat(64)}),
            createdAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        oauthAuthCodeDocConverter.fromFirestore(
          snap.id,
          snap.data(),
          snap.documentPath,
        ),
      createWritePayload: () =>
        oauthAuthCodeDocConverter.toFirestoreWrite(
          'c'.repeat(64),
          buildValidStoredOauthAuthCodeFixture({
            id: 'c'.repeat(64),
            createdAt: fixedIso,
          }),
          'create',
          `/oauthAuthCodes/${'c'.repeat(64)}`,
        ),
    },
    {
      collection: 'oauthTokens',
      firestorePathPattern: '/oauthTokens/{tokenHash}',
      snapshots: [
        {
          id: 'd'.repeat(64),
          documentPath: `/oauthTokens/${'d'.repeat(64)}`,
          data: () => ({
            ...buildValidStoredOauthTokenFixture({id: 'd'.repeat(64)}),
            createdAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        oauthTokenDocConverter.fromFirestore(
          snap.id,
          snap.data(),
          snap.documentPath,
        ),
      createWritePayload: () =>
        oauthTokenDocConverter.toFirestoreWrite(
          'd'.repeat(64),
          buildValidStoredOauthTokenFixture({
            id: 'd'.repeat(64),
            createdAt: fixedIso,
          }),
          'create',
          `/oauthTokens/${'d'.repeat(64)}`,
        ),
    },
    {
      collection: 'constellationTopology',
      firestorePathPattern: '/libraries/{libraryId}/computed/constellation',
      snapshots: [
        {
          id: 'constellation',
          documentPath: '/libraries/lib-1/computed/constellation',
          data: () => ({
            ...buildValidStoredConstellationTopologyFixture(),
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        constellationTopologyConverter.fromFirestore(
          snap.data(),
          snap.documentPath,
        ),
      createWritePayload: () =>
        constellationTopologyConverter.toFirestoreWrite(
          buildValidStoredConstellationTopologyFixture({updatedAt: fixedIso}),
          '/libraries/lib-1/computed/constellation',
        ),
    },
    {
      collection: 'deduplicationReport',
      firestorePathPattern: '/libraries/{libraryId}/computed/duplicates',
      snapshots: [
        {
          id: 'duplicates',
          documentPath: '/libraries/lib-1/computed/duplicates',
          data: () => ({
            ...buildValidStoredDeduplicationReportFixture(),
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        deduplicationReportConverter.fromFirestore('lib-1', snap.data()),
      createWritePayload: () =>
        deduplicationReportConverter.toFirestoreWrite(
          'lib-1',
          buildValidStoredDeduplicationReportFixture({updatedAt: fixedIso}),
        ),
    },
    {
      collection: 'recommendationsCache',
      firestorePathPattern: '/users/{userId}/computed/recommendations',
      snapshots: [
        {
          id: 'recommendations',
          documentPath: '/users/user-1/computed/recommendations',
          data: () => ({
            ...buildValidStoredRecommendationsCacheFixture(),
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        recommendationCacheConverter.fromFirestore('user-1', snap.data()),
      createWritePayload: () =>
        recommendationCacheConverter.toFirestoreWrite(
          'user-1',
          buildValidStoredRecommendationsCacheFixture({updatedAt: fixedIso}),
        ),
    },
    {
      collection: 'pickOfTheDayCache',
      firestorePathPattern: '/users/{userId}/computed/pickOfTheDay',
      snapshots: [
        {
          id: 'pickOfTheDay',
          documentPath: '/users/user-1/computed/pickOfTheDay',
          data: () => ({
            ...buildValidStoredPickOfTheDayCacheFixture(),
            updatedAt: fakeTimestamp,
          }),
        },
      ],
      parseWithConverter: snap =>
        pickOfTheDayCacheConverter.fromFirestore('user-1', snap.data()),
      createWritePayload: () =>
        pickOfTheDayCacheConverter.toFirestoreWrite(
          'user-1',
          buildValidStoredPickOfTheDayCacheFixture({updatedAt: fixedIso}),
        ),
    },
  ];

  it('covers 100% of registered collections in STORED_DOCUMENT_SCHEMAS', () => {
    const registeredCollections = Object.keys(STORED_DOCUMENT_SCHEMAS).sort();
    const specCollections = collectionSpecs.map(s => s.collection).sort();

    expect(specCollections).toEqual(registeredCollections);
    expect(registeredCollections.length).toBe(20);
  });

  it('iterates through every Firestore collection snapshot and verifies converter output matches its strict Zod schema', () => {
    for (const spec of collectionSpecs) {
      const schema = STORED_DOCUMENT_SCHEMAS[spec.collection];
      expect(schema).toBeDefined();

      for (const snapshot of spec.snapshots) {
        const hydratedDoc = spec.parseWithConverter(snapshot);

        const validatedRead = validateFirestoreReadPayload(
          schema,
          hydratedDoc,
          {
            entity: spec.collection,
            documentPath: snapshot.documentPath,
            operation: 'read',
          },
        );
        expect(validatedRead).toEqual(hydratedDoc);

        const writePayload = spec.createWritePayload();
        const writeCheck = validateFirestoreWritePayload(schema, writePayload, {
          entity: spec.collection,
          documentPath: snapshot.documentPath,
          operation: 'upsert',
        });
        expect(writeCheck.success).toBe(true);

        const strippedWrite = stripFirestoreSentinels(writePayload);
        const directParse = schema.safeParse(strippedWrite);
        expect(
          directParse.success,
          `Collection '${spec.collection}' write payload failed direct schema.safeParse`,
        ).toBe(true);
      }
    }
  });

  it('rejects schema drift (shadow fields, corrupted field types, and legacy leaked fields) across every collection', () => {
    for (const spec of collectionSpecs) {
      const schema = STORED_DOCUMENT_SCHEMAS[spec.collection];
      const baseSnapshot = spec.snapshots[0];

      const driftedSnapshot: SimulatedFirestoreDocSnapshot = {
        ...baseSnapshot,
        data: () => ({
          ...baseSnapshot.data(),
          unregisteredDriftField: 'should-fail-strict-zod-parse',
        }),
      };

      expect(
        () => spec.parseWithConverter(driftedSnapshot),
        `Collection '${spec.collection}' at ${spec.firestorePathPattern} failed to reject unknown shadow field on read`,
      ).toThrow(SchemaValidationError);

      const driftedWrite = {
        ...spec.createWritePayload(),
        unregisteredDriftField: 'should-fail-strict-zod-write',
      };

      expect(
        () =>
          validateFirestoreWritePayload(schema, driftedWrite, {
            entity: spec.collection,
            documentPath: baseSnapshot.documentPath,
            operation: 'upsert',
          }),
        `Collection '${spec.collection}' at ${spec.firestorePathPattern} failed to reject unknown shadow field on write`,
      ).toThrow(SchemaValidationError);
    }
  });

  it('verifies that every .collection(...) call in src/server/** belongs to a schema-governed collection', () => {
    const serverDir = path.resolve(process.cwd(), 'src/server');
    const serverFiles = collectServerSourceFiles(serverDir);

    const allowedCollectionLiterals = new Set<string>([
      ...Object.keys(STORED_DOCUMENT_SCHEMAS),
      'appSettings',
      'computed',
      'entries',
      'appSettings/allowlist/users',
      'appSettings/waitlist/entries',
    ]);

    const collectionCallRegex = /\.collection\(\s*['"`]([^'"`]+)['"`]\s*\)/g;
    const discoveredCollections = new Set<string>();

    for (const filePath of serverFiles) {
      if (filePath.includes(`${path.sep}testing${path.sep}`)) {
        continue;
      }
      const content = fs.readFileSync(filePath, 'utf-8');
      let match = collectionCallRegex.exec(content);
      while (match !== null) {
        const colName = match[1];
        discoveredCollections.add(colName);
        const relPath = path.relative(process.cwd(), filePath);
        expect(
          allowedCollectionLiterals.has(colName),
          `Unregistered Firestore collection '${colName}' found in ${relPath}. Register a strict Zod schema in STORED_DOCUMENT_SCHEMAS before querying this collection.`,
        ).toBe(true);
        match = collectionCallRegex.exec(content);
      }
    }

    expect(discoveredCollections.size).toBeGreaterThan(0);
  });

  it('strictly rejects deprecated legacy fields on libraries and books while stripping retired heroImageUrl and validating nullable temporalMetadata', () => {
    const hydratedLib = libraryDocConverter.fromFirestore('lib-clean-1', {
      name: 'Historical Archive',
      ownerId: 'user-1',
      ownerName: 'Ada Lovelace',
      heroImageUrl: 'https://legacy.example.com/old-banner.png',
      heroConfig: {
        style: 'studio_poster',
        seed: 42,
        source: 'bundled',
        bundledIndex: 0,
        featured: [],
      },
      createdAt: fakeTimestamp,
    });

    expect(hydratedLib.id).toBe('lib-clean-1');
    expect('heroImageUrl' in hydratedLib).toBe(false);
    expect(hydratedLib.heroConfig?.style).toBe('studio_poster');

    expect(() =>
      libraryDocConverter.fromFirestore('lib-legacy-shared', {
        name: 'Historical Archive',
        ownerId: 'user-1',
        sharedWith: ['legacy@example.com'],
      }),
    ).toThrow(SchemaValidationError);

    // Invalid heroConfig shape is safely stripped during read hydration
    const strippedLegacyHeroLib = libraryDocConverter.fromFirestore(
      'lib-legacy-hero',
      {
        name: 'Legacy Hero Archive',
        ownerId: 'user-1',
        heroConfig: {
          style: 'vitsoe_rail',
          items: [],
          seed: 1,
        },
      },
    );
    expect(strippedLegacyHeroLib.heroConfig).toBeUndefined();

    const hydratedBook = bookDocConverter.fromFirestore(
      'book-clean-1',
      {
        title: 'The Monuments Men',
        author: 'Robert M. Edsel',
        isbn: '9781594630392',
        temporalMetadata: {
          isNonHistorical: false,
          startYear: null,
          endYear: null,
          eraName: null,
          rationale: null,
          lastSyncedAt: '2026-10-22T12:46:23.743Z',
        },
        addedAt: fakeTimestamp,
      },
      '/libraries/lib-1/books/book-clean-1',
    );

    expect(hydratedBook.id).toBe('book-clean-1');
    expect(hydratedBook.temporalMetadata?.startYear).toBeNull();
    expect(hydratedBook.temporalMetadata?.endYear).toBeNull();
    expect(hydratedBook.temporalMetadata?.eraName).toBeNull();
    expect(hydratedBook.temporalMetadata?.rationale).toBeNull();
    expect(hydratedBook.temporalMetadata?.lastSyncedAt).toBe(
      '2026-10-22T12:46:23.743Z',
    );

    expect(() =>
      bookDocConverter.fromFirestore(
        'book-legacy-fields',
        {
          title: 'The Monuments Men',
          author: 'Robert M. Edsel',
          genres: ['History', 'World War II'],
          description: 'Legacy embedded description field',
          temporalMetadata: {
            startYear: 1943,
            eraLabel: 'World War II',
          },
          geoMetadata: {
            locations: [
              {
                name: 'Paris',
                adminLevel: 'City',
                lat: 48.8566,
                lng: 2.3522,
              },
            ],
          },
          addedAt: fakeTimestamp,
        },
        '/libraries/lib-1/books/book-legacy-fields',
      ),
    ).toThrow(SchemaValidationError);

    expect(() =>
      validateFirestoreWritePayload(
        STORED_DOCUMENT_SCHEMAS.books,
        {
          ...buildValidStoredBookFixture({id: 'book-bad-write'}),
          genres: ['Forbidden Legacy Write'],
        },
        {
          entity: 'StoredBookDoc',
          documentPath: '/libraries/lib-1/books/book-bad-write',
          operation: 'create',
        },
      ),
    ).toThrow(SchemaValidationError);

    expect(() =>
      bookDocConverter.fromFirestore(
        'book-unknown-shadow',
        {
          title: 'The Monuments Men',
          author: 'Robert M. Edsel',
          unexpectedShadowField: 'should-fail-strict-parse',
          addedAt: fakeTimestamp,
        },
        '/libraries/lib-1/books/book-unknown-shadow',
      ),
    ).toThrow(SchemaValidationError);
  });
});
