import {
  type Book,
  type CanonicalEnrichmentType,
  type EnrichableBook,
  MetadataKey,
} from '../types';

export type BookDetailCellState =
  'filled' | 'not_applicable' | 'failed' | 'missing';

export interface EnrichmentDescriptor {
  readonly key: MetadataKey;
  readonly statusKey: CanonicalEnrichmentType;
  readonly label: string;
  readonly providerLabel: string;
  readonly requiresAiPlan: boolean;
  readonly isCatalogPrimary: boolean;
  hasValue(book: Book | EnrichableBook): boolean;
  isPresent(book: Book | EnrichableBook): boolean;
}

export const ENRICHMENT_DESCRIPTORS: readonly EnrichmentDescriptor[] = [
  {
    key: MetadataKey.GEO,
    statusKey: 'geo',
    label: 'Settings & Places',
    providerLabel: 'Gemini AI',
    requiresAiPlan: true,
    isCatalogPrimary: false,
    hasValue(book: Book | EnrichableBook): boolean {
      return Boolean(
        book.geoMetadata?.isNonEarth ||
        (Array.isArray(book.geoMetadata?.countries) &&
          book.geoMetadata.countries.length > 0),
      );
    },
    isPresent(book: Book | EnrichableBook): boolean {
      const status = book.enrichmentStatus || {};
      return Boolean(
        this.hasValue(book) ||
        status.geo === 'completed' ||
        status.geo === 'unsupported',
      );
    },
  },
  {
    key: MetadataKey.TEMPORAL,
    statusKey: 'temporal',
    label: 'Historical Eras',
    providerLabel: 'Gemini AI',
    requiresAiPlan: true,
    isCatalogPrimary: false,
    hasValue(book: Book | EnrichableBook): boolean {
      return Boolean(
        book.temporalMetadata &&
        !book.temporalMetadata.isNonHistorical &&
        (book.temporalMetadata.startYear !== undefined ||
          Boolean(book.temporalMetadata.eraName)),
      );
    },
    isPresent(book: Book | EnrichableBook): boolean {
      const status = book.enrichmentStatus || {};
      return Boolean(
        (book.temporalMetadata &&
          (book.temporalMetadata.isNonHistorical ||
            book.temporalMetadata.startYear !== undefined ||
            book.temporalMetadata.eraName ||
            book.temporalMetadata.rationale)) ||
        status.temporal === 'completed' ||
        status.temporal === 'unsupported',
      );
    },
  },
  {
    key: MetadataKey.GENRE,
    statusKey: 'genre',
    label: 'Genres',
    providerLabel: 'Gemini AI',
    requiresAiPlan: true,
    isCatalogPrimary: false,
    hasValue(book: Book | EnrichableBook): boolean {
      return Boolean(book.primaryGenre && book.primaryGenre.trim().length > 0);
    },
    isPresent(book: Book | EnrichableBook): boolean {
      const status = book.enrichmentStatus || {};
      return Boolean(
        this.hasValue(book) ||
        status.genre === 'completed' ||
        status.genre === 'unsupported',
      );
    },
  },
  {
    key: MetadataKey.SERIES,
    statusKey: 'series',
    label: 'Series',
    providerLabel: 'Book catalogs & Gemini AI',
    requiresAiPlan: false,
    isCatalogPrimary: true,
    hasValue(book: Book | EnrichableBook): boolean {
      return Boolean(book.series && book.series.trim().length > 0);
    },
    isPresent(book: Book | EnrichableBook): boolean {
      const status = book.enrichmentStatus || {};
      return Boolean(
        this.hasValue(book) ||
        status.series === 'completed' ||
        status.series === 'unsupported',
      );
    },
  },
  {
    key: MetadataKey.SYNOPSIS,
    statusKey: 'synopsis',
    label: 'Summaries',
    providerLabel: 'Book catalogs & Gemini AI',
    requiresAiPlan: false,
    isCatalogPrimary: true,
    hasValue(book: Book | EnrichableBook): boolean {
      return Boolean(
        (typeof book.synopsis === 'string' &&
          book.synopsis.trim().length > 0) ||
        book.bookDetailsMetadata?.hasSynopsis,
      );
    },
    isPresent(book: Book | EnrichableBook): boolean {
      const status = book.enrichmentStatus || {};
      return Boolean(
        this.hasValue(book) ||
        status.synopsis === 'completed' ||
        status.synopsis === 'unsupported',
      );
    },
  },
  {
    key: MetadataKey.AUTHOR_BIO,
    statusKey: 'authorBio',
    label: 'Author Bios',
    providerLabel: 'Wikipedia & Gemini AI',
    requiresAiPlan: false,
    isCatalogPrimary: true,
    hasValue(book: Book | EnrichableBook): boolean {
      return Boolean(
        (typeof book.authorBio === 'string' &&
          book.authorBio.trim().length > 0) ||
        book.bookDetailsMetadata?.hasAuthorBio,
      );
    },
    isPresent(book: Book | EnrichableBook): boolean {
      const status = book.enrichmentStatus || {};
      return Boolean(
        this.hasValue(book) ||
        status.authorBio === 'completed' ||
        status.authorBio === 'unsupported',
      );
    },
  },
  {
    key: MetadataKey.EMBEDDING,
    statusKey: 'embedding',
    label: 'Theme Map',
    providerLabel: 'Gemini AI',
    requiresAiPlan: true,
    isCatalogPrimary: false,
    hasValue(book: Book | EnrichableBook): boolean {
      return Boolean(
        book.embedding?.length || book.bookDetailsMetadata?.hasEmbedding,
      );
    },
    isPresent(book: Book | EnrichableBook): boolean {
      const status = book.enrichmentStatus || {};
      return Boolean(
        this.hasValue(book) ||
        status.embedding === 'completed' ||
        status.embedding === 'unsupported',
      );
    },
  },
  {
    key: MetadataKey.COVER_IMAGE,
    statusKey: 'coverImage',
    label: 'Cover Art',
    providerLabel: 'Public book catalogs',
    requiresAiPlan: false,
    isCatalogPrimary: true,
    hasValue(book: Book | EnrichableBook): boolean {
      return Boolean(book.coverUrl || book.coverUrlRaw);
    },
    isPresent(book: Book | EnrichableBook): boolean {
      const status = book.enrichmentStatus || {};
      return Boolean(
        this.hasValue(book) ||
        status.coverImage === 'completed' ||
        status.coverImage === 'unsupported',
      );
    },
  },
];

