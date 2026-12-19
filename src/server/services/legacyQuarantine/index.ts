export {
  DEPRECATED_BOOK_DETAILS_KEYS,
  DEPRECATED_ROOT_BOOK_KEYS,
  extractRescuedLegacyBookDetails,
  NON_NULLABLE_OPTIONAL_BOOK_KEYS,
  normalizeLegacyClusterCoordinates,
  normalizeLegacyEnrichmentStatusField,
  normalizeLegacyGeoField,
  normalizeLegacyTemporalField,
  type NormalizedLegacyFieldResult,
} from './legacyBookFields';

export {
  canRunBackgroundSelfHeal,
  normalizeLegacyBookDetailsReadCandidate,
  normalizeLegacyBookReadCandidate,
  scheduleBookDetailsSelfHeal,
  scheduleBookSelfHeal,
  type BookSelfHealPlan,
} from './legacyBookReadHealer';

export {
  collectDeprecatedLibraryFieldDeletes,
  DEPRECATED_BOOK_SNAPSHOT_KEYS,
  DEPRECATED_LIBRARY_DOC_KEYS,
  DEPRECATED_USER_PROFILE_KEYS,
  scheduleLibrarySelfHeal,
  scheduleReadingStateSelfHeal,
  scheduleUserProfileSelfHeal,
  stripDeprecatedReadingStateSnapshotFields,
  stripDeprecatedUserProfileFields,
} from './legacyEntityQuarantine';

export {
  auditAndSweepLegacySchema,
  type CollectionLegacyAuditSummary,
  type LegacySchemaAuditReport,
} from './legacySchemaAuditor';
