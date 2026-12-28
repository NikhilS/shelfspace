import {BUNDLED_STUDIO_POSTERS} from '../constants/heroDefaults';
import {
  DEFAULT_HERO_STYLE,
  getBundledPosterUrl,
  hashHeroSeed,
  normalizeBundledPosterIndex,
} from '../constants/heroStyles';
import type {
  Book,
  HeroComposition,
  HeroFeaturedBook,
  HeroPlaceholder,
  HeroRenditions,
  Library,
  LibraryHeroStyle,
} from '../types';

export type HeroStageVariant = 'card' | 'header' | 'lightbox';

export interface ResolvedLibraryHeroArt {
  style: LibraryHeroStyle;
  source: 'rendered' | 'bundled';
  artKey: string;
  renditions: HeroRenditions;
  placeholder: HeroPlaceholder;
  featured: HeroFeaturedBook[];
  composition?: HeroComposition;
}

const FALLBACK_PLACEHOLDER: HeroPlaceholder = {
  color: '#2a2420',
  lqip: BUNDLED_STUDIO_POSTERS[0].placeholder.lqip,
};

export function resolveBundledHeroArt(
  index: number,
  style: LibraryHeroStyle = DEFAULT_HERO_STYLE,
): ResolvedLibraryHeroArt {
  const safeIndex = normalizeBundledPosterIndex(index);
  const poster = BUNDLED_STUDIO_POSTERS[safeIndex] ?? BUNDLED_STUDIO_POSTERS[0];

  return {
    style,
    source: 'bundled',
    artKey: `bundled-${safeIndex}`,
    renditions: {
      panorama: getBundledPosterUrl(safeIndex, 'panorama'),
      standard: getBundledPosterUrl(safeIndex, 'standard'),
      compact: getBundledPosterUrl(safeIndex, 'compact'),
    },
    placeholder: poster?.placeholder ?? FALLBACK_PLACEHOLDER,
    featured: [],
  };
}

/**
 * Resolves the static full-bleed hero renditions and inline LQIP placeholder
 * for a library. Falls back deterministically to a bundled Studio Poster when
 * a library has not been server-rendered yet.
 */
export function resolveLibraryHeroArt(
  library: Pick<Library, 'id' | 'name' | 'heroConfig'>,
): ResolvedLibraryHeroArt {
  const config = library.heroConfig;
  if (config?.source === 'rendered' && config.renditions) {
    return {
      style: config.style,
      source: 'rendered',
      artKey: config.renderId ?? config.renditions.standard,
      renditions: config.renditions,
      placeholder: config.placeholder ?? FALLBACK_PLACEHOLDER,
      featured: config.featured ?? [],
      ...(config.composition ? {composition: config.composition} : {}),
    };
  }

  const index =
    config?.source === 'bundled' && typeof config.bundledIndex === 'number'
      ? config.bundledIndex
      : hashHeroSeed(library.id || library.name || 'library');

  return resolveBundledHeroArt(index, config?.style ?? DEFAULT_HERO_STYLE);
}

const CLIENT_PLACEHOLDER_TOKENS = [
  'placeholder',
  'no_cover',
  'nocover',
  'no-cover',
  'default_book',
  'default-cover',
  'image_not_available',
  'imagenotavailable',
];

export function hasPlausibleBookCover(
  book: Pick<Book, 'coverUrl' | 'coverUrlRaw'>,
): boolean {
  const raw = book.coverUrl?.trim() || book.coverUrlRaw?.trim() || '';
  if (!raw.startsWith('https://') && !raw.startsWith('http://')) {
    return false;
  }
  const lower = raw.toLowerCase();
  if (lower.endsWith('.svg')) {
    return false;
  }
  return !CLIENT_PLACEHOLDER_TOKENS.some(token => lower.includes(token));
}

export function countPlausibleBookCovers(books: readonly Book[]): number {
  let count = 0;
  const seenUrls = new Set<string>();
  for (const book of books) {
    if (!hasPlausibleBookCover(book)) {
      continue;
    }
    const url = (
      book.coverUrl?.trim() ||
      book.coverUrlRaw?.trim() ||
      ''
    ).replace(/^http:\/\//i, 'https://');
    if (url && !seenUrls.has(url)) {
      seenUrls.add(url);
      count++;
    }
  }
  return count;
}