const DESCRIPTOR_BY_TOKEN = new Map<string, EnrichmentDescriptor>();
for (const descriptor of ENRICHMENT_DESCRIPTORS) {
  DESCRIPTOR_BY_TOKEN.set(descriptor.key, descriptor);
}

export function findEnrichmentDescriptor(
  rawType?: string,
): EnrichmentDescriptor | undefined {
  if (!rawType) {
    return undefined;
  }
  return DESCRIPTOR_BY_TOKEN.get(rawType);
}

export function requiresAiPlanForEnrichment(rawType?: string): boolean {
  const matched = findEnrichmentDescriptor(rawType);
  return Boolean(matched?.requiresAiPlan);
}

export function isEnrichmentMetadataPresent(
  book: Book,
  key: MetadataKey,
): boolean {
  const descriptor = DESCRIPTOR_BY_TOKEN.get(key);
  if (descriptor) {
    return descriptor.isPresent(book);
  }
  const fallbackVal: unknown = Reflect.get(book, key);
  if (Array.isArray(fallbackVal)) {
    return fallbackVal.length > 0;
  }
  if (typeof fallbackVal === 'object' && fallbackVal !== null) {
    return Object.keys(fallbackVal).length > 0;
  }
  return Boolean(fallbackVal);
}

/**
 * Resolves the granular UI display state of a detail for a single book in Shelf Care:
 * - `'filled'`: real data is stored on the book
 * - `'not_applicable'`: checked previously with no match or marked non-applicable (e.g. standalone book with no series, non-historical book)
 * - `'failed'`: last attempt failed and can be retried
 * - `'missing'`: not checked or filled yet
 */
export function getBookEnrichmentCellState(
  book: Book,
  key: MetadataKey,
): BookDetailCellState {
  const descriptor = DESCRIPTOR_BY_TOKEN.get(key);
  if (descriptor) {
    if (descriptor.hasValue(book)) {
      return 'filled';
    }
    const rawStatus = book.enrichmentStatus?.[descriptor.statusKey];
    if (descriptor.isPresent(book)) {
      return 'not_applicable';
    }
    if (rawStatus === 'failed') {
      return 'failed';
    }
    return 'missing';
  }
  return isEnrichmentMetadataPresent(book, key) ? 'filled' : 'missing';
}

/**
 * Core enrichment dimensions checked by Shelf Care's missing-metadata badge counter.
 */
export const SHELF_CARE_COMPLETENESS_KEYS: readonly MetadataKey[] = [
  MetadataKey.COVER_IMAGE,
  MetadataKey.GENRE,
  MetadataKey.SYNOPSIS,
  MetadataKey.AUTHOR_BIO,
  MetadataKey.GEO,
  MetadataKey.TEMPORAL,
];

export function isBookMissingCoreEnrichment(book: Book): boolean {
  return SHELF_CARE_COMPLETENESS_KEYS.some(
    key => !isEnrichmentMetadataPresent(book, key),
  );
}

export const ENRICHMENT_PROVIDER_DISPLAY_NAMES: Readonly<
  Record<string, string>
> = {
  open_library: 'Open Library',
  'open-library': 'Open Library',
  google_books: 'Google Books',
  'google-books': 'Google Books',
  apple_books: 'Apple Books',
  'apple-books': 'Apple Books',
  penguin_random_house: 'Penguin Random House',
  'penguin-random-house': 'Penguin Random House',
  isbn_db: 'ISBNdb',
  library_of_congress: 'Library of Congress',
  'library-of-congress': 'Library of Congress',
  worldcat_classify: 'WorldCat',
  inventaire_wikidata: 'Inventaire',
  'inventaire-wikidata': 'Inventaire',
  longitood_cover: 'Longitood',
  'longitood-cover': 'Longitood',
  wikidata: 'Wikidata',
  wikipedia: 'Wikipedia',
  hardcover: 'Hardcover',
  crossref: 'Crossref',
  gemini_structured: 'Gemini AI',
  gemini_generative: 'Gemini AI',
  gemini_decisions: 'Gemini AI',
  gemini_embedding: 'Gemini AI',
};

export function formatEnrichmentProviderName(rawId: string): string {
  if (ENRICHMENT_PROVIDER_DISPLAY_NAMES[rawId]) {
    return ENRICHMENT_PROVIDER_DISPLAY_NAMES[rawId];
  }
  return rawId
    .split(/[_-]/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function formatEnrichmentProviderList(
  ids: readonly string[],
  maxVisible = 2,
): string {
  const formatted = ids.map(formatEnrichmentProviderName);
  if (formatted.length <= maxVisible) {
    return formatted.join(', ');
  }
  const visible = formatted.slice(0, maxVisible).join(', ');
  return `${visible} +${formatted.length - maxVisible} more`;
}
