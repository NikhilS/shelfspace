import type {
  Book,
  HeroShowcaseItem,
  Library,
  LibraryHeroStyle,
} from '../../../types';

export interface LibraryHeroStyleOption {
  id: LibraryHeroStyle;
  label: string;
  shortLabel: string;
  inspiration: string;
  requiresAiPlan?: boolean;
}

export const LIBRARY_HERO_STYLE_OPTIONS: LibraryHeroStyleOption[] = [
  {
    id: 'archival_illustration',
    label: 'Studio Line Illustration',
    shortLabel: 'Line Art',
    inspiration:
      '4 detailed dual-tone ink & terracotta architectural reading-room scenes',
  },
  {
    id: 'cover_mosaic',
    label: 'Dense Cover Mosaic',
    shortLabel: 'Cover Mosaic',
    inspiration: 'Quilted archival wall showcasing 24–42 real book covers',
  },
  {
    id: 'collector_spines',
    label: "Collector's Spine Row",
    shortLabel: 'Spine Row',
    inspiration: '28–36 upright real & edition-wrapped book spines',
  },
  {
    id: 'vitsoe_rail',
    label: 'Vitsoe 606 Modular Face-Out Rail',
    shortLabel: 'Vitsoe 606 Rail',
    inspiration:
      'Two-tier Dieter Rams anodized-aluminum rails with 12–20 face-out covers',
  },
  {
    id: 'studio_knolling',
    label: 'Studio Knolling 90° Flat-Lay',
    shortLabel: 'Studio Knolling',
    inspiration: 'Two-row orthogonal overhead specimen grid on drafting paper',
  },
  {
    id: 'ideal_stacks',
    label: 'Ideal Bookshelf Spine & Cover Stacks',
    shortLabel: 'Ideal Stacks',
    inspiration:
      'Twin cloth-bound horizontal spine stacks & upright companion editions',
  },
  {
    id: 'exhibition_plinth',
    label: 'Exhibition Reading Table Plinth',
    shortLabel: 'Exhibition Plinth',
    inspiration:
      'Staggered two-row gallery reading table editions with paper depth',
  },
  {
    id: 'swiss_grid',
    label: 'Swiss Modernist Color-Block Grid',
    shortLabel: 'Swiss Color Grid',
    inspiration:
      'Josef Müller-Brockmann two-row hairline matrix & color blocks',
  },
  {
    id: 'ai_illustration',
    label: 'Illustrated Sanctuary',
    shortLabel: 'Illustrated',
    inspiration: 'Watercolor architectural reading room painting',
    requiresAiPlan: true,
  },
];

const CLIENT_ARCHIVAL_PALETTE = [
  '#8C3B2B',
  '#2E4A3E',
  '#2B4162',
  '#7A542E',
  '#5B3E48',
  '#3D5A5B',
  '#6B4F3B',
  '#4A4E69',
];

export function hashClientSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function deriveClientBookAccentHex(
  title: string,
  author?: string,
): string {
  const seed = hashClientSeed(
    `${title.trim().toLowerCase()}::${(author || '').trim().toLowerCase()}`,
  );
  return CLIENT_ARCHIVAL_PALETTE[seed % CLIENT_ARCHIVAL_PALETTE.length];
}

function isPlausibleClientCoverUrl(
  rawUrl: string | undefined,
): rawUrl is string {
  if (!rawUrl) {
    return false;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('https://') && !trimmed.startsWith('http://')) {
    return false;
  }
  const lower = trimmed.toLowerCase();
  if (
    lower.includes('placeholder') ||
    lower.includes('no_cover') ||
    lower.includes('nocover') ||
    lower.includes('image_not_available') ||
    lower.includes('default-cover') ||
    lower.endsWith('.svg')
  ) {
    return false;
  }
  return true;
}

function isPlausibleClientSpineUrl(
  rawUrl: string | undefined,
): rawUrl is string {
  if (!rawUrl) {
    return false;
  }
  const trimmed = rawUrl.trim();
  return (
    trimmed.startsWith('data:image/') || isPlausibleClientCoverUrl(trimmed)
  );
}

/**
 * Builds deterministic, cluster-stratified client fallback showcase items when a
 * library has loaded books with covers or real spine crops in memory.
 */
