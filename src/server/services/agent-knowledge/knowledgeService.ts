import {TRPCError} from '@trpc/server';
import {
  decodeOffsetPageToken,
  encodeOffsetPageToken,
} from '../../../schemas/aip';
import {
  publicBookResourceSchema,
  publicGetBookQuerySchema,
  publicKnowledgeViewEnum,
  publicListBooksQuerySchema,
  publicListBooksResponseSchema,
  publicListReadingStatesQuerySchema,
  publicListReadingStatesResponseSchema,
  publicReaderProfileSchema,
  publicReadingConstellationSchema,
  publicReadingStateResourceSchema,
  publicSearchPersonalBooksQuerySchema,
  publicSearchPersonalBooksResponseSchema,
  type PublicBookResource,
  type PublicKnowledgeView,
  type PublicListBooksQuery,
  type PublicListBooksResponse,
  type PublicListReadingStatesQuery,
  type PublicListReadingStatesResponse,
  type PublicPersonalBookSearchMatch,
  type PublicReaderProfile,
  type PublicReadingConstellation,
  type PublicReadingStateResource,
  type PublicSearchPersonalBooksQuery,
  type PublicSearchPersonalBooksResponse,
} from '../../../schemas/agentKnowledge';
import {safeIdSchema} from '../../../schemas/common';
import {
  doesGrantedScopesSatisfy,
  doesGrantedScopesSatisfyAny,
  publicListLibrariesQuerySchema,
  publicListLibrariesResponseSchema,
  publicStageableLibrarySummarySchema,
  type OauthScope,
  type PublicListLibrariesResponse,
  type PublicStageableLibrarySummary,
} from '../../../schemas/oauth';
import {
  getEffectiveFinishedTimestampMs,
  sortFinishedBooksByRecency,
} from '../../../lib/readingRecency';
import type {Book, TrackedBookItem, UserReadingState} from '../../../types';
import type {AuthUser} from '../../auth';
import {
  BOOK_LIST_PROJECTION_FIELDS,
  bookDocConverter,
  fetchUserReadingStateForBook,
  fetchUserReadingStatesMap,
  getBook,
  getBookDetailsChunk,
  getConstellationTopology,
  mergeBookAndDetails,
  normalizeFirestoreTimestamp,
  parseBookOrStateIdentifier,
  resolveReadingStateFromMap,
  stripInlineDataSpineFromBook,
} from '../book';
import {getAdminDb} from '../firebaseAdmin';
import {getLibrary, getUserLibraries, getVirtualLibraryId} from '../library';
import {
  getPersonalReadingShelf,
  normalizeShelfStatus,
  normalizeTrackerIsbnKey,
  normalizeTrackerTextKey,
} from '../reading-tracker';
import {buildReaderTasteProfile} from '../recommendations';
import {userProfileConverter} from '../userService';

export interface AgentKnowledgeContext {
  user: AuthUser;
  grantedScopes: readonly OauthScope[];
}

interface EditableLibraryEntry {
  id: string;
  displayName: string;
  role: 'owner' | 'editor';
  bookCount: number;
  pendingStagedCount: number;
}

const MAX_REVIEW_EXCERPT_CHARS = 280;
const LIVE_BOOK_HYDRATION_CHUNK_SIZE = 250;

function assertScope(
  grantedScopes: readonly OauthScope[],
  requiredScope: OauthScope,
): void {
  if (!doesGrantedScopesSatisfy(grantedScopes, requiredScope)) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: `Missing required OAuth scope '${requiredScope}'.`,
    });
  }
}

function assertAnyScope(
  grantedScopes: readonly OauthScope[],
  requiredScopes: readonly OauthScope[],
): void {
  if (!doesGrantedScopesSatisfyAny(grantedScopes, requiredScopes)) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: `Missing one of required OAuth scopes: ${requiredScopes.join(', ')}.`,
    });
  }
}

function buildReviewExcerpt(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') {
    return undefined;
  }
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (!collapsed) {
    return undefined;
  }
  if (collapsed.length <= MAX_REVIEW_EXCERPT_CHARS) {
    return collapsed;
  }
  return `${collapsed.slice(0, MAX_REVIEW_EXCERPT_CHARS - 3).trimEnd()}...`;
}

function parseIsoOrDateMs(raw: unknown): number | null {
  const normalized = normalizeFirestoreTimestamp(raw);
  if (!normalized) {
    return null;
  }
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

function normalizeOptionalString(val?: string | null): string | undefined {
  if (typeof val !== 'string') {
    return undefined;
  }
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isSafeBookId(id: string): boolean {
  return safeIdSchema.safeParse(id).success;
}

function assertValidLibraryId(
  rawLibraryId: string,
  options?: {allowWildcard?: boolean},
): string {
  if (options?.allowWildcard && rawLibraryId === '-') {
    return '-';
  }
  const parsed = safeIdSchema.safeParse(rawLibraryId);
  if (!parsed.success) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Invalid libraryId parameter.',
    });
  }
  if (parsed.data.startsWith('virtual_')) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message:
        'Virtual reading shelves are not owned libraries; use readingStates endpoints instead.',
    });
  }
  return parsed.data;
}

async function listEditableLibrariesInternal(
  user: AuthUser,
): Promise<EditableLibraryEntry[]> {
  const {libraries} = await getUserLibraries(
    user.uid,
    user.email,
    ['owned', 'shared'],
    false,
  );
  return libraries
    .filter(
      (lib): lib is typeof lib & {callerRole: 'owner' | 'editor'} =>
        !lib.id.startsWith('virtual_') &&
        (lib.callerRole === 'owner' || lib.callerRole === 'editor'),
    )
    .map(lib => ({
      id: lib.id,
      displayName:
        (lib.name || 'Untitled Library').trim() || 'Untitled Library',
      role: lib.callerRole,
      bookCount: Math.max(0, lib.bookCount ?? 0),
      pendingStagedCount: Math.max(0, lib.pendingStagedCount ?? 0),
    }))
    .sort((a, b) => {
      if (a.role !== b.role) {
        return a.role === 'owner' ? -1 : 1;
      }
      const byName = a.displayName.localeCompare(b.displayName);
      return byName !== 0 ? byName : a.id.localeCompare(b.id);
    });
}

async function loadOwnedBooksInLibrary(
  db: FirebaseFirestore.Firestore,
  libraryId: string,
): Promise<Book[]> {
  const snap = await db
    .collection('libraries')
    .doc(libraryId)
    .collection('books')
    .select(...BOOK_LIST_PROJECTION_FIELDS)
    .get();

  const books: Book[] = [];
  for (const doc of snap.docs) {
    const parsed = bookDocConverter.fromFirestore(
      doc.id,
      doc.data() || {},
      `/libraries/${libraryId}/books/${doc.id}`,
      {isPartialProjection: true, allowFastReadPath: true},
    );
    if (parsed.ownershipStatus === 'unowned') {
      continue;
    }
    const merged = stripInlineDataSpineFromBook(
      mergeBookAndDetails(doc.id, parsed),
    );
    books.push(merged);
  }
  return books;
}

