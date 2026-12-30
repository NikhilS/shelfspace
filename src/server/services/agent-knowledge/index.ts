import {
  getOwnedBook,
  getOwnedLibrary,
  getReaderProfile,
  getReadingConstellation,
  getReadingState,
  listOwnedBooks,
  listOwnedLibraries,
  listReadingStates,
  searchPersonalBooks,
  type AgentKnowledgeContext,
} from './knowledgeService';

export const AgentKnowledgeService = {
  listOwnedLibraries,
  getOwnedLibrary,
  listOwnedBooks,
  getOwnedBook,
  searchPersonalBooks,
  listReadingStates,
  getReadingState,
  getReaderProfile,
  getReadingConstellation,
};

export {
  getOwnedBook,
  getOwnedLibrary,
  getReaderProfile,
  getReadingConstellation,
  getReadingState,
  listOwnedBooks,
  listOwnedLibraries,
  listReadingStates,
  searchPersonalBooks,
  type AgentKnowledgeContext,
};
