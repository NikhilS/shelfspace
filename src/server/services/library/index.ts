import {
  captureLibraryAccess,
  getVirtualLibraryId,
  verifyLibraryAccess,
  upsertCollaborator,
  removeCollaborator,
  getCollaboratorStatuses,
} from './libraryShareService';
import {
  deleteOwnedCoverBlobs,
  uploadSpineDataUriToStorage,
} from './coverStorageCleanup';
import {
  getUserLibraries,
  getLibrary,
  createLibrary,
  updateLibrary,
  deleteLibrary,
  libraryDocConverter,
  type LibraryApiRecord,
} from './libraryCrudService';
import {
  LibraryMetadataCache,
  libraryMetadataCache,
} from './libraryMetadataCache';
import {
  resetMetadata,
  auditPlaceholderCovers,
  listAllowedDuplicates,
  allowDuplicateGroup,
  allowedDuplicateConverter,
  uploadImage,
} from './libraryShelfCareService';
import {
  deriveBookAccentHex,
  parseRasterDimensions,
  upgradeCatalogCoverUrl,
  verifyHighQualityCoverUrl,
} from './heroCoverVerifier';
import {
  curateLibraryHero,
  evolveLibraryHeroOnBooksAdded,
  generateAndSaveAiHero,
  healLibraryHeroOnBooksRemoved,
  scheduleLibraryHeroEvolution,
} from './libraryHeroCurator';
export type {LibraryApiRecord};
export type {CoverQualityVerifier, RasterDimensions} from './heroCoverVerifier';
export type {
  CurateLibraryHeroOptions,
  CurateLibraryHeroResult,
  EvolveLibraryHeroOptions,
  GenerateAndSaveAiHeroOptions,
  GenerateAndSaveAiHeroResult,
} from './libraryHeroCurator';

export {
  captureLibraryAccess,
  deleteOwnedCoverBlobs,
  getVirtualLibraryId,
  uploadSpineDataUriToStorage,
  verifyLibraryAccess,
  getUserLibraries,
  resetMetadata,
  auditPlaceholderCovers,
  getLibrary,
  createLibrary,
  updateLibrary,
  deleteLibrary,
  libraryDocConverter,
  LibraryMetadataCache,
  libraryMetadataCache,
  upsertCollaborator,
  removeCollaborator,
  getCollaboratorStatuses,
  listAllowedDuplicates,
  allowDuplicateGroup,
  allowedDuplicateConverter,
  uploadImage,
  curateLibraryHero,
  generateAndSaveAiHero,
  evolveLibraryHeroOnBooksAdded,
  healLibraryHeroOnBooksRemoved,
  scheduleLibraryHeroEvolution,
  verifyHighQualityCoverUrl,
  parseRasterDimensions,
  deriveBookAccentHex,
  upgradeCatalogCoverUrl,
};
