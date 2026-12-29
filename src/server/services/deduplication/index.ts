export {
  allowedDuplicateConverter,
  isAuthorClusterAllowed,
  isBookClusterAllowed,
  loadAllowedDuplicates,
  recordDismissedDuplicate,
  removeDismissedDuplicate,
  type LoadedAllowedDuplicates,
} from './allowedDuplicatesStore';
export {
  detectAuthorClusters,
  type DetectedAuthorClustersOutput,
} from './authorClusterEngine';
export {
  cosineSimilarity,
  detectBookClusters,
  getReadingStatusPrecedence,
  type DetectedBookClustersOutput,
} from './bookClusterEngine';
export {
  computeCatalogFingerprint,
  deduplicationReportConverter,
  hashShortSignature,
  readCachedDeduplicationReport,
  writeCachedDeduplicationReport,
} from './deduplicationReportCache';
export {
  batchResolveDuplicatesWithProgress,
  dismissDuplicateCluster,
  getLibraryDuplicates,
  resolveDuplicateCluster,
  scanLibraryDuplicatesWithProgress,
  undoDismissDuplicateCluster,
  type BatchResolveDuplicatesResult,
  type ResolveDuplicateResult,
  type ScanStreamEvent,
} from './deduplicationService';
export {
  mergeAuthorCluster,
  type MergeAuthorClusterInput,
  type MergeAuthorClusterResult,
} from './mergeAuthorCluster';
export {
  mergeBookCluster,
  type MergeBookClusterInput,
  type MergeBookClusterResult,
} from './mergeBookCluster';
