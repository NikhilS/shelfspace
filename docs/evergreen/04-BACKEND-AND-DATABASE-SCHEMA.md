# Backend Architecture & Database Schema

> **Document Status:** Authoritative Backend & Database Specification  
> **Target Path:** `docs/evergreen/04-BACKEND-AND-DATABASE-SCHEMA.md`

---

## 1. Cloud Firestore Collection Hierarchy

The database follows a hierarchical subcollection structure designed to guarantee relational boundaries and enforce cascade deletions:

```
/users/{userId}
  ├── id: string (Firebase Auth UID)
  ├── email: string
  ├── displayName: string
  ├── photoURL: string
  ├── role: "admin" | "user"
  ├── createdAt: Timestamp
  └── /readingStates/{stateKey} (Subcollection - Pure User-Centric Reading Ledger)
        ├── id: "book:<LIBRARY_ID>:<BOOK_ID>" | "ext:<IDENTIFIER>" (Immutable canonical key)
        ├── userId: string (Firebase Auth UID)
        ├── keyType: "book" | "ext"
        ├── cleanIsbn?: string
        ├── bookId?: string
        ├── libraryId?: string
        ├── status: "unset" | "want_to_read" | "reading" | "finished" | "abandoned"
        ├── rating?: number (1 to 5 stars)
        ├── reviewText?: string
        ├── reviewedAt?: string (ISO-8601 timestamp)
        ├── startedAt?: string (ISO-8601 timestamp)
        ├── finishedAt?: string | null (ISO-8601 timestamp for manual reads; `null` for bulk-marked backlog reads)
        ├── readMarker?: "manual" | "bulk" | null (Provenance of `finished` status; `"bulk"` reads are excluded from 90-day recency momentum, "Finished <date>" badges, and future recaps)
        ├── readStatusReviewedAt?: string (ISO-8601 timestamp when last triaged in Have You Read It)
        ├── lastClientMutationId?: string (Idempotency token for offline outbox replay deduplication)
        ├── lastClientUpdatedAt?: string (Clamped causal client ISO-8601 timestamp for conservative LWW conflict resolution)
        ├── bookSnapshot?: MinimalBookStub (< 2KB fallback stub: title, author, isbn?, cleanIsbn?, coverUrl?, publishedDate?, primaryGenre?, series?, format?, libraryId?, libraryName?, bookId?, ownershipStatus?)
        └── updatedAt: string (Monotonic server Timestamp so incremental `books.sync` deltas never miss late-arriving offline replays)
  └── /computed/{docId} (Subcollection - User-scoped derived caches: `readingConstellation`, `recommendations`)

/libraries/{libraryId}  (Standard collections or deterministic virtual_{userId} personal reading shelf)
  ├── id: string
  ├── name: string
  ├── ownerId: string (UID of owner)
  ├── ownerName: string
  ├── isVirtual?: boolean (true for virtual_{userId} personal reading shelves)
  ├── access: { [email: string]: "owner" | "editor" | "viewer" }
  ├── collaboratorEmails: string[] (Lowercased collaborator emails for O(1) array-contains shared-library lookup)
  ├── heroConfig?: LibraryHeroConfig | null (Pre-rendered WebP renditions, inline LQIP placeholder, and featured books)
  ├── bookCount: number
  ├── createdAt: Timestamp / ISO date string
  ├── updatedAt: Timestamp / ISO date string
  │
  ├── /books/{bookId} (Subcollection - Lightweight catalog metadata, free of per-user state)
  │     ├── id: string
  │     ├── title: string
  │     ├── author: string
  │     ├── authorKey?: string (Canonical author key for `(authorKey ASC, addedAt DESC)` composite index)
  │     ├── isbn: string (10 or 13 digits)
  │     ├── cleanIsbn: string (Normalized digits + X for O(1) indexed lookup)
  │     ├── dedupeKey: string (Normalized "titleNorm::authorKey")
  │     ├── searchTokens: string[]
  │     ├── publishedDate: string
  │     ├── coverUrl: string
  │     ├── primaryGenre: string
  │     ├── primaryGenreLower?: string (Lowercased genre for case-insensitive indexed equality)
  │     ├── missingFlags?: Array<"cover" | "genre" | "synopsis" | "isbn" | "series" | "geo" | "temporal"> (Write-time missing metadata flags)
  │     ├── subgenres: string[]
  │     ├── isCustomPrimary: boolean
  │     ├── series: string
  │     ├── format: "physical" | "digital"
  │     ├── ownershipStatus?: "owned" | "unowned"
  │     ├── geoMetadata: { isNonEarth, lastSyncedAt, locations: [{ name, adminLevel, rationale, coordinates }] }
  │     ├── addedAt: Timestamp / ISO date string
  │     ├── addedBy: string (UID)
  │     └── /reviews/{userId} (Subcollection: deterministic 1-review-per-user social reviews with optional `lastClientMutationId` & `lastClientUpdatedAt` causal LWW metadata)
  │
  ├── /bookDetails/{bookId} (Subcollection - Heavy semantic data split 1-to-1 with Book)
  │     ├── synopsis: string (Full descriptive text, up to 32KB)
  │     ├── authorBio: string
  │     ├── clusterCoordinates: { x: number, y: number }
  │     └── embedding: number[] (Semantic vector embedding for clustering)
  │
  ├── /stagedBooks/{stagedBookId} (Subcollection: draft & OAuth-staged books awaiting curator approval)
  ├── /allowedDuplicates/{allowedId} (Subcollection: dismissed author variant & duplicate book groupings)
  ├── /jobs/{jobId} (Subcollection: durable multi-kind DAG enrichment job state, taskCounters, dagStages, lockedBookIds, settledTaskKeys, commitSeq/stageIndex, lease heartbeat & TTL expiresAt)
  ├── /tombstones/{bookId} (Subcollection: durable hard-delete tombstones with TTL expiresAt for incremental books.sync)
  ├── /computed/constellation (Document: cached library semantic constellation topology)
  └── /computed/duplicates (Document: cached unified author & book deduplication report + memoized Gemini adjudicationLedger)

/geolocationCache/{locationKey}
  ├── locationName: string
  ├── coordinates: { lat: number, lng: number }
  └── createdAt: Timestamp / ISO date string

/oauthClients/{clientId} (Registered OAuth 2.1 applications; confidential apps store scrypt secret hash + salt only; RFC 7591 public PKCE read-only clients set isPublicClient=true with no secret)
/oauthAuthCodes/{codeHash} (SHA-256 single-use PKCE S256 auth codes with TTL expiresAt)
/oauthTokens/{tokenHash} (SHA-256 opaque access/refresh tokens with TTL expiresAt)
/rateLimits/{windowKey} (Distributed sliding-window rate-limit counters with TTL expiresAt when RATE_LIMIT_STORE=firestore)

/appSettings
  ├── /allowlist/users/{email}: { email, role: "admin" | "user", hasAiPlan?: boolean, grantedAt, grantedBy }
  └── /waitlist/entries/{email}: { email, displayName, photoURL, status: "pending" | "approved" | "rejected", requestedAt }
```