function toPublicBookResource(params: {
  book: Book;
  library: EditableLibraryEntry;
  view: PublicKnowledgeView;
  readingState?: Partial<UserReadingState>;
  includeReadingState: boolean;
  synopsis?: string;
  authorBio?: string;
}): PublicBookResource {
  const {book, library, view, readingState, includeReadingState} = params;
  const addedAt = normalizeFirestoreTimestamp(book.addedAt);
  const effectiveStatus = includeReadingState
    ? (readingState?.status ?? book.readingStatus)
    : undefined;
  const effectiveRating = includeReadingState
    ? typeof readingState?.rating === 'number'
      ? readingState.rating
      : typeof book.userRating === 'number'
        ? book.userRating
        : undefined
    : undefined;
  const effectiveStartedAt = includeReadingState
    ? readingState?.startedAt !== undefined
      ? readingState.startedAt === null
        ? null
        : (normalizeFirestoreTimestamp(readingState.startedAt) ?? null)
      : book.startedAt !== undefined
        ? book.startedAt === null
          ? null
          : (normalizeFirestoreTimestamp(book.startedAt) ?? null)
        : undefined
    : undefined;
  const effectiveFinishedAt = includeReadingState
    ? readingState?.finishedAt !== undefined
      ? readingState.finishedAt === null
        ? null
        : (normalizeFirestoreTimestamp(readingState.finishedAt) ?? null)
      : book.finishedAt !== undefined
        ? book.finishedAt === null
          ? null
          : (normalizeFirestoreTimestamp(book.finishedAt) ?? null)
        : undefined
    : undefined;
  const effectiveReadMarker = includeReadingState
    ? readingState?.readMarker !== undefined
      ? readingState.readMarker
      : book.readMarker
    : undefined;

  const trimmedReviewText = includeReadingState
    ? normalizeOptionalString(readingState?.reviewText)
    : undefined;
  const ownReview =
    trimmedReviewText && typeof effectiveRating === 'number'
      ? {
          rating: effectiveRating,
          text: trimmedReviewText,
          updatedAt:
            normalizeFirestoreTimestamp(readingState?.updatedAt) ||
            addedAt ||
            new Date().toISOString(),
        }
      : undefined;

  const synopsis =
    view === 'FULL'
      ? normalizeOptionalString(params.synopsis ?? book.synopsis)
      : undefined;
  const authorBio =
    view === 'FULL'
      ? normalizeOptionalString(params.authorBio ?? book.authorBio)
      : undefined;
  const coverUrl =
    view === 'FULL' ? normalizeOptionalString(book.coverUrl) : undefined;
  const subgenres = Array.isArray(book.subgenres)
    ? book.subgenres
        .map(s => s.trim())
        .filter(Boolean)
        .slice(0, 50)
    : [];

  return publicBookResourceSchema.parse({
    name: `libraries/${library.id}/books/${book.id}`,
    id: book.id,
    libraryId: library.id,
    libraryDisplayName: library.displayName,
    title: normalizeOptionalString(book.title) || 'Untitled Book',
    author: normalizeOptionalString(book.author) || 'Unknown Author',
    ...(normalizeOptionalString(book.isbn)
      ? {isbn: normalizeOptionalString(book.isbn)}
      : {}),
    ...(normalizeOptionalString(book.publishedDate)
      ? {publishedDate: normalizeOptionalString(book.publishedDate)}
      : {}),
    ...(typeof book.pageCount === 'number' && book.pageCount >= 1
      ? {pageCount: Math.round(book.pageCount)}
      : {}),
    ...(normalizeOptionalString(book.primaryGenre)
      ? {primaryGenre: normalizeOptionalString(book.primaryGenre)}
      : {}),
    ...(subgenres.length > 0 ? {subgenres} : {}),
    ...(normalizeOptionalString(book.series)
      ? {series: normalizeOptionalString(book.series)}
      : {}),
    ...(book.format === 'physical' || book.format === 'digital'
      ? {format: book.format}
      : {}),
    ownershipStatus: 'owned' as const,
    ...(addedAt ? {addedAt} : {}),
    ...(effectiveStatus ? {readingStatus: effectiveStatus} : {}),
    ...(typeof effectiveRating === 'number' &&
    effectiveRating >= 1 &&
    effectiveRating <= 5
      ? {userRating: Math.round(effectiveRating)}
      : {}),
    ...(effectiveStartedAt !== undefined
      ? {startedAt: effectiveStartedAt}
      : {}),
    ...(effectiveFinishedAt !== undefined
      ? {finishedAt: effectiveFinishedAt}
      : {}),
    ...(effectiveReadMarker !== undefined
      ? {readMarker: effectiveReadMarker}
      : {}),
    ...(ownReview ? {ownReview} : {}),
    ...(coverUrl ? {coverUrl} : {}),
    ...(synopsis ? {synopsis} : {}),
    ...(authorBio ? {authorBio} : {}),
    ...(view === 'FULL' && book.geoMetadata !== undefined
      ? {geoMetadata: book.geoMetadata}
      : {}),
    ...(view === 'FULL' && book.temporalMetadata !== undefined
      ? {temporalMetadata: book.temporalMetadata}
      : {}),
  });
}

function paginateItems<T>(
  items: readonly T[],
  pageSize: number,
  pageToken?: string,
): {pageItems: T[]; nextPageToken?: string} {
  const startOffset = pageToken ? (decodeOffsetPageToken(pageToken) ?? -1) : 0;
  if (startOffset < 0) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Invalid pageToken query parameter.',
    });
  }
  const pageItems = items.slice(startOffset, startOffset + pageSize);
  const nextOffset = startOffset + pageItems.length;
  const nextPageToken =
    nextOffset < items.length ? encodeOffsetPageToken(nextOffset) : undefined;
  return {pageItems, ...(nextPageToken ? {nextPageToken} : {})};
}

/**
 * AIP-132: Lists non-virtual libraries where the user holds `owner` or `editor` role.
 */
export async function listOwnedLibraries(
  ctx: AgentKnowledgeContext,
  rawQuery?: unknown,
): Promise<PublicListLibrariesResponse> {
  assertAnyScope(ctx.grantedScopes, ['libraries:read', 'staging:read']);
  const query = publicListLibrariesQuerySchema.parse(rawQuery ?? {});
  const editable = await listEditableLibrariesInternal(ctx.user);
  const summaries: PublicStageableLibrarySummary[] = editable.map(lib => ({
    name: `libraries/${lib.id}`,
    id: lib.id,
    displayName: lib.displayName,
    role: lib.role,
    bookCount: lib.bookCount,
    pendingStagedCount: lib.pendingStagedCount,
  }));
  const {pageItems, nextPageToken} = paginateItems(
    summaries,
    query.pageSize,
    query.pageToken,
  );
  return publicListLibrariesResponseSchema.parse({
    libraries: pageItems,
    ...(nextPageToken ? {nextPageToken} : {}),
  });
}

/**
 * AIP-131: Retrieves a single non-virtual editable library summary.
 */
export async function getOwnedLibrary(
  ctx: AgentKnowledgeContext,
  rawLibraryId: string,
): Promise<PublicStageableLibrarySummary> {
  assertAnyScope(ctx.grantedScopes, ['libraries:read', 'staging:read']);
  const libraryId = assertValidLibraryId(rawLibraryId);
  const lib = await getLibrary(ctx.user.uid, ctx.user.email, libraryId);
  if (lib.callerRole !== 'owner' && lib.callerRole !== 'editor') {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message:
        'Owner or Editor access is required to inspect this library via the Public API.',
    });
  }
  return publicStageableLibrarySummarySchema.parse({
    name: `libraries/${lib.id}`,
    id: lib.id,
    displayName: lib.name,
    role: lib.callerRole,
    bookCount: Math.max(0, lib.bookCount ?? 0),
    pendingStagedCount: Math.max(0, lib.pendingStagedCount ?? 0),
  });
}

/**
 * AIP-132 + AIP-159: Lists owned books in a specific editable library or across all
 * editable libraries (`libraryId = '-'`). Supports AIP-157 `view=BASIC|FULL` and filtering.
 */
