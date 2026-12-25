export type {
  CanonicalReadingStatus,
  CommitBookDeleteDeltaParams,
  CommitBookReviewDeltaParams,
  CommitBookUpsertDeltaParams,
  CommitReadingStatusDeltaParams,
  OptimisticBookEditParams,
  OptimisticReadingStatusParams,
  ReadingStatusCacheUtils,
  TrpcCacheSlot,
} from './types';

export {
  buildBookSnapshotHint,
  cancelSlotIfWarm,
  normalizeReadingStatus,
  patchBookInListCache,
  recalculateShelfCounts,
  setLibraryPendingStagedCountInCaches,
} from './snapshotHelpers';

export {
  commitBookDeleteDelta,
  commitBookReviewDelta,
  commitBookUpsertDelta,
  commitReadingStatusDelta,
  invalidateReadingStatusQueries,
  removeBookFromReadingCaches,
} from './deltaCommitters';

export {
  applyOptimisticBookEditPatch,
  applyOptimisticReadingStatusPatch,
} from './optimisticPatches';

export {
  applySyncChangesDeltaDetailed,
  applySyncChangesDeltaToCaches,
  commitLibraryMetadataDelta,
  reconcileLibraryHeroDelta,
  resetHeroReconciliationsForTests,
  shouldReconcileLibraryHero,
  type ApplySyncChangesDeltaResult,
  type SyncChangesDeltaPayload,
  type SyncReadingStateOverlay,
} from './syncChangesDelta';