---

## 2. The Core Data Invariants & "Dirty Dozen" Defense

Because Firestore is accessed via `firebase-admin` on the server, the backend TypeScript layer must strictly enforce all relational and security invariants:

| Invariant                  | Attack / Failure Mode                                | Backend Defense                                                                |
| :------------------------- | :--------------------------------------------------- | :----------------------------------------------------------------------------- |
| **No Orphaned Books**      | Creating books under a non-existent `libraryId`.     | Verify parent library exists prior to inserting books.                         |
| **Immutable Ownership**    | Changing `ownerId` during library update.            | Strip `ownerId` from update schemas; only owner can delete the library.        |
| **Shadow Field Injection** | Inserting hidden fields (e.g. `{ isAdmin: true }`).  | Parse all payloads with strict Zod schemas (`z.object(...).strict()`).         |
| **Denial of Wallet**       | Uploading $10\text{MB}$ title or summary string.     | Max string length bounds: `title: z.string().min(1).max(300)`.                 |
| **Duplicate ID Bombing**   | Submitting arrays of 50,000 duplicate IDs.           | Array length bounds: `z.array(...).max(500)`.                                  |
| **Type Poisoning**         | Setting dates/timestamps as booleans or raw numbers. | Parse with `z.coerce.date()` and write as Firestore `Timestamp`.               |
| **Subcollection Leaks**    | Reading books from unshared libraries.               | Mandatory ABAC verification before constructing Firestore subcollection query. |