export async function listOwnedBooks(
  ctx: AgentKnowledgeContext,
  rawLibraryIdOrWildcard: string,
  rawQuery?: PublicListBooksQuery | Record<string, unknown>,
): Promise<PublicListBooksResponse> {
  assertScope(ctx.grantedScopes, 'libraries:read');
  const query = publicListBooksQuerySchema.parse(rawQuery ?? {});
  const libraryIdOrWildcard = assertValidLibraryId(rawLibraryIdOrWildcard, {
    allowWildcard: true,
  });

  const hasReadingRead = doesGrantedScopesSatisfy(
    ctx.grantedScopes,
    'reading:read',
  );
  if (query.readingStatus && !hasReadingRead) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message:
        "Filtering books by readingStatus requires the 'reading:read' OAuth scope.",
    });
  }

  const editableLibraries = await listEditableLibrariesInternal(ctx.user);
  let targetLibraries: EditableLibraryEntry[];
  if (libraryIdOrWildcard === '-') {
    targetLibraries = editableLibraries;
  } else {
    const matched = editableLibraries.find(
      lib => lib.id === libraryIdOrWildcard,
    );
    if (!matched) {
      // Distinguish viewer-only forbidden vs not found cleanly via getLibrary
      await getOwnedLibrary(ctx, libraryIdOrWildcard);
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'Owner or Editor access is required to read owned books.',
      });
    }
    targetLibraries = [matched];
  }

  if (targetLibraries.length === 0) {
    return publicListBooksResponseSchema.parse({
      books: [],
      totalCount: 0,
    });
  }

  const db = getAdminDb();
  const [booksPerLibrary, readingStatesMap] = await Promise.all([
    Promise.all(
      targetLibraries.map(async lib => ({
        library: lib,
        books: await loadOwnedBooksInLibrary(db, lib.id),
      })),
    ),
    hasReadingRead
      ? fetchUserReadingStatesMap(db, ctx.user.uid)
      : Promise.resolve(undefined),
  ]);

  const authorFilterKey = query.author
    ? normalizeTrackerTextKey(query.author)
    : undefined;
  const genreFilterKey = query.primaryGenre
    ? normalizeTrackerTextKey(query.primaryGenre)
    : undefined;
  const seriesFilterKey = query.series
    ? normalizeTrackerTextKey(query.series)
    : undefined;
  const isbnFilterKey = query.isbn
    ? normalizeTrackerIsbnKey(query.isbn)
    : undefined;

  const matchedRows: Array<{
    book: Book;
    library: EditableLibraryEntry;
    readingState?: Partial<UserReadingState>;
    addedAtMs: number;
  }> = [];

  for (const {library, books} of booksPerLibrary) {
    for (const book of books) {
      if (
        authorFilterKey &&
        !normalizeTrackerTextKey(book.author).includes(authorFilterKey)
      ) {
        continue;
      }
      if (
        genreFilterKey &&
        normalizeTrackerTextKey(book.primaryGenre) !== genreFilterKey
      ) {
        continue;
      }
      if (
        seriesFilterKey &&
        !normalizeTrackerTextKey(book.series).includes(seriesFilterKey)
      ) {
        continue;
      }
      if (isbnFilterKey) {
        const bookIsbnKey = normalizeTrackerIsbnKey(
          book.cleanIsbn || book.isbn,
        );
        if (!bookIsbnKey || bookIsbnKey !== isbnFilterKey) {
          continue;
        }
      }
      if (query.format && (book.format || 'physical') !== query.format) {
        continue;
      }

      const readingState =
        hasReadingRead && readingStatesMap
          ? resolveReadingStateFromMap(readingStatesMap, {
              libraryId: library.id,
              bookId: book.id,
              isbn: book.isbn,
              cleanIsbn: book.cleanIsbn,
            })
          : undefined;

      if (query.readingStatus) {
        const resolvedStatus = normalizeShelfStatus(readingState?.status);
        if (resolvedStatus !== query.readingStatus) {
          continue;
        }
      }

      matchedRows.push({
        book,
        library,
        readingState,
        addedAtMs: parseIsoOrDateMs(book.addedAt) ?? 0,
      });
    }
  }

  matchedRows.sort((a, b) => {
    if (query.orderBy === 'title asc') {
      const cmp = (a.book.title || '').localeCompare(b.book.title || '');
      return cmp !== 0 ? cmp : a.book.id.localeCompare(b.book.id);
    }
    if (query.orderBy === 'author asc') {
      const cmp = (a.book.author || '').localeCompare(b.book.author || '');
      if (cmp !== 0) {
        return cmp;
      }
      return (a.book.title || '').localeCompare(b.book.title || '');
    }
    if (b.addedAtMs !== a.addedAtMs) {
      return b.addedAtMs - a.addedAtMs;
    }
    return a.book.id.localeCompare(b.book.id);
  });

  const {pageItems, nextPageToken} = paginateItems(
    matchedRows,
    query.pageSize,
    query.pageToken,
  );

  const detailsByCompositeKey = new Map<
    string,
    {synopsis?: string; authorBio?: string}
  >();
  if (query.view === 'FULL' && pageItems.length > 0) {
    const idsByLibrary = new Map<string, string[]>();
    for (const row of pageItems) {
      const list = idsByLibrary.get(row.library.id) ?? [];
      list.push(row.book.id);
      idsByLibrary.set(row.library.id, list);
    }
    await Promise.all(
      Array.from(idsByLibrary.entries()).map(async ([libId, bookIds]) => {
        const {details} = await getBookDetailsChunk(
          ctx.user.uid,
          ctx.user.email,
          libId,
          bookIds,
          {skipAccessCheck: true, fields: ['synopsis', 'authorBio']},
        );
        for (const [bId, payload] of Object.entries(details)) {
          detailsByCompositeKey.set(`${libId}:${bId}`, {
            synopsis: normalizeOptionalString(payload.synopsis),
            authorBio: normalizeOptionalString(payload.authorBio),
          });
        }
      }),
    );
  }

  const publicBooks = pageItems.map(row => {
    const detail = detailsByCompositeKey.get(
      `${row.library.id}:${row.book.id}`,
    );
    return toPublicBookResource({
      book: row.book,
      library: row.library,
      view: query.view,
      readingState: row.readingState,
      includeReadingState: hasReadingRead,
      synopsis: detail?.synopsis,
      authorBio: detail?.authorBio,
    });
  });

  return publicListBooksResponseSchema.parse({
    books: publicBooks,
    ...(nextPageToken ? {nextPageToken} : {}),
    totalCount: matchedRows.length,
  });
}

/**
 * AIP-131: Retrieves a single owned book with default `FULL` view (synopsis, authorBio,
 * geo/temporal metadata, plus personal reading state and own review when `reading:read` is granted).
 */
export async function getOwnedBook(
  ctx: AgentKnowledgeContext,
  rawLibraryId: string,
  rawBookId: string,
  rawQuery?: {view?: PublicKnowledgeView} | Record<string, unknown>,
): Promise<PublicBookResource> {
  assertScope(ctx.grantedScopes, 'libraries:read');
  const libraryId = assertValidLibraryId(rawLibraryId);
  const parsedBookId = safeIdSchema.safeParse(rawBookId);
  if (!parsedBookId.success) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Invalid bookId parameter.',
    });
  }
  const bookId = parsedBookId.data;
  const query = publicGetBookQuerySchema.parse(rawQuery ?? {});

  const librarySummary = await getOwnedLibrary(ctx, libraryId);
  const hasReadingRead = doesGrantedScopesSatisfy(
    ctx.grantedScopes,
    'reading:read',
  );

  const book = await getBook(
    hasReadingRead ? ctx.user.uid : '',
    libraryId,
    bookId,
  );
  if (book.ownershipStatus === 'unowned') {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Owned book not found in this library.',
    });
  }

  let readingState: Partial<UserReadingState> | undefined;
  if (hasReadingRead) {
    const db = getAdminDb();
    readingState = await fetchUserReadingStateForBook(db, ctx.user.uid, {
      id: book.id,
      libraryId,
      isbn: book.isbn,
      cleanIsbn: book.cleanIsbn,
    });
  }

  return toPublicBookResource({
    book,
    library: {
      id: librarySummary.id,
      displayName: librarySummary.displayName,
      role: librarySummary.role,
      bookCount: librarySummary.bookCount ?? 0,
      pendingStagedCount: librarySummary.pendingStagedCount,
    },
    view: query.view,
    readingState,
    includeReadingState: hasReadingRead,
  });
}

