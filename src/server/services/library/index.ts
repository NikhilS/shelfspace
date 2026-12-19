import {
  verifyLibraryAccess,
  upsertCollaborator,
  removeCollaborator,
  getCollaboratorStatuses,
} from './libraryShareService';
import {
  getUserLibraries,
  getLibrary,
  createLibrary,
  updateLibrary,
  deleteLibrary,
  libraryDocConverter,
  LibraryApiRecord,
} from './libraryCrudService';
import {LibraryMetadataCache} from './libraryMetadataCache';
import {
  resetMetadata,
  auditPlaceholderCovers,
  listAllowedDuplicates,
  allowDuplicateGroup,
  allowedDuplicateConverter,
  uploadImage,
} from './librarySpruceService';
import {
  deriveBookAccentHex,
  parseRasterDimensions,
  upgradeCatalogCoverUrl,
  verifyHighQualityCoverUrl,
} from './heroCoverVerifier';
import {
  curateLibraryHero,
  evolveLibraryHeroOnBooksAdded,
  healLibraryHeroOnBooksRemoved,
  scheduleLibraryHeroEvolution,
} from './libraryHeroCurator';
export type {LibraryApiRecord};
export type {CoverQualityVerifier, RasterDimensions} from './heroCoverVerifier';
export type {
  CurateLibraryHeroOptions,
  CurateLibraryHeroResult,
  EvolveLibraryHeroOptions,
} from './libraryHeroCurator';

export class LibraryService {
  static verifyLibraryAccess = verifyLibraryAccess;
  static getUserLibraries = getUserLibraries;
  static resetMetadata = resetMetadata;
  static auditPlaceholderCovers = auditPlaceholderCovers;
  static getLibrary = getLibrary;
  static createLibrary = createLibrary;
  static updateLibrary = updateLibrary;
  static deleteLibrary = deleteLibrary;
  static upsertCollaborator = upsertCollaborator;
  static removeCollaborator = removeCollaborator;
  static getCollaboratorStatuses = getCollaboratorStatuses;
  static listAllowedDuplicates = listAllowedDuplicates;
  static allowDuplicateGroup = allowDuplicateGroup;
  static uploadImage = uploadImage;
  static curateLibraryHero = curateLibraryHero;
  static evolveLibraryHeroOnBooksAdded = evolveLibraryHeroOnBooksAdded;
  static healLibraryHeroOnBooksRemoved = healLibraryHeroOnBooksRemoved;
  static scheduleLibraryHeroEvolution = scheduleLibraryHeroEvolution;
}

export {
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
  upsertCollaborator,
  removeCollaborator,
  getCollaboratorStatuses,
  listAllowedDuplicates,
  allowDuplicateGroup,
  allowedDuplicateConverter,
  uploadImage,
  curateLibraryHero,
  evolveLibraryHeroOnBooksAdded,
  healLibraryHeroOnBooksRemoved,
  scheduleLibraryHeroEvolution,
  verifyHighQualityCoverUrl,
  parseRasterDimensions,
  deriveBookAccentHex,
  upgradeCatalogCoverUrl,
};
