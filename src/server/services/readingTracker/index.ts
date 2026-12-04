import {
  getExportReviews,
  getPersonalReadingShelf,
  getUnreadLibraryBooks,
  searchUnifiedCatalog,
  trackBook,
  type ExportReviewEntry,
  type ExportReviewsResponse,
  type TrackedShelfStatus,
  type TrackedBookItem,
  type UnreadLibraryBookItem,
  type ReadingShelfSummary,
  type UnifiedLibrarySearchMatch,
  type UnifiedExternalSearchMatch,
  type TrackBookInput,
} from './readingTrackerService';

export class ReadingTrackerService {
  static getExportReviews = getExportReviews;
  static getPersonalReadingShelf = getPersonalReadingShelf;
  static getUnreadLibraryBooks = getUnreadLibraryBooks;
  static searchUnifiedCatalog = searchUnifiedCatalog;
  static trackBook = trackBook;
}

export {
  getExportReviews,
  getPersonalReadingShelf,
  getUnreadLibraryBooks,
  searchUnifiedCatalog,
  trackBook,
  type ExportReviewEntry,
  type ExportReviewsResponse,
  type TrackedShelfStatus,
  type TrackedBookItem,
  type UnreadLibraryBookItem,
  type ReadingShelfSummary,
  type UnifiedLibrarySearchMatch,
  type UnifiedExternalSearchMatch,
  type TrackBookInput,
};