function scoreBookSearchMatch(params: {
  queryText: string;
  queryTokens: readonly string[];
  queryIsbn: string;
  title?: string;
  author?: string;
  series?: string;
  primaryGenre?: string;
  subgenres?: readonly string[];
  isbn?: string;
  cleanIsbn?: string;
}): number {
  const {queryText, queryTokens, queryIsbn} = params;
  const itemIsbn = normalizeTrackerIsbnKey(params.cleanIsbn || params.isbn);
  if (queryIsbn.length >= 10 && itemIsbn && itemIsbn === queryIsbn) {
    return 1000;
  }

  const titleKey = normalizeTrackerTextKey(params.title);
  const authorKey = normalizeTrackerTextKey(params.author);
  const seriesKey = normalizeTrackerTextKey(params.series);
  const genreKey = normalizeTrackerTextKey(params.primaryGenre);
  const subgenreKey = normalizeTrackerTextKey(
    (params.subgenres ?? []).join(' '),
  );

  if (queryText) {
    if (titleKey === queryText) {
      return 900;
    }
    if (authorKey === queryText) {
      return 850;
    }
    if (titleKey.startsWith(queryText)) {
      return 750;
    }
    if (authorKey.startsWith(queryText)) {
      return 700;
    }
    if (titleKey.includes(queryText)) {
      return 620;
    }
    if (authorKey.includes(queryText)) {
      return 580;
    }
    if (seriesKey.includes(queryText)) {
      return 520;
    }
    if (genreKey.includes(queryText) || subgenreKey.includes(queryText)) {
      return 440;
    }
  }

  if (queryTokens.length > 0) {
    const haystack = `${titleKey} ${authorKey} ${seriesKey} ${genreKey} ${subgenreKey}`;
    const allMatch = queryTokens.every(token => haystack.includes(token));
    if (allMatch) {
      return 500;
    }
  }

  if (queryIsbn.length >= 4 && itemIsbn && itemIsbn.includes(queryIsbn)) {
    return 400;
  }

  return 0;
}

interface HydratedReadingStateEntry {
  stateKey: string;
  state: Partial<UserReadingState>;
  status: 'want_to_read' | 'reading' | 'finished' | 'abandoned';
  owned: boolean;
  libraryId?: string;
  libraryDisplayName?: string;
  bookId?: string;
  title: string;
  author: string;
  isbn?: string;
  cleanIsbn?: string;
  publishedDate?: string;
  primaryGenre?: string;
  subgenres: string[];
  series?: string;
  format?: 'physical' | 'digital';
  rating?: number;
  startedAt?: string | null;
  finishedAt?: string | null;
  readMarker?: 'manual' | 'bulk' | null;
  reviewText?: string;
  reviewedAt?: string;
  updatedAt: string;
}

async function loadHydratedReadingStateEntries(
  user: AuthUser,
  editableLibraries?: readonly EditableLibraryEntry[],
): Promise<{
  entries: HydratedReadingStateEntry[];
  counts: {
    all: number;
    want_to_read: number;
    reading: number;
    finished: number;
    abandoned: number;
  };
}> {
  const db = getAdminDb();
  const virtualLibraryId = getVirtualLibraryId(user.uid);
  const [resolvedEditable, allAccessibleLibrariesResult, readingStatesMap] =
    await Promise.all([
      editableLibraries
        ? Promise.resolve(editableLibraries)
        : listEditableLibrariesInternal(user),
      getUserLibraries(user.uid, user.email, ['owned', 'shared'], false),
      fetchUserReadingStatesMap(db, user.uid),
    ]);

  const editableMap = new Map<string, EditableLibraryEntry>();
  for (const lib of resolvedEditable) {
    editableMap.set(lib.id, lib);
  }
  const accessibleNameMap = new Map<string, string>();
  for (const lib of allAccessibleLibrariesResult.libraries) {
    accessibleNameMap.set(lib.id, lib.name || 'Untitled Library');
  }

  const pendingRows: Array<{
    stateKey: string;
    state: Partial<UserReadingState>;
    status: 'want_to_read' | 'reading' | 'finished' | 'abandoned';
    resolvedLibraryId: string;
    resolvedBookId: string;
    canHydrateLiveBook: boolean;
  }> = [];
  const hydrationTargets = new Map<
    string,
    {
      libraryId: string;
      bookId: string;
      ref: FirebaseFirestore.DocumentReference;
    }
  >();

  for (const [stateKey, state] of readingStatesMap.entries()) {
    const status = normalizeShelfStatus(state.status);
    if (status === 'unset') {
      continue;
    }
    const snap = state.bookSnapshot;
    const parsedKey = parseBookOrStateIdentifier(stateKey);
    const resolvedLibraryId =
      state.libraryId ||
      parsedKey.libraryIdFromId ||
      snap?.libraryId ||
      virtualLibraryId;
    const resolvedBookId =
      state.bookId || snap?.bookId || parsedKey.cleanBookId || stateKey;
    const isAccessibleLibrary =
      accessibleNameMap.has(resolvedLibraryId) ||
      resolvedLibraryId === virtualLibraryId;
    const canHydrateLiveBook =
      isAccessibleLibrary &&
      state.keyType !== 'ext' &&
      isSafeBookId(resolvedBookId);

    if (canHydrateLiveBook) {
      const compositeKey = `${resolvedLibraryId}:${resolvedBookId}`;
      if (!hydrationTargets.has(compositeKey)) {
        hydrationTargets.set(compositeKey, {
          libraryId: resolvedLibraryId,
          bookId: resolvedBookId,
          ref: db
            .collection('libraries')
            .doc(resolvedLibraryId)
            .collection('books')
            .doc(resolvedBookId),
        });
      }
    }

    pendingRows.push({
      stateKey,
      state,
      status,
      resolvedLibraryId,
      resolvedBookId,
      canHydrateLiveBook,
    });
  }

  const liveBooksMap = new Map<string, Book>();
  if (hydrationTargets.size > 0) {
    const targetEntries = Array.from(hydrationTargets.entries());
    const slices: Array<typeof targetEntries> = [];
    for (
      let i = 0;
      i < targetEntries.length;
      i += LIVE_BOOK_HYDRATION_CHUNK_SIZE
    ) {
      slices.push(targetEntries.slice(i, i + LIVE_BOOK_HYDRATION_CHUNK_SIZE));
    }
    const snapBatches = await Promise.all(
      slices.map(slice =>
        db.getAll(...slice.map(([, entry]) => entry.ref), {
          fieldMask: [...BOOK_LIST_PROJECTION_FIELDS],
        }),
      ),
    );
    for (let bIdx = 0; bIdx < slices.length; bIdx++) {
      const slice = slices[bIdx];
      const snaps = snapBatches[bIdx];
      for (let i = 0; i < snaps.length; i++) {
        const docSnap = snaps[i];
        const [compositeKey, target] = slice[i];
        if (!docSnap?.exists) {
          continue;
        }
        const parsed = bookDocConverter.fromFirestore(
          docSnap.id || target.bookId,
          docSnap.data() || {},
          `/libraries/${target.libraryId}/books/${target.bookId}`,
          {isPartialProjection: true, allowFastReadPath: true},
        );
        liveBooksMap.set(
          compositeKey,
          stripInlineDataSpineFromBook(
            mergeBookAndDetails(docSnap.id || target.bookId, parsed),
          ),
        );
      }
    }
  }

  const counts = {
    all: 0,
    want_to_read: 0,
    reading: 0,
    finished: 0,
    abandoned: 0,
  };

  const entries: HydratedReadingStateEntry[] = [];
  for (const row of pendingRows) {
    const {
      stateKey,
      state,
      status,
      resolvedLibraryId,
      resolvedBookId,
      canHydrateLiveBook,
    } = row;
    const snap = state.bookSnapshot;
    const liveBook = canHydrateLiveBook
      ? liveBooksMap.get(`${resolvedLibraryId}:${resolvedBookId}`)
      : undefined;

    const editableLib = editableMap.get(resolvedLibraryId);
    const owned = Boolean(
      editableLib &&
      liveBook &&
      liveBook.ownershipStatus !== 'unowned' &&
      !resolvedLibraryId.startsWith('virtual_'),
    );

    const updatedAt =
      normalizeFirestoreTimestamp(state.updatedAt) ||
      normalizeFirestoreTimestamp(liveBook?.updatedAt) ||
      normalizeFirestoreTimestamp(liveBook?.addedAt) ||
      new Date(0).toISOString();

    const startedAt =
      state.startedAt === null
        ? null
        : state.startedAt !== undefined
          ? (normalizeFirestoreTimestamp(state.startedAt) ?? null)
          : undefined;
    const finishedAt =
      state.finishedAt === null
        ? null
        : state.finishedAt !== undefined
          ? (normalizeFirestoreTimestamp(state.finishedAt) ?? null)
          : undefined;
    const reviewedAt = normalizeFirestoreTimestamp(state.readStatusReviewedAt);

    counts.all += 1;
    counts[status] += 1;

    entries.push({
      stateKey,
      state,
      status,
      owned,
      ...(owned && editableLib
        ? {
            libraryId: editableLib.id,
            libraryDisplayName: editableLib.displayName,
            bookId: liveBook?.id ?? resolvedBookId,
          }
        : {}),
      title:
        normalizeOptionalString(liveBook?.title) ||
        normalizeOptionalString(snap?.title) ||
        'Untitled Book',
      author:
        normalizeOptionalString(liveBook?.author) ||
        normalizeOptionalString(snap?.author) ||
        'Unknown Author',
      isbn: normalizeOptionalString(
        liveBook?.isbn || snap?.isbn || state.cleanIsbn,
      ),
      cleanIsbn: normalizeOptionalString(
        liveBook?.cleanIsbn || snap?.cleanIsbn || state.cleanIsbn,
      ),
      publishedDate: normalizeOptionalString(
        liveBook?.publishedDate || snap?.publishedDate,
      ),
      primaryGenre: normalizeOptionalString(
        liveBook?.primaryGenre || snap?.primaryGenre,
      ),
      subgenres: Array.isArray(liveBook?.subgenres)
        ? liveBook.subgenres
            .map(s => s.trim())
            .filter(Boolean)
            .slice(0, 50)
        : [],
      series: normalizeOptionalString(liveBook?.series ?? snap?.series),
      format:
        liveBook?.format === 'physical' || liveBook?.format === 'digital'
          ? liveBook.format
          : snap?.format === 'physical' || snap?.format === 'digital'
            ? snap.format
            : undefined,
      ...(typeof state.rating === 'number' &&
      state.rating >= 1 &&
      state.rating <= 5
        ? {rating: Math.round(state.rating)}
        : {}),
      ...(startedAt !== undefined ? {startedAt} : {}),
      ...(finishedAt !== undefined ? {finishedAt} : {}),
      ...(state.readMarker !== undefined ? {readMarker: state.readMarker} : {}),
      ...(normalizeOptionalString(state.reviewText)
        ? {reviewText: normalizeOptionalString(state.reviewText)}
        : {}),
      ...(reviewedAt ? {reviewedAt} : {}),
      updatedAt,
    });
  }

  return {entries, counts};
}