export function buildClientFallbackHeroItems(
  books: Book[] | undefined,
  maxItems = 10,
): HeroShowcaseItem[] {
  if (!books || books.length === 0) {
    return [];
  }
  const buckets = new Map<string, HeroShowcaseItem[]>();
  const seenUrls = new Set<string>();

  for (const book of books) {
    if (!book?.id || !book.title) {
      continue;
    }
    const plausibleCoverUrl =
      typeof book.coverUrl === 'string' &&
      isPlausibleClientCoverUrl(book.coverUrl)
        ? book.coverUrl
        : undefined;
    const plausibleSpineUrl =
      typeof book.spineImageUrl === 'string' &&
      isPlausibleClientSpineUrl(book.spineImageUrl)
        ? book.spineImageUrl.trim()
        : undefined;
    if (!plausibleCoverUrl && !plausibleSpineUrl) {
      continue;
    }

    const normalizedUrl = plausibleCoverUrl
      ? plausibleCoverUrl.replace(/^http:\/\//i, 'https://')
      : (plausibleSpineUrl ?? '');
    if (seenUrls.has(normalizedUrl)) {
      continue;
    }
    seenUrls.add(normalizedUrl);

    const clusterId =
      typeof book.clusterCoordinates?.clusterId === 'number' &&
      book.clusterCoordinates.clusterId >= 0
        ? book.clusterCoordinates.clusterId
        : undefined;
    const bucketKey =
      clusterId !== undefined
        ? `cluster:${clusterId}`
        : `genre:${(book.primaryGenre || 'general').trim().toLowerCase()}`;

    const item: HeroShowcaseItem = {
      bookId: book.id,
      title: book.title,
      ...(book.author ? {author: book.author} : {}),
      ...(book.publishedDate ? {publishedDate: book.publishedDate} : {}),
      coverUrl: normalizedUrl,
      ...(plausibleSpineUrl ? {spineImageUrl: plausibleSpineUrl} : {}),
      ...(typeof book.pageCount === 'number' &&
      Number.isInteger(book.pageCount) &&
      book.pageCount >= 1
        ? {pageCount: book.pageCount}
        : {}),
      accentHex: deriveClientBookAccentHex(book.title, book.author),
      ...(clusterId !== undefined ? {clusterId} : {}),
    };

    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.push(item);
    } else {
      buckets.set(bucketKey, [item]);
    }
  }

  const orderedBuckets = Array.from(buckets.values());
  const selected: HeroShowcaseItem[] = [];
  let round = 0;
  while (selected.length < maxItems) {
    let addedInRound = false;
    for (const group of orderedBuckets) {
      if (round < group.length) {
        selected.push(group[round]);
        addedInRound = true;
        if (selected.length >= maxItems) {
          break;
        }
      }
    }
    if (!addedInRound) {
      break;
    }
    round += 1;
  }

  return selected;
}

export interface EffectiveHeroAppearance {
  configuredStyle: LibraryHeroStyle;
  activeStyle: LibraryHeroStyle;
  usesDarkPhotoScrim: boolean;
  allCandidateItems: HeroShowcaseItem[];
  visibleItems: HeroShowcaseItem[];
  hasLiveShowcase: boolean;
  showPhotoBackdrop: boolean;
}

export interface ResolveEffectiveHeroAppearanceOptions {
  library: Pick<Library, 'heroConfig' | 'heroImageUrl'>;
  fallbackBooks?: Book[];
  brokenUrls?: ReadonlySet<string>;
  photoFailed?: boolean;
  maxVisible?: number;
}

/**
 * Resolves the effective hero style, active non-broken showcase items, and
 * whether the top-left navigation sits over a rich photographic painting (`ai_illustration`).
 */
