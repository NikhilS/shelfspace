export {
  AbstractEnrichmentProvider,
  BatchSizeExceededError,
  type EnrichmentProviderContext,
} from './abstractEnrichmentProvider';
export {
  applyNonDestructiveBonusCatalogPatch,
  extractBonusCatalogFields,
  hydrateCatalogForResidualBooks,
  mergeBonusCatalogFields,
} from './bonusCatalogPatcher';
export {
  type CompiledDagStage,
  compileEnrichmentDag,
  type EnrichmentDagNode,
  type EnrichmentExecutionPlan,
  formatEnrichmentTaskKey,
  getTransitiveAncestors,
  GLOBAL_ENRICHMENT_DAG,
  planEnrichmentExecution,
  type PlanEnrichmentOptions,
  type PlannedDagStage,
  type PlannedProviderStageBucket,
  type PlannedTaskSpec,
  validateEnrichmentDag,
} from './enrichmentDag';
export {
  collectProviderBackpressureSummaries,
  enrichmentOrchestrator,
  EnrichmentOrchestrator,
  type EnrichmentOrchestratorResult,
  type OrchestratorBatchCommittedEvent,
  type RunEnrichmentPlanParams,
} from './enrichmentOrchestrator';
export {
  commitPendingEnrichmentWrites,
  createEnrichmentWriteCollector,
  isNonEmptyMetadataValue,
  type PendingEnrichmentWriteOperation,
  type PerBookBatchCommitUpdate,
} from './enrichmentWriteBuilder';
export {
  type CommittedBatchReport,
  type DraftEnrichmentSummary,
  type EnrichmentPersistenceTarget,
  FirestoreLibraryPersistenceTarget,
  InMemoryDraftPersistenceTarget,
  type LoadedLibraryEnrichmentDataset,
} from './persistenceTargets';
export {AuthorBioMetadataProvider} from './providers/AuthorBioMetadataProvider';
export {CoverImageMetadataProvider} from './providers/CoverImageMetadataProvider';
export {EmbeddingMetadataProvider} from './providers/EmbeddingMetadataProvider';
export {GenreMetadataProvider} from './providers/GenreMetadataProvider';
export {GeoMetadataProvider} from './providers/GeoMetadataProvider';
export {SeriesMetadataProvider} from './providers/SeriesMetadataProvider';
export {SynopsisMetadataProvider} from './providers/SynopsisMetadataProvider';
export {TemporalMetadataProvider} from './providers/TemporalMetadataProvider';
export {MetadataRegistry, metadataRegistry} from './registry';