function toPublicReadingStateResource(
  entry: HydratedReadingStateEntry,
  view: PublicKnowledgeView,
  synopsis?: string,
): PublicReadingStateResource {
  const reviewExcerpt = buildReviewExcerpt(entry.reviewText);
  const bookName =
    entry.owned && entry.libraryId && entry.bookId && isSafeBookId(entry.bookId)
      ? `libraries/${entry.libraryId}/books/${entry.bookId}`
      : undefined;
  return publicReadingStateResourceSchema.parse({
    name: `users/me/readingStates/${entry.stateKey}`,
    stateKey: entry.stateKey,
    status: entry.status,
    ...(entry.rating !== undefined ? {rating: entry.rating} : {}),
    ...(entry.startedAt !== undefined ? {startedAt: entry.startedAt} : {}),
    ...(entry.finishedAt !== undefined ? {finishedAt: entry.finishedAt} : {}),
    ...(entry.readMarker !== undefined ? {readMarker: entry.readMarker} : {}),
    owned: entry.owned,
    book: {
      ...(bookName ? {bookName} : {}),
      ...(entry.owned && entry.libraryId ? {libraryId: entry.libraryId} : {}),
      ...(entry.owned && entry.libraryDisplayName
        ? {libraryDisplayName: entry.libraryDisplayName}
        : {}),
      title: entry.title,
      author: entry.author,
      ...(entry.isbn ? {isbn: entry.isbn} : {}),
      ...(entry.publishedDate ? {publishedDate: entry.publishedDate} : {}),
      ...(entry.primaryGenre ? {primaryGenre: entry.primaryGenre} : {}),
      ...(entry.subgenres.length > 0 ? {subgenres: entry.subgenres} : {}),
      ...(entry.series ? {series: entry.series} : {}),
      ...(entry.format ? {format: entry.format} : {}),
      ...(view === 'FULL' && normalizeOptionalString(synopsis)
        ? {synopsis: normalizeOptionalString(synopsis)}
        : {}),
    },
    ...(reviewExcerpt ? {reviewExcerpt} : {}),
    ...(view === 'FULL' && entry.reviewText
      ? {reviewText: entry.reviewText}
      : {}),
    ...(entry.reviewedAt ? {reviewedAt: entry.reviewedAt} : {}),
    updatedAt: entry.updatedAt,
  });
}

/**
 * AIP-136 Custom Method: `GET /api/v1/libraries/{libraryId|-}/books:search`
 * Fast, accent-folded local search across the user's owned libraries and/or reading history.
 * Zero external catalog API calls.
 */