---

## 3. Architecture/Data Models

> **Module Layout (`src/schemas/`):** All runtime Zod validation schemas are partitioned by domain inside `src/schemas/` (`agentKnowledge.ts`, `aip.ts`, `common.ts`, `book.ts`, `readingState.ts`, `library.ts`, `deduplication.ts`, `user.ts`, `enrichmentJob.ts`, `waitlist.ts`, `geolocation.ts`, `staging.ts`, `oauth.ts`, `constellation.ts`, `recommendation.ts`, `decisions.ts`, and `schemaCompliance.ts`). Under our Single-Barrel / No-Sibling-Shim rule ([`06-CODEBASE-STRUCTURE-AND-CONVENTIONS.md`](./06-CODEBASE-STRUCTURE-AND-CONVENTIONS.md)), always import schemas and validators directly from their domain module in `src/schemas/`.

### 3.1 Three-Layer Schema Taxonomy (100% Read/Write Compliance & AIP-203)

All 19 persisted domain schemas registered in `STORED_DOCUMENT_SCHEMAS` (`src/schemas/schemaCompliance.ts`, plus `/rateLimits` sliding-window counters when `RATE_LIMIT_STORE=firestore`) have canonical `.strict()` Zod definitions located in `src/schemas/` and enforce a strict three-layer separation between:

1. **Stored Document Schemas (`stored*DocSchema` / `Stored*Doc`):** The exact on-disk shape persisted in Cloud Firestore, validated on every read and write.
2. **Mutation & API Input Schemas (`*InputSchema` — AIP-203):** Strictly bounded request payloads accepted by tRPC v11 procedures that strip immutable server-owned and `OUTPUT_ONLY` Firestore index fields (`ownerId`, `createdAt`, `primaryGenreLower`, `missingFlags`, `cleanIsbn`, `authorKey`, `dedupeKey`, `searchTokens`, `enrichmentStatus`, `readingStatus`, `readMarker`).
3. **Hydrated Client DTOs (`src/types/`):** The domain models returned to the React application after server-side partitioning or ledger overlay (for example, merging `StoredBookDoc` + `StoredBookDetailsDoc` + the caller's `StoredUserReadingStateDoc`).

| Domain Entity / Store                                                  | Stored Document Schema (`src/schemas/`)                             | Typed Firestore Converter (`src/server/`)                                | Hydrated Client DTO (`src/types/`)                                                     |
| :--------------------------------------------------------------------- | :------------------------------------------------------------------ | :----------------------------------------------------------------------- | :------------------------------------------------------------------------------------- |
| **User Reading State** (`/users/{uid}/readingStates/{key}`)            | `storedUserReadingStateDocSchema` (`src/schemas/readingState.ts`)   | `readingStateConverter` (`readingStateLedger.ts`)                        | `UserReadingState`                                                                     |
| **Book Catalog** (`/libraries/{id}/books/{bookId}`)                    | `storedBookDocSchema` (`src/schemas/book.ts`)                       | `bookDocConverter` & `bookPartitioner.ts`                                | `Book` (merges `StoredBookDoc` + `StoredBookDetailsDoc` + overlaid `UserReadingState`) |
| **Heavy Book Details** (`/libraries/{id}/bookDetails/{bookId}`)        | `storedBookDetailsDocSchema` (`src/schemas/book.ts`)                | `bookDetailsDocConverter` & `bookPartitioner.ts`                         | `BookDetailsPayload`                                                                   |
| **Book Review** (`/books/{bookId}/reviews/{userId}`)                   | `storedReviewDocSchema` (`src/schemas/book.ts`)                     | `reviewDocConverter` (`bookReviewService.ts`)                            | `BookReviewRecord`                                                                     |
| **Library** (`/libraries/{libraryId}`)                                 | `storedLibraryDocSchema` (`src/schemas/library.ts`)                 | `libraryDocConverter` (`libraryCrudService.ts`)                          | `Library` / `LibraryApiRecord`                                                         |
| **Allowed Duplicates** (`/libraries/{id}/allowedDuplicates/{groupId}`) | `storedAllowedDuplicateDocSchema` (`src/schemas/library.ts`)        | `allowedDuplicateConverter` (`deduplication/allowedDuplicatesStore.ts`)  | `StoredAllowedDuplicateDoc`                                                            |
| **Deduplication Report** (`/libraries/{id}/computed/duplicates`)       | `storedDeduplicationReportDocSchema` (`src/schemas/deduplication.ts`) | `deduplicationReportConverter` (`deduplication/deduplicationReportCache.ts`) | `StoredDeduplicationReportDoc`                                                     |
| **Enrichment Job** (`/libraries/{id}/jobs/{jobId}`)                    | `storedEnrichmentJobDocSchema` (`src/schemas/enrichmentJob.ts`)     | `enrichmentJobConverter` (`enrichment-job-coordinator/jobStore.ts`)      | `EnrichmentJobProgress`                                                                |
| **Delete Tombstone** (`/libraries/{id}/tombstones/{bookId}`)           | `storedBookTombstoneDocSchema` (`src/schemas/book.ts`)              | `bookTombstoneDocConverter` (`bookTombstoneLedger.ts`)                   | `string` (`deletedBookIds`)                                                            |
| **User Profile** (`/users/{userId}`)                                   | `storedUserProfileDocSchema` (`src/schemas/user.ts`)                | `userProfileConverter` (`userService.ts`)                                | `UserProfile`                                                                          |
| **Access Allowlist** (`/appSettings/allowlist/users/{email}`)          | `storedAllowlistUserDocSchema` (`src/schemas/waitlist.ts`)          | `allowlistDocConverter` (`allowlistService.ts`)                          | `StoredAllowlistUserDoc`                                                               |
| **Access Waitlist** (`/appSettings/waitlist/entries/{email}`)          | `storedWaitlistEntryDocSchema` (`src/schemas/waitlist.ts`)          | `waitlistDocConverter` (`waitlistService.ts`)                            | `WaitlistEntry`                                                                        |
| **Geolocation Cache** (`/geolocationCache/{slug}`)                     | `storedGeolocationCacheDocSchema` (`src/schemas/geolocation.ts`)    | `geolocationCacheConverter` (`geolocation.ts`)                           | `GeolocationCoordinates`                                                               |
| **Staged Book** (`/libraries/{id}/stagedBooks/{stagedBookId}`)         | `storedStagedBookDocSchema` (`src/schemas/staging.ts`)              | `stagedBookDocConverter` (`stagingService.ts`)                           | `StagedBook`                                                                           |
| **OAuth Client** (`/oauthClients/{clientId}`)                          | `storedOauthClientDocSchema` (`src/schemas/oauth.ts`)               | `oauthClientDocConverter` (`oauthConverters.ts`)                         | `OauthClientSummary`                                                                   |
| **OAuth Auth Code** (`/oauthAuthCodes/{codeHash}`)                     | `storedOauthAuthCodeDocSchema` (`src/schemas/oauth.ts`)             | `oauthAuthCodeDocConverter` (`oauthConverters.ts`)                       | Internal OAuth exchange record                                                         |
| **OAuth Token** (`/oauthTokens/{tokenHash}`)                           | `storedOauthTokenDocSchema` (`src/schemas/oauth.ts`)                | `oauthTokenDocConverter` (`oauthConverters.ts`)                          | Opaque bearer access / refresh token                                                   |
| **Constellation Topology** (`.../computed/{constellation,readingConstellation}`) | `storedConstellationTopologyDocSchema` (`src/schemas/constellation.ts`) | `constellationTopologyConverter` (`constellationTopologyService.ts`) | Cached 2D UMAP/K-Means cluster topology                                                |
| **Recommendations Cache** (`/users/{uid}/computed/recommendations`)    | `storedRecommendationsCacheDocSchema` (`src/schemas/recommendation.ts`) | `recommendationCacheConverter` (`recommendationCache.ts`)            | Cached 3-pillar Suggested Next Reads payload                                           |

---

### 3.2 How to Use the Schemas (`src/schemas/`)

#### Defining or Extending a Stored Document Schema

Every persisted document schema in `src/schemas/` must:

- Use `z.object({...}).strict()` so unknown keys are rejected immediately.
- Bound every string (`.min()` / `.max()`), number (`.min()` / `.max()`), and array (`.max()`) to prevent Denial-of-Wallet payloads.
- Reuse shared security primitives from `src/schemas/common.ts` (`safeIdSchema`, `safeEmailSchema`, `safeUrlSchema`) and date/metadata primitives from `src/schemas/book.ts` (`firestoreDateSchema`, `bookGeoMetadataSchema`, `bookTemporalMetadataSchema`).
- Register the stored schema in `STORED_DOCUMENT_SCHEMAS` and provide a typed `buildValidStored*Fixture` helper in `src/schemas/schemaCompliance.ts`.

```typescript
import {z} from 'zod';
import {safeIdSchema} from './common';
import {firestoreDateSchema} from './book';

export const storedAllowedDuplicateDocSchema = z
  .object({
    id: safeIdSchema,
    bookIds: z.array(safeIdSchema).min(2).max(50),
    createdAt: firestoreDateSchema.optional(),
    updatedAt: firestoreDateSchema.optional(),
  })
  .strict();

export type StoredAllowedDuplicateDoc = z.infer<
  typeof storedAllowedDuplicateDocSchema
>;
```

#### Shared Runtime Validation Helpers (`src/schemas/common.ts`)

Never call raw `.parse()` without context or cast Firestore data with `as`. Always use the three context-aware validation helpers in `src/schemas/common.ts`:

1. **`validateIncomingApiData(schema, data, context)`**: Validates external or client-supplied payloads before business logic runs. Throws a `SchemaValidationError` with structured `issues` (`path`, `message`, `code`) on failure.
2. **`validateFirestoreReadPayload(schema, data, context)`**: Used inside `fromFirestore` converters (and disk cache loaders) to validate every raw document snapshot against its `stored*DocSchema` (`.strict()`). Throws a `SchemaValidationError` immediately if a stored document is malformed or contains unexpected legacy/shadow fields.
3. **`validateFirestoreWritePayload(schema, payload, context)`**: Used inside `toCreatePayload` / `toUpdatePayload` / `toFirestoreWrite` converter methods prior to calling `.set()` or `.update()`. Automatically strips `firebase-admin/firestore` `FieldValue` sentinels (`FieldValue.serverTimestamp()`, `FieldValue.delete()`, `FieldValue.increment()`, `FieldValue.arrayUnion()`) and dot-notation keys on a validation clone before running `.strict()` validation (`strict: true` by default), while returning the original sentinel-bearing payload for Firestore persistence.

#### Using Schema-Validated Fixtures in Tests (`src/schemas/schemaCompliance.ts`)

Because `fromFirestore` enforces strict Zod validation on every read, unit and integration tests that mock Firestore `doc.data()` snapshots must return schema-compliant payloads. Always construct mock documents using the typed fixture builders in `src/schemas/schemaCompliance.ts`:

```typescript
import {
  buildValidStoredBookFixture,
  buildValidStoredLibraryFixture,
} from '../../schemas/schemaCompliance';

const mockLibrary = buildValidStoredLibraryFixture({
  id: 'lib-1',
  name: 'Archival Collection',
  ownerId: 'user-1',
});

const mockBook = buildValidStoredBookFixture({
  id: 'book-1',
  title: 'The Making of the English Working Class',
  author: 'E. P. Thompson',
});
```

---

### 3.3 The Firestore Converter Patterns

Every server service that reads or writes to `getAdminDb()` must encapsulate serialization, timestamp normalization, and strict Zod validation inside a dedicated `*Converter` object. Direct `doc.data() as SomeType` casts and unvalidated `docRef.set(...)` / `docRef.update(...)` calls are forbidden.

#### Canonical Converter Structure (`fromFirestore`, `toCreatePayload`, `toUpdatePayload`)

1. **Read Path (`fromFirestore`):**
   - Normalize Firestore `Timestamp` instances (`toDate().toISOString()`) via `normalizeFirestoreTimestamp`.
   - Inject the canonical document `id` / `uid` from the snapshot reference and strip `undefined` keys.
   - Pass the candidate object through `validateFirestoreReadPayload(stored*DocSchema, candidate, {entity, documentPath, operation: 'read'})`.
2. **Create / Upsert Path (`toCreatePayload` / `toFirestoreWrite`):**
   - Construct the write payload, attaching server-authoritative fields such as `FieldValue.serverTimestamp()`.
   - Validate the full payload with `validateFirestoreWritePayload(stored*DocSchema, payload, {entity, documentPath, operation: 'create'})`.
3. **Partial Update Path (`toUpdatePayload`):**
   - Construct the patch payload (which may include `FieldValue.serverTimestamp()` or `FieldValue.delete()`).
   - Validate against `stored*DocSchema.partial()` via `validateFirestoreWritePayload(stored*DocSchema.partial(), payload, {entity, documentPath, operation: 'update'})`.

```typescript
import {FieldValue} from 'firebase-admin/firestore';
import {
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../schemas/common';
import {
  storedUserProfileDocSchema,
  type UserProfile,
} from '../../schemas/user';
import {normalizeFirestoreTimestamp} from './book';

export const userProfileConverter = {
  toCreatePayload(user: {
    uid: string;
    email?: string;
    displayName?: string;
    photoURL?: string;
  }) {
    const payload = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || '',
      photoURL: user.photoURL || '',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    validateFirestoreWritePayload(storedUserProfileDocSchema, payload, {
      entity: 'StoredUserProfileDoc',
      documentPath: `/users/${user.uid}`,
      operation: 'create',
    });
    return payload;
  },

  toUpdatePayload(
    uid: string,
    patch: {email?: string; displayName?: string; photoURL?: string},
  ) {
    const payload = {
      ...patch,
      updatedAt: FieldValue.serverTimestamp(),
    };
    validateFirestoreWritePayload(
      storedUserProfileDocSchema.partial(),
      payload,
      {
        entity: 'StoredUserProfileDoc',
        documentPath: `/users/${uid}`,
        operation: 'update',
      },
    );
    return payload;
  },

  fromFirestore(uid: string, raw: Record<string, unknown>): UserProfile {
    const candidate: Record<string, unknown> = {
      ...raw,
      uid,
      createdAt: normalizeFirestoreTimestamp(raw.createdAt),
      updatedAt: normalizeFirestoreTimestamp(raw.updatedAt),
    };
    for (const key of Object.keys(candidate)) {
      if (candidate[key] === undefined) {
        delete candidate[key];
      }
    }
    return validateFirestoreReadPayload(storedUserProfileDocSchema, candidate, {
      entity: 'StoredUserProfileDoc',
      documentPath: `/users/${uid}`,
      operation: 'read',
    });
  },
};
```

#### Specialized Multi-Collection Converter Patterns

- **Partitioned Book Persistence (`src/server/services/book/bookPartitioner.ts`):** Splits a single domain `Book` into lightweight catalog metadata (`storedBookDocSchema` at `/libraries/{libraryId}/books/{bookId}`, including computed index fields `authorKey`, `cleanIsbn`, `dedupeKey`, `searchTokens`, `primaryGenreLower`, and `missingFlags`) and heavy semantic details (`storedBookDetailsDocSchema` at `/libraries/{libraryId}/bookDetails/{bookId}` for `synopsis`, `authorBio`, `embedding`, and `clusterCoordinates`). Both partitions are independently validated via `validateFirestoreWritePayload` on write and `validateFirestoreReadPayload` on read before being merged into the client `Book` DTO.
- **Projected Bulk List Reads & Audited Fast-Read Path (`BOOK_LIST_PROJECTION_FIELDS`, `allowFastReadPath`):** `books.list`, `books.sync`, and `readingShelfHydrator` pass `.select(...BOOK_LIST_PROJECTION_FIELDS)` (or `fieldMask` on `db.getAll`) so catalog queries never deserialize oversized fields. On production bulk list loops (`1,000`-doc pages), `bookDocConverter.fromFirestore(..., {isPartialProjection: true, allowFastReadPath: true})` runs a lightweight structural key/type check on 19 of every 20 documents while auditing every 20th document (`5%`) with full strict Zod; development, Vitest suites, single-document reads (`books.get`), and 100% of writes always execute full strict Zod validation.
- **User-Centric Reading Ledger (`readingStateConverter` in `src/server/services/book/readingStateLedger.ts`):** Persists per-user reading state at `/users/{userId}/readingStates/{stateKey}` using an immutable canonical key (`book:<libraryId>:<bookId>` for library books, `ext:<identifier>` for standalone external tracks), embeds at most a `< 2KB` `MinimalBookStub`, hydrates live `books` + `bookDetails` via `db.getAll` in `getPersonalReadingShelf`, and uses `.select(...)` field projections when overlaying status onto catalog lists.
- **Precomputed Derived Caches (`constellationTopology`, `deduplicationReport`, `recommendationsCache`) & Short-TTL Bootstrap Cache (`src/server/services/userBootstrapCache.ts`):** Persisted under `/libraries/{libraryId}/computed/{constellation,duplicates}` and `/users/{userId}/computed/{readingConstellation,recommendations}` through strict converters (`constellationTopologyConverter`, `deduplicationReportConverter`, `recommendationCacheConverter`) so Constellation Map, Shelf Care Deduplication, and Suggested Next Reads hydrate instantaneously across cold starts without redundant UMAP runs, catalog scans, or Gemini calls. Writing constellation topologies updates `computed/constellation` without bumping `books.updatedAt`, avoiding spurious `books.sync` deltas. Short-lived user bootstrap payloads (`libraries.list` + reading states) coalesce via `userBootstrapCache.ts` with write-through invalidation on mutations.
- **Firebase Storage Spine Offloading (`uploadSpineDataUriToStorage` in `src/server/services/library/coverStorageCleanup.ts`):** Converts cropped `data:image/*;base64,...` bookshelf spine strips into immutable 1-year cached objects at `libraries/{libraryId}/spines/{bookId}.webp` in Firebase Cloud Storage and stores the tokenized download URL on the `books` document (gracefully preserving the original string if Storage is unconfigured).

---

### 3.4 Why Strict Zod Compliance is Enforced

Because the browser never talks directly to Firestore (`firestore.rules` is permanently locked to `allow read, write: if false;`) and all database operations run through `firebase-admin/firestore` on the server, **Firebase Admin bypasses declarative Firestore security rules**. Strict Zod compliance at both the API gateway and the converter boundary serves as our non-negotiable runtime contract:

1. **Zero-Trust Defense Against Shadow Field Injection & Mass Assignment:**
   Enforcing `.strict()` on every `stored*DocSchema` guarantees that unapproved properties (e.g., `{role: 'admin'}`, `{ownerId: 'attacker'}`, or leaked client-only UI flags) cannot be smuggled into Firestore documents during `.set()` or `.update()` mutations.
2. **Elimination of Silent Schema Drift & Legacy Field Leaks:**
   Validating every read through `validateFirestoreReadPayload` ensures that if a document on disk contains corrupted types, missing required invariants, or deprecated fields (such as legacy per-user reading fields embedded on shared `books/{bookId}` documents), the failure is caught immediately at the converter boundary with an explicit `SchemaValidationError` (`[SchemaValidation] <Entity> (<operation>) at <documentPath> failed validation...`) rather than propagating `NaN`, `undefined`, or leaked cross-user state into React components or Web Workers.
3. **Denial-of-Wallet & Resource Exhaustion Protection:**
   Strict string, numeric, and array bounds on both input and stored schemas prevent oversized embeddings, unbounded synopses, or 50,000-element array bombs from inflating Firestore storage costs or exhausting Node/browser memory.
4. **Seamless Compatibility with Firestore Atomic Sentinels:**
   By stripping `FieldValue` transforms (`serverTimestamp()`, `delete()`, `increment()`, `arrayUnion()`, `arrayRemove()`) on an ephemeral clone inside `validateFirestoreWritePayload`, we retain 100% `.strict()` schema checking on domain fields without sacrificing native Firestore atomic operations.
5. **Automated Architectural Regression Enforcement (`src/lib/schema.test.ts` & `src/schemas/schemaCompliance.test.ts`):**
   Our architectural test suites iterate through all 19 registered `STORED_DOCUMENT_SCHEMAS`, verify converter round-trips (`fromFirestore` / `toFirestore*`), reject schema drift on both read and write, and statically scan `src/server/**` to ensure every `getAdminDb()` and `.collection(...)` call maps to a registered strict Zod schema and typed converter.

---

## 4. Background Processing, Cloud Run Mode A & Dual-Target Deployment

### Multi-Container Statelessness & Dual-Target Coexistence

The application runs seamlessly across **two coexisting deployment targets** (full GCP deployment runbook in [`docs/cloud-run-deploy.md`](../cloud-run-deploy.md)):
1. **Google Cloud Run (Mode A Production):** `Dockerfile` builds the client into `dist/` (with build-time Brotli q11 `.br` and Gzip 9 `.gz` pre-compressed companions and `dist/offline-chunks.json`) and the Node server into an isolated `build/server.cjs` (never inside `dist/`; HTTP requests to `*.map`, `/.vite/*`, or `server.*`, including percent-encoded paths and `.br`/`.gz` variants, return `404`). `src/server/productionStatic.ts` serves pre-compressed assets with `Vary: Accept-Encoding`, injects browser-safe runtime config (`window.__BOOKISH_PUBLIC_CONFIG__`) and a per-request cryptographic CSP nonce (`nonce="__CSP_NONCE__"`, zero `'unsafe-inline'` in `script-src`) into `index.html`, exposes `GET /api/health` and `GET /api/ready` probes, and drains gracefully on `SIGTERM` in `<8s` (`server.ts`, verified in CI `docker-smoke` with strict `EXIT_CODE=0`) so SSE streams close and Cloud Tasks resume work on a healthy replica.
2. **Self-Hosted Local / Reverse-Proxy Node 24 Deployment:** Runs `node --enable-source-maps --env-file-if-exists=.env build/server.cjs` on `127.0.0.1:3000` behind a single-hop reverse proxy (such as Tailscale Serve) with in-memory rate limiting (`RATE_LIMIT_STORE=memory`) and automatic in-process enrichment job continuation whenever `CLOUD_TASKS_QUEUE` is unset.

- **Rule:** **Never store authoritative job queues, delete tombstones, or geocoding caches in local Node memory or container disk.** Container filesystems and maps are wiped during cold starts and diverge across instances.
- **Firestore Enterprise Indexes, Durable Jobs, TTLs & Emulator Contract:** `firestore.indexes.json` declares **26 explicit Firestore Enterprise Edition indexes** (using `SPARSE_ANY` sparse density on optional fields across `libraries`, `books` filtered composites `authorKey`/`primaryGenreLower`/`missingFlags`/`addedAt DESC`, `stagedBooks`, `readingStates.updatedAt` + `COLLECTION_GROUP (libraryId, bookId)`, `tombstones.deletedAtMs`, `jobs.startedAt`, `reviews.createdAt`, and `oauth*`) plus **5 native TTL policies** on `expiresAt` (`oauthTokens`, `oauthAuthCodes`, `tombstones`, `jobs`, `rateLimits`). Background enrichment jobs persist to `/libraries/{libraryId}/jobs/{jobId}` (`src/server/services/enrichment-job-coordinator/` with 15s `unref()`'d lease heartbeats, 45s lease TTL, transactional `commitSeq` + `stageIndex` + lease fencing, `queuedJobs` chaining, Cloud Tasks continuation via `POST /api/internal/enrichmentJobs:runWorker`, and direct `jobsQuery.onSnapshot` SSE relay), and geocoding uses bounded L1 LRU + `/geolocationCache`. Keep `firebase.json`'s `"firestore"` block as a **single object** (not an array, which emits emulator configuration warnings) so `npm run test:emulator` verifies all indexes, composite `(updatedAt, __name__)` pagination cursors, atomic batch semantics, and TTL fields cleanly against the real Firestore Emulator.
- **Cascading Library Cleanup & Firestore Read-Count CI Budgets:** `libraryCrudService.ts` delegates library deletion to native `db.recursiveDelete(libRef)` when available (with batched subcollection fallback in unit mocks) to guarantee zero orphaned subcollections (`books`, `bookDetails`, `reviews`, `stagedBooks`, `allowedDuplicates`, `jobs`, `tombstones`, `computed`). `src/server/services/book/firestoreReadBudgets.test.ts` guards critical read ceilings in CI (`books.get <= 2` Firestore RPCs and `0` collection queries; `books.sync <= 3` queries with zero full-collection scans; strict `BOOK_LIST_PROJECTION_FIELDS` hygiene).

### Firestore Batch Limits (The 500-Write Rule)

- Firestore transactions and atomic batches are strictly capped by Google Cloud at **500 operations per commit**.
- When bulk-importing books or performing bulk deletions:
  ```typescript
  // Always chunk operations into batches of <= 400
  const BATCH_SIZE = 400;
  for (let i = 0; i < operations.length; i += BATCH_SIZE) {
    const batch = db.batch();
    const chunk = operations.slice(i, i + BATCH_SIZE);
    chunk.forEach(op => op(batch));
    await batch.commit();
  }
  ```