export function resolveEffectiveHeroAppearance(
  options: ResolveEffectiveHeroAppearanceOptions,
): EffectiveHeroAppearance {
  const {library, fallbackBooks, brokenUrls, photoFailed = false} = options;

  const hasHeroPhoto = Boolean(library.heroImageUrl) && !photoFailed;
  const persistedItems = library.heroConfig?.items ?? [];
  const rawConfiguredStyle = library.heroConfig?.style;
  const targetPoolSize =
    rawConfiguredStyle === 'cover_mosaic'
      ? Math.max(42, options.maxVisible ?? 42)
      : rawConfiguredStyle === 'collector_spines'
        ? Math.max(36, options.maxVisible ?? 36)
        : Math.max(24, options.maxVisible ?? 20);

  let baseItems: HeroShowcaseItem[];
  if (persistedItems.length > 0) {
    if (
      persistedItems.length < targetPoolSize &&
      fallbackBooks &&
      fallbackBooks.length > 0
    ) {
      const supplemental = buildClientFallbackHeroItems(
        fallbackBooks,
        targetPoolSize,
      );
      const seenIds = new Set(persistedItems.map(i => i.bookId));
      const seenCovers = new Set(persistedItems.map(i => i.coverUrl));
      const merged = persistedItems.slice();
      for (const candidate of supplemental) {
        if (merged.length >= targetPoolSize) {
          break;
        }
        if (
          seenIds.has(candidate.bookId) ||
          seenCovers.has(candidate.coverUrl)
        ) {
          continue;
        }
        seenIds.add(candidate.bookId);
        seenCovers.add(candidate.coverUrl);
        merged.push(candidate);
      }
      baseItems = merged;
    } else {
      baseItems = persistedItems;
    }
  } else {
    baseItems = buildClientFallbackHeroItems(fallbackBooks, targetPoolSize);
  }

  const validItems = brokenUrls
    ? baseItems.filter(item => !brokenUrls.has(item.coverUrl))
    : baseItems;

  const configuredStyle: LibraryHeroStyle =
    rawConfiguredStyle ??
    (validItems.length > 0
      ? 'vitsoe_rail'
      : hasHeroPhoto
        ? 'ai_illustration'
        : 'vitsoe_rail');

  const defaultMaxVisible =
    configuredStyle === 'cover_mosaic'
      ? 42
      : configuredStyle === 'collector_spines'
        ? 36
        : 20;
  const maxVisible = options.maxVisible ?? defaultMaxVisible;

  // Theme-reactive Studio Line Illustration renders natively even with zero covers
  if (configuredStyle === 'archival_illustration') {
    return {
      configuredStyle,
      activeStyle: 'archival_illustration',
      usesDarkPhotoScrim: false,
      allCandidateItems: validItems,
      visibleItems: validItems.slice(0, maxVisible),
      hasLiveShowcase: true,
      showPhotoBackdrop: false,
    };
  }

  if (configuredStyle === 'ai_illustration') {
    if (hasHeroPhoto) {
      return {
        configuredStyle,
        activeStyle: 'ai_illustration',
        usesDarkPhotoScrim: true,
        allCandidateItems: validItems,
        visibleItems: [],
        hasLiveShowcase: false,
        showPhotoBackdrop: true,
      };
    }
    if (validItems.length > 0) {
      return {
        configuredStyle,
        activeStyle: 'vitsoe_rail',
        usesDarkPhotoScrim: false,
        allCandidateItems: validItems,
        visibleItems: validItems.slice(0, maxVisible),
        hasLiveShowcase: true,
        showPhotoBackdrop: false,
      };
    }
    return {
      configuredStyle,
      activeStyle: 'ai_illustration',
      usesDarkPhotoScrim: false,
      allCandidateItems: [],
      visibleItems: [],
      hasLiveShowcase: false,
      showPhotoBackdrop: false,
    };
  }

  if (validItems.length > 0) {
    return {
      configuredStyle,
      activeStyle: configuredStyle,
      usesDarkPhotoScrim: false,
      allCandidateItems: validItems,
      visibleItems: validItems.slice(0, maxVisible),
      hasLiveShowcase: true,
      showPhotoBackdrop: false,
    };
  }

  // Legacy library with a custom heroImageUrl and zero curated covers
  if (!library.heroConfig && hasHeroPhoto) {
    return {
      configuredStyle,
      activeStyle: 'ai_illustration',
      usesDarkPhotoScrim: true,
      allCandidateItems: [],
      visibleItems: [],
      hasLiveShowcase: false,
      showPhotoBackdrop: true,
    };
  }

  return {
    configuredStyle,
    activeStyle: configuredStyle,
    usesDarkPhotoScrim: false,
    allCandidateItems: [],
    visibleItems: [],
    hasLiveShowcase: false,
    showPhotoBackdrop: false,
  };
}