export async function searchPersonalBooks(
  ctx: AgentKnowledgeContext,
  rawLibraryIdOrWildcard: string,
  rawQuery: PublicSearchPersonalBooksQuery | Record<string, unknown>,
): Promise<PublicSearchPersonalBooksResponse> {
  const query = publicSearchPersonalBooksQuerySchema.parse(rawQuery);
  const libraryIdOrWildcard = assertValidLibraryId(rawLibraryIdOrWildcard, {
    allowWildcard: true,
  });

  const hasLibrariesRead = doesGrantedScopesSatisfy(
    ctx.grantedScopes,
    'libraries:read',
  );
  const hasReadingRead = doesGrantedScopesSatisfy(
    ctx.grantedScopes,
    'reading:read',
  );

  if (query.scope === 'owned' && !hasLibrariesRead) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message:
        "Searching owned books requires the 'libraries:read' OAuth scope.",
    });
  }
  if (query.scope === 'read' && !hasReadingRead) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: "Searching read books requires the 'reading:read' OAuth scope.",
    });
  }
  if (query.scope === 'all' && !hasLibrariesRead && !hasReadingRead) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message:
        "Searching personal books requires 'libraries:read' and/or 'reading:read' scope.",
    });
  }
  if (libraryIdOrWildcard !== '-' && !hasLibrariesRead) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message:
        "Searching within a specific library requires the 'libraries:read' OAuth scope.",
    });
  }

  const shouldSearchOwned =
    hasLibrariesRead && (query.scope === 'all' || query.scope === 'owned');
  const shouldSearchRead =
    hasReadingRead &&
    libraryIdOrWildcard === '-' &&
    (query.scope === 'all' || query.scope === 'read');

  const queryText = normalizeTrackerTextKey(query.query);
  const queryTokens = queryText.split(/\s+/).filter(Boolean);
  const queryIsbn = normalizeTrackerIsbnKey(query.query);

  const editableLibraries =
    shouldSearchOwned || shouldSearchRead
      ? await listEditableLibrariesInternal(ctx.user)
      : [];

  let targetLibraries: EditableLibraryEntry[] = [];
  if (shouldSearchOwned) {
    if (libraryIdOrWildcard === '-') {
      targetLibraries = editableLibraries;
    } else {
      const matched = editableLibraries.find(
        lib => lib.id === libraryIdOrWildcard,
      );
      if (!matched) {
        await getOwnedLibrary(ctx, libraryIdOrWildcard);
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Owner or Editor access is required to search this library.',
        });
      }
      targetLibraries = [matched];
    }
  }

  const db = getAdminDb();
  const [booksPerLibrary, hydratedReading] = await Promise.all([
    shouldSearchOwned
      ? Promise.all(
          targetLibraries.map(async lib => ({
            library: lib,
            books: await loadOwnedBooksInLibrary(db, lib.id),
          })),
        )
      : Promise.resolve([]),
    shouldSearchRead || (shouldSearchOwned && hasReadingRead)
      ? loadHydratedReadingStateEntries(ctx.user, editableLibraries)
      : Promise.resolve(undefined),
  ]);

  const readingByBookKey = new Map<string, HydratedReadingStateEntry>();
  const readingByIsbn = new Map<string, HydratedReadingStateEntry>();
  if (hydratedReading) {
    for (const entry of hydratedReading.entries) {
      if (entry.libraryId && entry.bookId) {
        readingByBookKey.set(`${entry.libraryId}:${entry.bookId}`, entry);
      }
      if (entry.cleanIsbn) {
        readingByIsbn.set(entry.cleanIsbn, entry);
      }
    }
  }

  const resultsByIdentity = new Map<
    string,
    {score: number; match: PublicPersonalBookSearchMatch}
  >();

  for (const {library, books} of booksPerLibrary) {
    for (const book of books) {
      const score = scoreBookSearchMatch({
        queryText,
        queryTokens,
        queryIsbn,
        title: book.title,
        author: book.author,
        series: book.series,
        primaryGenre: book.primaryGenre,
        subgenres: book.subgenres,
        isbn: book.isbn,
        cleanIsbn: book.cleanIsbn,
      });
      if (score <= 0) {
        continue;
      }

      const cleanIsbn = normalizeTrackerIsbnKey(book.cleanIsbn || book.isbn);
      const readingEntry =
        readingByBookKey.get(`${library.id}:${book.id}`) ??
        (cleanIsbn ? readingByIsbn.get(cleanIsbn) : undefined);

      const identity = `owned:${library.id}:${book.id}`;
      const reviewExcerpt = buildReviewExcerpt(readingEntry?.reviewText);
      const match: PublicPersonalBookSearchMatch = {
        bookName: `libraries/${library.id}/books/${book.id}`,
        title: normalizeOptionalString(book.title) || 'Untitled Book',
        author: normalizeOptionalString(book.author) || 'Unknown Author',
        ...(normalizeOptionalString(book.isbn)
          ? {isbn: normalizeOptionalString(book.isbn)}
          : {}),
        ...(normalizeOptionalString(book.publishedDate)
          ? {publishedDate: normalizeOptionalString(book.publishedDate)}
          : {}),
        ...(normalizeOptionalString(book.primaryGenre)
          ? {primaryGenre: normalizeOptionalString(book.primaryGenre)}
          : {}),
        ...(normalizeOptionalString(book.series)
          ? {series: normalizeOptionalString(book.series)}
          : {}),
        ...(book.format === 'physical' || book.format === 'digital'
          ? {format: book.format}
          : {}),
        owned: true,
        libraryName: `libraries/${library.id}`,
        libraryDisplayName: library.displayName,
        ...(readingEntry && hasReadingRead
          ? {
              readingState: {
                name: `users/me/readingStates/${readingEntry.stateKey}`,
                status: readingEntry.status,
                ...(readingEntry.rating !== undefined
                  ? {rating: readingEntry.rating}
                  : {}),
                ...(readingEntry.startedAt !== undefined
                  ? {startedAt: readingEntry.startedAt}
                  : {}),
                ...(readingEntry.finishedAt !== undefined
                  ? {finishedAt: readingEntry.finishedAt}
                  : {}),
                ...(readingEntry.readMarker !== undefined
                  ? {readMarker: readingEntry.readMarker}
                  : {}),
                ...(reviewExcerpt ? {reviewExcerpt} : {}),
              },
            }
          : {}),
      };
      resultsByIdentity.set(identity, {score, match});
    }
  }

  if (shouldSearchRead && hydratedReading) {
    const matchedOwnedBookKeys = new Set(
      Array.from(resultsByIdentity.keys()).map(k => k.replace(/^owned:/, '')),
    );
    for (const entry of hydratedReading.entries) {
      if (
        entry.owned &&
        entry.libraryId &&
        entry.bookId &&
        matchedOwnedBookKeys.has(`${entry.libraryId}:${entry.bookId}`)
      ) {
        continue;
      }
      const score = scoreBookSearchMatch({
        queryText,
        queryTokens,
        queryIsbn,
        title: entry.title,
        author: entry.author,
        series: entry.series,
        primaryGenre: entry.primaryGenre,
        subgenres: entry.subgenres,
        isbn: entry.isbn,
        cleanIsbn: entry.cleanIsbn,
      });
      if (score <= 0) {
        continue;
      }

      const reviewExcerpt = buildReviewExcerpt(entry.reviewText);
      const bookName =
        entry.owned &&
        entry.libraryId &&
        entry.bookId &&
        isSafeBookId(entry.bookId)
          ? `libraries/${entry.libraryId}/books/${entry.bookId}`
          : undefined;
      const match: PublicPersonalBookSearchMatch = {
        ...(bookName ? {bookName} : {}),
        title: entry.title,
        author: entry.author,
        ...(entry.isbn ? {isbn: entry.isbn} : {}),
        ...(entry.publishedDate ? {publishedDate: entry.publishedDate} : {}),
        ...(entry.primaryGenre ? {primaryGenre: entry.primaryGenre} : {}),
        ...(entry.series ? {series: entry.series} : {}),
        ...(entry.format ? {format: entry.format} : {}),
        owned: entry.owned,
        ...(entry.owned && entry.libraryId
          ? {
              libraryName: `libraries/${entry.libraryId}`,
              libraryDisplayName: entry.libraryDisplayName,
            }
          : {}),
        readingState: {
          name: `users/me/readingStates/${entry.stateKey}`,
          status: entry.status,
          ...(entry.rating !== undefined ? {rating: entry.rating} : {}),
          ...(entry.startedAt !== undefined
            ? {startedAt: entry.startedAt}
            : {}),
          ...(entry.finishedAt !== undefined
            ? {finishedAt: entry.finishedAt}
            : {}),
          ...(entry.readMarker !== undefined
            ? {readMarker: entry.readMarker}
            : {}),
          ...(reviewExcerpt ? {reviewExcerpt} : {}),
        },
      };
      resultsByIdentity.set(`read:${entry.stateKey}`, {score, match});
    }
  }

  const ranked = Array.from(resultsByIdentity.values()).sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (a.match.owned !== b.match.owned) {
      return a.match.owned ? -1 : 1;
    }
    return a.match.title.localeCompare(b.match.title);
  });

  return publicSearchPersonalBooksResponseSchema.parse({
    matches: ranked.slice(0, query.pageSize).map(r => r.match),
    totalCount: ranked.length,
  });
}

/**
 * AIP-132: Lists the caller's personal reading states across both owned and unowned books.
 */
