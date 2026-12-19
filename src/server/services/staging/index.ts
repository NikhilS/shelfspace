import {
  computeStagedEnrichmentStatus,
  stagedBookDocConverter,
} from './stagedBookConverter';
import {
  buildDuplicateComparisonCandidateFromLiveBook,
  buildDuplicateComparisonCandidateFromStagedBook,
  enrichStagedBookInputs,
  matchStagedCandidateDuplicate,
  type DuplicateComparisonCandidate,
  type EnrichedStagedDraftFields,
} from './stagingEnricher';
import {
  approveStagedBooks,
  clearResolvedStagedBooks,
  listStagedBooks,
  rejectStagedBooks,
  restoreStagedBooks,
  stageBooks,
  updateStagedBook,
  type ApproveStagedBooksResult,
  type ClearResolvedStagedBooksResult,
  type ListStagedBooksResult,
  type RejectStagedBooksResult,
  type RestoreStagedBooksResult,
  type StageBooksResult,
  type StagedQueueCounts,
} from './stagingService';

export class StagingService {
  static stageBooks = stageBooks;
  static listStagedBooks = listStagedBooks;
  static updateStagedBook = updateStagedBook;
  static approveStagedBooks = approveStagedBooks;
  static rejectStagedBooks = rejectStagedBooks;
  static restoreStagedBooks = restoreStagedBooks;
  static clearResolvedStagedBooks = clearResolvedStagedBooks;
}

export {
  approveStagedBooks,
  buildDuplicateComparisonCandidateFromLiveBook,
  buildDuplicateComparisonCandidateFromStagedBook,
  clearResolvedStagedBooks,
  computeStagedEnrichmentStatus,
  enrichStagedBookInputs,
  listStagedBooks,
  matchStagedCandidateDuplicate,
  rejectStagedBooks,
  restoreStagedBooks,
  stageBooks,
  stagedBookDocConverter,
  updateStagedBook,
  type ApproveStagedBooksResult,
  type ClearResolvedStagedBooksResult,
  type DuplicateComparisonCandidate,
  type EnrichedStagedDraftFields,
  type ListStagedBooksResult,
  type RejectStagedBooksResult,
  type RestoreStagedBooksResult,
  type StageBooksResult,
  type StagedQueueCounts,
};
