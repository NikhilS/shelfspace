export {
  type ActiveSeriesSignal,
  buildReaderTasteProfile,
  type BuildReaderTasteProfileOptions,
  computeDismissedRecommendationKey,
  isCandidateDismissed,
  isCandidateExcluded,
  normalizeRecommendationIsbn,
  normalizeRecommendationText,
  parseSeriesVolume,
  type ReaderTasteProfile,
} from './tasteProfile';
export {
  buildWeightedTasteCentroid,
  cosineSimilarity,
  fetchBookEmbeddingsMap,
  scoreCandidateEmbedding,
  type SemanticEmbeddingMatch,
  type WeightedEmbeddingAnchor,
} from './embeddingScorer';
export {
  scoreUnreadShelfCandidates,
  type ScoreUnreadShelfOptions,
} from './shelfScorer';
export {
  discoverAiCuratorCandidates,
  discoverCatalogGraphCandidates,
  mergeAndFilterRecommendations,
} from './catalogGraphRerank';
export {
  dismissRecommendationForUser,
  getRecommendationsForUser,
  RecommendationService,
} from './recommendationService';