export async function listReadingStates(
  ctx: AgentKnowledgeContext,
  rawQuery?: PublicListReadingStatesQuery | Record<string, unknown>,
): Promise<PublicListReadingStatesResponse> {
  assertScope(ctx.grantedScopes, 'reading:read');
  const query = publicListReadingStatesQuerySchema.parse(rawQuery ?? {});
  const {entries, counts} = await loadHydratedReadingStateEntries(ctx.user);

  const finishedAfterMs = query.finishedAfter
    ? Date.parse(query.finishedAfter)
    : undefined;
  const finishedBeforeMs = query.finishedBefore
    ? Date.parse(query.finishedBefore)
    : undefined;

  if (finishedAfterMs !== undefined && Number.isNaN(finishedAfterMs)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Invalid finishedAfter ISO date parameter.',
    });
  }
  if (finishedBeforeMs !== undefined && Number.isNaN(finishedBeforeMs)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Invalid finishedBefore ISO date parameter.',
    });
  }

  const filtered = entries.filter(entry => {
    if (query.status !== 'all' && entry.status !== query.status) {
      return false;
    }
    if (
      query.minRating !== undefined &&
      (entry.rating === undefined || entry.rating < query.minRating)
    ) {
      return false;
    }
    if (query.hasReview !== undefined) {
      const hasReview = Boolean(entry.reviewText);
      if (hasReview !== query.hasReview) {
        return false;
      }
    }
    if (query.ownership === 'owned' && !entry.owned) {
      return false;
    }
    if (query.ownership === 'unowned' && entry.owned) {
      return false;
    }
    if (finishedAfterMs !== undefined || finishedBeforeMs !== undefined) {
      if (entry.status !== 'finished' || entry.readMarker === 'bulk') {
        return false;
      }
      const finMs = getEffectiveFinishedTimestampMs({
        readMarker: entry.readMarker,
        finishedAt: entry.finishedAt,
      });
      if (finMs <= 0) {
        return false;
      }
      if (finishedAfterMs !== undefined && finMs < finishedAfterMs) {
        return false;
      }
      if (finishedBeforeMs !== undefined && finMs > finishedBeforeMs) {
        return false;
      }
    }
    return true;
  });

  let sorted: HydratedReadingStateEntry[];
  if (query.orderBy === 'rating desc') {
    sorted = [...filtered].sort((a, b) => {
      const ratingDiff = (b.rating ?? 0) - (a.rating ?? 0);
      if (ratingDiff !== 0) {
        return ratingDiff;
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  } else if (query.orderBy === 'updatedAt desc') {
    sorted = [...filtered].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
  } else {
    sorted = [...filtered].sort((a, b) => {
      const aActivity =
        a.status === 'finished'
          ? getEffectiveFinishedTimestampMs({
              readMarker: a.readMarker,
              finishedAt: a.finishedAt,
            })
          : a.status === 'reading'
            ? (parseIsoOrDateMs(a.startedAt) ??
              parseIsoOrDateMs(a.updatedAt) ??
              0)
            : (parseIsoOrDateMs(a.updatedAt) ?? 0);
      const bActivity =
        b.status === 'finished'
          ? getEffectiveFinishedTimestampMs({
              readMarker: b.readMarker,
              finishedAt: b.finishedAt,
            })
          : b.status === 'reading'
            ? (parseIsoOrDateMs(b.startedAt) ??
              parseIsoOrDateMs(b.updatedAt) ??
              0)
            : (parseIsoOrDateMs(b.updatedAt) ?? 0);
      if (bActivity !== aActivity) {
        return bActivity - aActivity;
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }

  const {pageItems, nextPageToken} = paginateItems(
    sorted,
    query.pageSize,
    query.pageToken,
  );

  const synopsisByBookKey = new Map<string, string>();
  if (query.view === 'FULL' && pageItems.length > 0) {
    const idsByLibrary = new Map<string, string[]>();
    for (const entry of pageItems) {
      if (entry.owned && entry.libraryId && entry.bookId) {
        const list = idsByLibrary.get(entry.libraryId) ?? [];
        list.push(entry.bookId);
        idsByLibrary.set(entry.libraryId, list);
      }
    }
    await Promise.all(
      Array.from(idsByLibrary.entries()).map(async ([libId, bookIds]) => {
        const {details} = await getBookDetailsChunk(
          ctx.user.uid,
          ctx.user.email,
          libId,
          bookIds,
          {skipAccessCheck: true, fields: ['synopsis']},
        );
        for (const [bId, payload] of Object.entries(details)) {
          if (payload.synopsis) {
            synopsisByBookKey.set(`${libId}:${bId}`, payload.synopsis);
          }
        }
      }),
    );
  }

  return publicListReadingStatesResponseSchema.parse({
    readingStates: pageItems.map(entry =>
      toPublicReadingStateResource(
        entry,
        query.view,
        entry.libraryId && entry.bookId
          ? synopsisByBookKey.get(`${entry.libraryId}:${entry.bookId}`)
          : undefined,
      ),
    ),
    ...(nextPageToken ? {nextPageToken} : {}),
    totalCount: sorted.length,
    counts,
  });
}

/**
 * AIP-131: Retrieves a single personal reading state resource by `stateKey`.
 */
export async function getReadingState(
  ctx: AgentKnowledgeContext,
  rawStateKey: string,
  rawView?: string,
): Promise<PublicReadingStateResource> {
  assertScope(ctx.grantedScopes, 'reading:read');
  const trimmedKey = (rawStateKey || '').trim();
  if (!trimmedKey || !/^[a-zA-Z0-9:_-]+$/.test(trimmedKey)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Invalid readingState key parameter.',
    });
  }
  const view = publicKnowledgeViewEnum.parse(rawView ?? 'FULL');
  const {entries} = await loadHydratedReadingStateEntries(ctx.user);
  const found = entries.find(e => e.stateKey === trimmedKey);
  if (!found) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Reading state not found.',
    });
  }

  let synopsis: string | undefined;
  if (view === 'FULL' && found.owned && found.libraryId && found.bookId) {
    const {details} = await getBookDetailsChunk(
      ctx.user.uid,
      ctx.user.email,
      found.libraryId,
      [found.bookId],
      {skipAccessCheck: true, fields: ['synopsis']},
    );
    synopsis = normalizeOptionalString(details[found.bookId]?.synopsis);
  }

  return toPublicReadingStateResource(found, view, synopsis);
}

/**
 * AIP-131 Singleton: Synthesizes a compact (~2–4 KB) reader profile combining
 * reading stats, currently reading, recent activity, all-time favorites, recency-aware
 * taste signals, and precomputed thematic clusters.
 */
