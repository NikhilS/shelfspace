export {
  analyzeCoverBuffer,
  clearCoverAssetCacheForTests,
  collectVerifiedCovers,
  computePerceptualKeyColor,
  countQuantizedDistinctColors,
  type CoverAsset,
  type CoverAssetFetcher,
  fetchCoverAsset,
  isSyntacticallyPlausibleCoverUrl,
  rgbToHsl,
  upgradeCatalogCoverUrl,
} from './coverAssets';
export {
  buildHeroRenditionStoragePath,
  deleteStaleHeroAssets,
  saveLibraryAsset,
} from './heroArtStorage';
export {
  advanceBundledPosterIndex,
  buildDefaultHeroConfig,
} from './heroDefaults';
export {
  clearPendingHeroRefreshesForTests,
  decideHeroRefresh,
  type HeroRefreshDecision,
  type HeroRefreshTask,
  scheduleHeroRefresh,
} from './heroRefreshPolicy';
export {
  executeBackgroundHeroRefresh,
  HERO_RENDER_LEASE_DURATION_MS,
  renderLibraryHero,
  type RenderLibraryHeroDeps,
  type RenderLibraryHeroOptions,
  type RenderLibraryHeroResult,
  selectCoversForHeroStyle,
} from './heroRenderService';
export {
  buildIllustratedSanctuaryPrompt,
  buildStudioPosterPrompt,
  cropMasterToRenditions,
  generateHeroIllustration,
  type IllustratedHeroStyle,
  type IllustrationThemeContext,
  loadStudioPosterStyleAnchor,
  resetStyleAnchorCacheForTests,
} from './illustrations';
export {
  type CoverBasedHeroStyle,
  isCoverBasedHeroStyle,
  renderCoverHeroStyle,
} from './renderers';
export {
  buildHeroPlaceholder,
  encodeRenditionWebp,
  getRenditionSpec,
  type RawRgbImage,
  RENDITION_SPECS,
  type RenditionSpec,
} from './renditions';
export {
  allocateSquareRootQuotas,
  HERO_REGION_LABELS,
  type HeroCandidate,
  type HeroRegionKey,
  resolveHeroRegionKey,
  sampleRepresentativeCandidates,
  summarizeHeroComposition,
  toHeroCandidate,
  toHeroCandidateFromRaw,
} from './representativeSampler';
