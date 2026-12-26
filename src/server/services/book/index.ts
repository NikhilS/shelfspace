import {
  getBook,
  listBooks,
  getBookDetailsChunk,
  syncChanges,
  type ReadingStateSyncOverlay,
  type SyncBookChangesOptions,
  type SyncBookChangesResult,
} from './bookReadService';
import {
  createBook,
  updateBook,
  updateBookStatus,
  recordReadSwipeReview,
  deleteBook,
  batchUpsert,
  mergeDuplicates,
} from './bookWriteService';
import {assertSafeDocId} from './bookWriteIds';
import {listReviews, addReview, reviewDocConverter} from './bookReviewService';
import {
  getConstellationTopology,
  saveClusterCoordinates,
  saveConstellationTopology,
  constellationTopologyConverter,
} from './constellationTopologyService';
import {
  BOOK_DUPLICATE_PROJECTION_FIELDS,
  BOOK_HERO_PROJECTION_FIELDS,
  BOOK_LIST_PROJECTION_FIELDS,
  BookPartitioner,
  bookDocConverter,
  bookDetailsDocConverter,
  computeBookMissingFlags,
  computePrimaryGenreLower,
  HEAVY_FIELDS,
  normalizeFirestoreTimestamp,
  sanitizeTemporalMetadata,
  stripInlineDataSpineFromBook,
} from './bookPartitioner';
import {
  bookTombstoneConverter,
  clearBookTombstoneInBatch,
  queryDeletedBookIdsSince,
  stageBookTombstoneInBatch,
} from './bookTombstoneLedger';
import {
  computeReadingStateKey,
  parseBookOrStateIdentifier,
  resolveReadingStateKeyType,
  readingStateConverter,
  getReadingStatesCollection,
  buildBookSnapshotFromData,
  buildReadingStateUpsertPayload,
  normalizeReadingStateDoc,
  fetchUserReadingStateForBook,
  fetchUserReadingStatesDelta,
  fetchUserReadingStatesMap,
  fetchUserReadingStatesProjection,
  fetchUserExportReviewsProjection,
  loadUserReadingStatesMap,
  loadUserReadingStatesProjection,
  READING_STATE_OVERLAY_FIELDS,
  resolveReadingStateFromMap,
  overlayReadingStateOnBook,
} from './readingStateLedger';

export class BookService {
  static createBook = createBook;
  static updateBook = updateBook;
  static updateBookStatus = updateBookStatus;
  static recordReadSwipeReview = recordReadSwipeReview;
  static deleteBook = deleteBook;
  static batchUpsert = batchUpsert;
  static mergeDuplicates = mergeDuplicates;
  static getBook = getBook;
  static listBooks = listBooks;
  static syncChanges = syncChanges;
  static listReviews = listReviews;
  static addReview = addReview;
  static getBookDetailsChunk = getBookDetailsChunk;
  static getConstellationTopology = getConstellationTopology;
  static saveConstellationTopology = saveConstellationTopology;
  static saveClusterCoordinates = saveClusterCoordinates;
}

export {
  createBook,
  updateBook,
  updateBookStatus,
  recordReadSwipeReview,
  deleteBook,
  batchUpsert,
  mergeDuplicates,
  assertSafeDocId,
  getBook,
  listBooks,
  syncChanges,
  listReviews,
  addReview,
  reviewDocConverter,
  getBookDetailsChunk,
  getConstellationTopology,
  saveConstellationTopology,
  saveClusterCoordinates,
  constellationTopologyConverter,
  type ReadingStateSyncOverlay,
  type SyncBookChangesOptions,
  type SyncBookChangesResult,
  BOOK_DUPLICATE_PROJECTION_FIELDS,
  BOOK_HERO_PROJECTION_FIELDS,
  BOOK_LIST_PROJECTION_FIELDS,
  BookPartitioner,
  bookDocConverter,
  bookDetailsDocConverter,
  computeBookMissingFlags,
  computePrimaryGenreLower,
  HEAVY_FIELDS,
  normalizeFirestoreTimestamp,
  sanitizeTemporalMetadata,
  stripInlineDataSpineFromBook,
  bookTombstoneConverter,
  clearBookTombstoneInBatch,
  queryDeletedBookIdsSince,
  stageBookTombstoneInBatch,
  computeReadingStateKey,
  parseBookOrStateIdentifier,
  resolveReadingStateKeyType,
  readingStateConverter,
  getReadingStatesCollection,
  buildBookSnapshotFromData,
  buildReadingStateUpsertPayload,
  normalizeReadingStateDoc,
  fetchUserReadingStateForBook,
  fetchUserReadingStatesDelta,
  fetchUserReadingStatesMap,
  fetchUserReadingStatesProjection,
  fetchUserExportReviewsProjection,
  loadUserReadingStatesMap,
  loadUserReadingStatesProjection,
  READING_STATE_OVERLAY_FIELDS,
  resolveReadingStateFromMap,
  overlayReadingStateOnBook,
};