export async function getReaderProfile(
  ctx: AgentKnowledgeContext,
): Promise<PublicReaderProfile> {
  assertScope(ctx.grantedScopes, 'reading:read');
  const db = getAdminDb();
  const hasLibrariesRead = doesGrantedScopesSatisfy(
    ctx.grantedScopes,
    'libraries:read',
  );

  const [shelfSummary, editableLibraries, constellation, userSnap, hydrated] =
    await Promise.all([
      getPersonalReadingShelf(ctx.user.uid, ctx.user.email, {
        includeReviewText: true,
      }),
      listEditableLibrariesInternal(ctx.user),
      getConstellationTopology(ctx.user.uid),
      db.collection('users').doc(ctx.user.uid).get(),
      loadHydratedReadingStateEntries(ctx.user),
    ]);

  let displayName =
    normalizeOptionalString(ctx.user.displayName) ||
    normalizeOptionalString(ctx.user.name) ||
    'Reader';
  let username: string | undefined;
  if (userSnap.exists) {
    try {
      const profile = userProfileConverter.fromFirestore(
        ctx.user.uid,
        userSnap.data() || {},
      );
      const profileDisplayName = normalizeOptionalString(profile.displayName);
      if (profileDisplayName) {
        displayName = profileDisplayName;
      }
      const profileUsername = normalizeOptionalString(profile.username);
      if (profileUsername) {
        username = profileUsername;
      }
    } catch {
      // Fall back to verified token display name
    }
  }

  const editableIds = new Set(editableLibraries.map(l => l.id));
  const stateKeyByBookId = new Map<string, HydratedReadingStateEntry>();
  const stateKeyByIsbn = new Map<string, HydratedReadingStateEntry>();
  for (const entry of hydrated.entries) {
    if (entry.libraryId && entry.bookId) {
      stateKeyByBookKeyHelper(
        stateKeyByBookId,
        `${entry.libraryId}:${entry.bookId}`,
        entry,
      );
    }
    if (entry.cleanIsbn) {
      stateKeyByIsbn.set(entry.cleanIsbn, entry);
    }
  }

  const toHighlight = (item: TrackedBookItem) => {
    const owned = Boolean(
      item.libraryId &&
      editableIds.has(item.libraryId) &&
      item.ownershipStatus !== 'unowned' &&
      !item.isVirtual,
    );
    const cleanIsbn = normalizeTrackerIsbnKey(item.cleanIsbn || item.isbn);
    const matchedEntry =
      (item.libraryId
        ? stateKeyByBookId.get(`${item.libraryId}:${item.id}`)
        : undefined) ?? (cleanIsbn ? stateKeyByIsbn.get(cleanIsbn) : undefined);
    const stateKey =
      matchedEntry?.stateKey ??
      (item.libraryId && isSafeBookId(item.id)
        ? `book:${item.libraryId}:${item.id}`
        : `ext:${cleanIsbn || 'unknown'}`);
    const bookName =
      owned && item.libraryId && isSafeBookId(item.id)
        ? `libraries/${item.libraryId}/books/${item.id}`
        : undefined;
    const reviewExcerpt = buildReviewExcerpt(item.userReview);
    const startedAt =
      item.startedAt === null
        ? null
        : item.startedAt !== undefined
          ? (normalizeFirestoreTimestamp(item.startedAt) ?? null)
          : undefined;
    const finishedAt =
      item.finishedAt === null
        ? null
        : item.finishedAt !== undefined
          ? (normalizeFirestoreTimestamp(item.finishedAt) ?? null)
          : undefined;
    return {
      ...(bookName ? {bookName} : {}),
      readingStateName: `users/me/readingStates/${stateKey}`,
      title: normalizeOptionalString(item.title) || 'Untitled Book',
      author: normalizeOptionalString(item.author) || 'Unknown Author',
      ...(normalizeOptionalString(item.primaryGenre)
        ? {primaryGenre: normalizeOptionalString(item.primaryGenre)}
        : {}),
      ...(typeof item.userRating === 'number' &&
      item.userRating >= 1 &&
      item.userRating <= 5
        ? {rating: Math.round(item.userRating)}
        : {}),
      ...(startedAt !== undefined ? {startedAt} : {}),
      ...(finishedAt !== undefined ? {finishedAt} : {}),
      owned,
      ...(reviewExcerpt ? {reviewExcerpt} : {}),
    };
  };

  const currentlyReading = shelfSummary.items
    .filter(item => item.readingStatus === 'reading')
    .slice(0, 10)
    .map(toHighlight);

  const recentFinished = sortFinishedBooksByRecency(
    shelfSummary.items.filter(
      item => item.readingStatus === 'finished' && item.readMarker !== 'bulk',
    ),
  )
    .slice(0, 10)
    .map(toHighlight);

  const allTimeFavorites = [...shelfSummary.items]
    .filter(
      item =>
        item.readingStatus === 'finished' &&
        typeof item.userRating === 'number' &&
        item.userRating >= 4,
    )
    .sort((a, b) => {
      const ratingDiff = (b.userRating ?? 0) - (a.userRating ?? 0);
      if (ratingDiff !== 0) {
        return ratingDiff;
      }
      const finB = getEffectiveFinishedTimestampMs(b);
      const finA = getEffectiveFinishedTimestampMs(a);
      return finB - finA;
    })
    .slice(0, 10)
    .map(toHighlight);

  const tasteProfile = buildReaderTasteProfile(shelfSummary, []);

  const dislikedGenres = Array.from(tasteProfile.negativeGenreWeights.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([genre]) => genre);
  const dislikedAuthors = Array.from(
    new Set(
      tasteProfile.negativeSignals
        .map(sig => normalizeOptionalString(sig.author))
        .filter((a): a is string => Boolean(a)),
    ),
  ).slice(0, 6);

  const bookLookup = new Map<string, TrackedBookItem>();
  for (const item of shelfSummary.items) {
    bookLookup.set(item.id, item);
    if (item.libraryId) {
      bookLookup.set(`${item.libraryId}:${item.id}`, item);
    }
  }

  const themes = constellation
    ? constellation.clusters.slice(0, 15).map(cluster => {
        const clusterPoints = constellation.points.filter(
          pt => pt.clusterId === cluster.id,
        );
        const sampleTitles: string[] = [];
        for (const pt of clusterPoints) {
          if (sampleTitles.length >= 4) {
            break;
          }
          const matched =
            (pt.libraryId
              ? bookLookup.get(`${pt.libraryId}:${pt.bookId}`)
              : undefined) ?? bookLookup.get(pt.bookId);
          if (matched?.title) {
            sampleTitles.push(matched.title);
          }
        }
        return {
          id: cluster.id,
          name: cluster.name,
          thesis: cluster.thesis,
          bookCount: clusterPoints.length,
          sampleTitles,
        };
      })
    : [];

  const reviewedCount = shelfSummary.items.filter(item =>
    Boolean(normalizeOptionalString(item.userReview)),
  ).length;
  const ownedBookCount = editableLibraries.reduce(
    (sum, lib) => sum + lib.bookCount,
    0,
  );

  return publicReaderProfileSchema.parse({
    name: 'users/me/readingProfile',
    displayName,
    ...(username ? {username} : {}),
    summary: {
      ...(hasLibrariesRead
        ? {
            ownedLibraryCount: editableLibraries.length,
            ownedBookCount,
          }
        : {}),
      readingCount: shelfSummary.counts.reading,
      finishedCount: shelfSummary.counts.finished,
      wantToReadCount: shelfSummary.counts.want_to_read,
      abandonedCount: shelfSummary.counts.abandoned,
      reviewedCount,
    },
    currentlyReading,
    recentActivity: recentFinished,
    allTimeFavorites,
    tasteSignals: {
      topGenres: tasteProfile.topGenres,
      recentGenres: tasteProfile.recentGenres,
      topSubgenres: tasteProfile.topSubgenres,
      topAuthors: tasteProfile.topAuthors,
      recentAuthors: tasteProfile.recentAuthors,
      activeSeries: tasteProfile.activeSeries.map(series => ({
        seriesName: series.seriesName,
        maxVolume: series.maxVolume,
        author: series.author,
      })),
      dislikedGenres,
      dislikedAuthors,
    },
    themes,
    updatedAt: new Date().toISOString(),
  });
}

function stateKeyByBookKeyHelper(
  map: Map<string, HydratedReadingStateEntry>,
  key: string,
  entry: HydratedReadingStateEntry,
): void {
  if (!map.has(key)) {
    map.set(key, entry);
  }
}

/**
 * AIP-131 Singleton: Returns the user's precomputed thematic reading clusters
 * (stripped of raw UMAP x/y coordinates and vector embeddings).
 */
export async function getReadingConstellation(
  ctx: AgentKnowledgeContext,
): Promise<PublicReadingConstellation> {
  assertScope(ctx.grantedScopes, 'reading:read');
  const constellation = await getConstellationTopology(ctx.user.uid);
  if (!constellation) {
    return publicReadingConstellationSchema.parse({
      name: 'users/me/constellation',
      available: false,
      bookCount: 0,
      clusters: [],
    });
  }

  const [shelfSummary, editableLibraries] = await Promise.all([
    getPersonalReadingShelf(ctx.user.uid, ctx.user.email, {
      includeReviewText: false,
    }),
    listEditableLibrariesInternal(ctx.user),
  ]);
  const editableIds = new Set(editableLibraries.map(l => l.id));

  const bookLookup = new Map<string, TrackedBookItem>();
  for (const item of shelfSummary.items) {
    bookLookup.set(item.id, item);
    if (item.libraryId) {
      bookLookup.set(`${item.libraryId}:${item.id}`, item);
    }
  }

  const clusters = constellation.clusters.slice(0, 30).map(cluster => {
    const clusterPoints = constellation.points.filter(
      pt => pt.clusterId === cluster.id,
    );
    const books = clusterPoints
      .map(pt => {
        const matched =
          (pt.libraryId
            ? bookLookup.get(`${pt.libraryId}:${pt.bookId}`)
            : undefined) ?? bookLookup.get(pt.bookId);
        if (!matched) {
          return null;
        }
        const owned = Boolean(
          matched.libraryId &&
          editableIds.has(matched.libraryId) &&
          matched.ownershipStatus !== 'unowned' &&
          !matched.isVirtual,
        );
        const bookName =
          owned && matched.libraryId && isSafeBookId(matched.id)
            ? `libraries/${matched.libraryId}/books/${matched.id}`
            : undefined;
        return {
          ...(bookName ? {bookName} : {}),
          title: normalizeOptionalString(matched.title) || 'Untitled Book',
          author: normalizeOptionalString(matched.author) || 'Unknown Author',
          ...(normalizeOptionalString(matched.primaryGenre)
            ? {primaryGenre: normalizeOptionalString(matched.primaryGenre)}
            : {}),
          ...(typeof matched.userRating === 'number' &&
          matched.userRating >= 1 &&
          matched.userRating <= 5
            ? {rating: Math.round(matched.userRating)}
            : {}),
          ...(matched.readingStatus
            ? {readingStatus: matched.readingStatus}
            : {}),
        };
      })
      .filter((b): b is NonNullable<typeof b> => b !== null)
      .slice(0, 100);

    return {
      id: cluster.id,
      name: cluster.name,
      thesis: cluster.thesis,
      bookCount: books.length,
      books,
    };
  });

  return publicReadingConstellationSchema.parse({
    name: 'users/me/constellation',
    available: true,
    bookCount: constellation.bookCount,
    updatedAt: constellation.updatedAt,
    clusters,
  });
}
