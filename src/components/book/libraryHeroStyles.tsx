import React, {useCallback, useState} from 'react';
import {Link} from 'react-router-dom';
import type {
  Book,
  HeroShowcaseItem,
  Library,
  LibraryHeroStyle,
} from '../../types';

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

const PLINTH_ROTATION_CLASSES = [
  '-rotate-3',
  'rotate-2',
  '-rotate-1',
  'rotate-3',
  '-rotate-2',
  'rotate-1',
];

const SPINE_HEIGHT_CLASSES_HEADER = [
  'h-[188px] sm:h-[244px] md:h-[288px] lg:h-[314px]',
  'h-[168px] sm:h-[218px] md:h-[258px] lg:h-[282px]',
  'h-[198px] sm:h-[256px] md:h-[304px] lg:h-[330px]',
  'h-[178px] sm:h-[232px] md:h-[274px] lg:h-[298px]',
  'h-[162px] sm:h-[210px] md:h-[248px] lg:h-[270px]',
  'h-[194px] sm:h-[250px] md:h-[296px] lg:h-[322px]',
  'h-[174px] sm:h-[226px] md:h-[268px] lg:h-[292px]',
  'h-[184px] sm:h-[238px] md:h-[282px] lg:h-[308px]',
];

const SPINE_HEIGHT_CLASSES_LIGHTBOX = [
  'h-[140px] sm:h-[204px] md:h-[254px]',
  'h-[126px] sm:h-[184px] md:h-[230px]',
  'h-[148px] sm:h-[216px] md:h-[270px]',
  'h-[134px] sm:h-[196px] md:h-[246px]',
  'h-[122px] sm:h-[178px] md:h-[222px]',
  'h-[144px] sm:h-[210px] md:h-[262px]',
  'h-[130px] sm:h-[190px] md:h-[238px]',
  'h-[138px] sm:h-[200px] md:h-[250px]',
];

const SPINE_HEIGHT_CLASSES_CARD = [
  'h-[138px] sm:h-[158px]',
  'h-[124px] sm:h-[142px]',
  'h-[148px] sm:h-[168px]',
  'h-[132px] sm:h-[150px]',
  'h-[118px] sm:h-[136px]',
  'h-[142px] sm:h-[162px]',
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
    const hasPlausibleCover = isPlausibleClientCoverUrl(book.coverUrl);
    const hasPlausibleSpine = isPlausibleClientSpineUrl(book.spineImageUrl);
    if (!hasPlausibleCover && !hasPlausibleSpine) {
      continue;
    }

    const normalizedUrl = hasPlausibleCover
      ? book.coverUrl!.replace(/^http:\/\//i, 'https://')
      : book.spineImageUrl!.trim();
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
      ...(hasPlausibleSpine ? {spineImageUrl: book.spineImageUrl!.trim()} : {}),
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

/**
 * Resolves the effective hero style, active non-broken showcase items, and
 * whether the top-left navigation sits over a rich photographic painting (`ai_illustration`).
 */
export function resolveEffectiveHeroAppearance(options: {
  library: Pick<Library, 'heroConfig' | 'heroImageUrl'>;
  fallbackBooks?: Book[];
  brokenUrls?: ReadonlySet<string>;
  photoFailed?: boolean;
  maxVisible?: number;
}): EffectiveHeroAppearance {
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

export type HeroStageVariant = 'card' | 'header' | 'lightbox';

export interface HeroCoverImageCallbacks {
  variant: HeroStageVariant;
  libraryId: string;
  collectionIndex?: number;
  onCoverBroken: (coverUrl: string) => void;
  onBookNavigate?: (bookId: string) => void;
}

interface CoverTileProps extends HeroCoverImageCallbacks {
  item: HeroShowcaseItem;
  index: number;
  className: string;
  imageClassName?: string;
}

function extractYearLabel(publishedDate?: string, fallbackIndex = 0): string {
  if (publishedDate) {
    const match = /\b(1[5-9]\d{2}|20\d{2})\b/.exec(publishedDate);
    if (match) {
      return match[1];
    }
  }
  return `V.${String(fallbackIndex + 1).padStart(2, '0')}`;
}

function extractAuthorSurname(author?: string): string {
  if (!author) {
    return '';
  }
  const cleaned = author.split(/[,&/]/)[0].trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return '';
  }
  const parts = cleaned.split(' ');
  return parts[parts.length - 1].slice(0, 12);
}

function deriveSpineWidthTier(
  item: HeroShowcaseItem,
  seed: number,
  variant: HeroStageVariant,
): {widthClass: string; showTailLabel: boolean} {
  let bucket: 0 | 1 | 2 | 3;
  if (typeof item.pageCount === 'number' && item.pageCount > 0) {
    if (item.pageCount < 210) {
      bucket = 0;
    } else if (item.pageCount <= 360) {
      bucket = 1;
    } else if (item.pageCount <= 540) {
      bucket = 2;
    } else {
      bucket = 3;
    }
  } else {
    const mod = seed % 10;
    if (mod < 2) {
      bucket = 0;
    } else if (mod < 6) {
      bucket = 1;
    } else if (mod < 9) {
      bucket = 2;
    } else {
      bucket = 3;
    }
  }

  if (variant === 'card') {
    const cardWidths = [
      'w-[13px] sm:w-[15px]',
      'w-[16px] sm:w-[19px]',
      'w-[20px] sm:w-[23px]',
      'w-[24px] sm:w-[27px]',
    ] as const;
    return {widthClass: cardWidths[bucket], showTailLabel: bucket >= 2};
  }

  if (variant === 'lightbox') {
    const lightboxWidths = [
      'w-[16px] sm:w-[20px] md:w-[24px]',
      'w-[20px] sm:w-[25px] md:w-[29px]',
      'w-[24px] sm:w-[29px] md:w-[34px]',
      'w-[28px] sm:w-[34px] md:w-[40px]',
    ] as const;
    return {widthClass: lightboxWidths[bucket], showTailLabel: bucket >= 1};
  }

  const headerWidths = [
    'w-[17px] sm:w-[21px] md:w-[25px]',
    'w-[21px] sm:w-[26px] md:w-[30px]',
    'w-[25px] sm:w-[31px] md:w-[36px]',
    'w-[29px] sm:w-[36px] md:w-[42px]',
  ] as const;
  return {widthClass: headerWidths[bucket], showTailLabel: bucket >= 1};
}

function CoverTile({
  item,
  index,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
  className,
  imageClassName = 'w-full h-full object-cover',
}: CoverTileProps) {
  const caption = item.author ? `${item.title} — ${item.author}` : item.title;

  const handleLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (
      img.naturalWidth > 0 &&
      (img.naturalWidth < 100 || img.naturalHeight < 140)
    ) {
      onCoverBroken(item.coverUrl);
    }
  };

  const shouldLoadEager =
    ((variant === 'header' || variant === 'lightbox') && index < 6) ||
    (variant === 'card' &&
      (collectionIndex === undefined || collectionIndex < 2) &&
      index < 4);

  const inner = (
    <>
      <img
        src={item.coverUrl}
        alt={item.title}
        loading={shouldLoadEager ? 'eager' : 'lazy'}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => onCoverBroken(item.coverUrl)}
        onLoad={handleLoad}
        className={imageClassName}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-1 bg-gradient-to-r from-white/30 via-black/10 to-transparent"
      />
    </>
  );

  if (variant === 'lightbox' && libraryId) {
    return (
      <Link
        to={`/library/${encodeURIComponent(libraryId)}/book/${encodeURIComponent(item.bookId)}`}
        onClick={() => onBookNavigate?.(item.bookId)}
        title={caption}
        aria-label={`Open ${item.title}`}
        className={`${className} transition-transform duration-150 hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50`}
      >
        {inner}
      </Link>
    );
  }

  return (
    <div className={className} title={caption}>
      {inner}
    </div>
  );
}

export interface HeroStyleStageProps extends HeroCoverImageCallbacks {
  items: HeroShowcaseItem[];
}

/**
 * Collector's Spine Row (`collector_spines`):
 * Dense, architectural row of 28–36 upright physical spines combining real
 * straightened shelf-scan spine photographs (`spineImageUrl`) with 3D cover-wrapped
 * edition bindings (`coverUrl` hinge wrap + bookcloth veil + cylindrical French-groove
 * lighting + crisp vertical `Plus Jakarta Sans` & `JetBrains Mono` spine stamping).
 * Purely ambient & non-interactive across all variants.
 */
export function CollectorSpinesStage({
  items,
  variant,
  collectionIndex,
  onCoverBroken,
}: HeroStyleStageProps) {
  const [brokenSpineUrls, setBrokenSpineUrls] = useState<Set<string>>(
    () => new Set(),
  );

  const handleSpineCropBroken = useCallback((spineUrl: string) => {
    setBrokenSpineUrls(prev => {
      if (prev.has(spineUrl)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(spineUrl);
      return next;
    });
  }, []);

  const maxItems = variant === 'card' ? 28 : 36;
  const shown = items.slice(0, maxItems);
  const isEagerCard = collectionIndex === undefined || collectionIndex < 2;

  const heightPool =
    variant === 'lightbox'
      ? SPINE_HEIGHT_CLASSES_LIGHTBOX
      : variant === 'card'
        ? SPINE_HEIGHT_CLASSES_CARD
        : SPINE_HEIGHT_CLASSES_HEADER;

  return (
    <div
      data-testid={`hero-style-collector_spines-${variant}`}
      className={`relative w-full h-full overflow-hidden select-none pointer-events-none ${
        variant === 'header'
          ? 'bg-gradient-to-b from-background via-surface-container-low/85 to-surface-container/60'
          : 'bg-gradient-to-b from-surface-container-low via-surface-container/90 to-surface-container-high'
      }`}
    >
      {/* Subtle Architectural Backboard Boiserie Lines */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 bottom-0 flex justify-evenly opacity-40"
      >
        <div className="w-px h-full bg-outline-variant/45" />
        <div className="w-px h-full bg-outline-variant/35" />
        <div className="w-px h-full bg-outline-variant/45" />
      </div>

      <div
        className={
          variant === 'lightbox'
            ? 'relative z-10 w-full h-full px-3 sm:px-6 md:px-10 pb-6 sm:pb-9 pt-6 sm:pt-10 flex flex-col justify-end'
            : variant === 'card'
              ? 'absolute inset-x-2.5 bottom-3 top-3 flex flex-col justify-end'
              : 'relative z-10 w-full h-full px-1 sm:px-3 lg:px-6 pt-11 sm:pt-12 md:pt-14 pb-1 flex flex-col justify-end'
        }
      >
        <div
          className={
            variant === 'lightbox'
              ? 'relative z-10 flex items-end justify-center gap-[1.5px] sm:gap-[2px] md:gap-[3px] overflow-hidden px-0.5'
              : variant === 'card'
                ? 'relative z-10 flex items-end justify-center gap-[1.5px] sm:gap-[2px] overflow-hidden px-0.5'
                : 'relative z-10 flex items-end justify-center gap-[1.5px] sm:gap-[2px] md:gap-[3px] overflow-hidden'
          }
        >
          {shown.map((item, idx) => {
            const seed = hashClientSeed(`${item.bookId}::${item.title}`);
            const heightClass =
              heightPool[(seed + idx * 3) % heightPool.length];
            const {widthClass, showTailLabel} = deriveSpineWidthTier(
              item,
              seed,
              variant,
            );
            const hasRealSpine = Boolean(
              item.spineImageUrl && !brokenSpineUrls.has(item.spineImageUrl),
            );
            const surname = extractAuthorSurname(item.author);
            const tailStamp =
              surname || extractYearLabel(item.publishedDate, idx);

            const responsiveHideClass =
              variant === 'card'
                ? idx >= 20
                  ? 'hidden sm:flex'
                  : 'flex'
                : idx >= 30
                  ? 'hidden xl:flex'
                  : idx >= 25
                    ? 'hidden lg:flex'
                    : idx >= 20
                      ? 'hidden sm:flex'
                      : 'flex';

            const shouldLoadSpineEager =
              variant !== 'card' ? idx < 14 : isEagerCard && idx < 10;

            return (
              <div
                key={`collector-spine-${item.bookId}-${idx}`}
                data-spine-mode={hasRealSpine ? 'real-crop' : 'cover-wrap'}
                className={`relative ${heightClass} ${widthClass} ${responsiveHideClass} rounded-t-[2px] rounded-b-[1px] overflow-hidden border border-black/25 dark:border-white/15 shadow-elevation-1 shrink-0 flex-col items-center justify-between`}
              >
                {/* Base Archival Bookcloth Color */}
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 w-full h-full"
                  preserveAspectRatio="none"
                >
                  <rect width="100%" height="100%" fill={item.accentHex} />
                </svg>

                {hasRealSpine ? (
                  <img
                    src={item.spineImageUrl}
                    alt={item.title}
                    loading={shouldLoadSpineEager ? 'eager' : 'lazy'}
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={() => {
                      if (item.spineImageUrl) {
                        handleSpineCropBroken(item.spineImageUrl);
                        if (item.coverUrl === item.spineImageUrl) {
                          onCoverBroken(item.coverUrl);
                        }
                      }
                    }}
                    className="relative z-10 w-full h-full object-cover select-none"
                  />
                ) : (
                  <>
                    {/* Wrapped Real Edition Cover Left-Hinge Texture */}
                    <img
                      src={item.coverUrl}
                      alt={item.title}
                      loading={shouldLoadSpineEager ? 'eager' : 'lazy'}
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={() => onCoverBroken(item.coverUrl)}
                      className="pointer-events-none absolute inset-0 w-full h-full object-cover object-left scale-x-[2.5] blur-[0.6px] opacity-80 select-none"
                    />

                    {/* Archival Cloth Readability Veil */}
                    <svg
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 w-full h-full"
                      preserveAspectRatio="none"
                    >
                      <rect
                        width="100%"
                        height="100%"
                        fill={item.accentHex}
                        fillOpacity="0.48"
                      />
                    </svg>
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-black/22"
                    />

                    {/* Crisp Geometric Sans + Tabular Mono Spine Stamping */}
                    <div className="relative z-10 w-full h-full py-2 sm:py-2.5 px-0.5 flex flex-col items-center justify-between gap-1.5 overflow-hidden">
                      <span
                        className={`[writing-mode:vertical-rl] font-serif font-semibold tracking-tight text-white/95 truncate max-h-[76%] leading-none drop-shadow-2xs ${
                          variant === 'card'
                            ? 'text-[8.5px] sm:text-[9px]'
                            : 'text-[9px] sm:text-[10px] md:text-[11px]'
                        }`}
                      >
                        {item.title}
                      </span>

                      {showTailLabel && (
                        <span className="[writing-mode:vertical-rl] font-mono tabular-nums text-[7px] sm:text-[8px] uppercase tracking-wider text-white/80 shrink-0 leading-none">
                          {tailStamp}
                        </span>
                      )}
                    </div>
                  </>
                )}

                {/* Cylindrical Spine Rim Highlight, Headband & French-Groove Crease */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-20 bg-gradient-to-r from-white/25 via-transparent to-black/32"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[2px] bg-white/25"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-[2px] z-20 w-px bg-black/20"
                />
              </div>
            );
          })}
        </div>

        {/* Extruded Archival Shelf Ledge & Soft Contact Shadow (card & lightbox; header dissolves cleanly into background) */}
        {variant !== 'header' && (
          <>
            <div
              aria-hidden="true"
              className={`relative z-20 ${
                variant === 'lightbox' ? 'h-2.5 sm:h-3' : 'h-1.5 sm:h-2'
              } w-full rounded-[1px] bg-gradient-to-b from-surface-bright via-surface-container-highest to-outline-variant/85 border-t border-white/45 dark:border-white/15 shadow-xs`}
            />
            <div
              aria-hidden="true"
              className={`${
                variant === 'lightbox' ? 'h-3' : 'h-1.5'
              } w-[98%] mx-auto bg-gradient-to-b from-black/15 dark:from-black/45 to-transparent`}
            />
          </>
        )}
      </div>
    </div>
  );
}

/**
 * 1. Vitsoe 606 Modular Face-Out Rail (Two-tier Dieter Rams aluminum wall tracks & shelf ledges)
 */
export function VitsoeRailStage({
  items,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
}: HeroStyleStageProps) {
  const maxItems = variant === 'card' ? 12 : variant === 'lightbox' ? 18 : 20;
  const shown = items.slice(0, maxItems);
  const isTwoTier = shown.length >= 6;
  const splitAt = isTwoTier ? Math.ceil(shown.length / 2) : shown.length;
  const rows = isTwoTier
    ? [shown.slice(0, splitAt), shown.slice(splitAt)]
    : [shown];

  const trackPositions =
    variant === 'card'
      ? ['left-[14%]', 'left-[50%]', 'left-[86%]']
      : ['left-[12%]', 'left-[37%]', 'left-[63%]', 'left-[88%]'];

  return (
    <div
      data-testid={`hero-style-vitsoe_rail-${variant}`}
      className={`relative w-full h-full overflow-hidden ${
        variant === 'header'
          ? 'bg-gradient-to-b from-background via-surface-container-low/85 to-surface-container/60'
          : 'bg-gradient-to-br from-surface-container-low via-surface-container to-surface-container-high'
      }`}
    >
      {/* Vertical Anodized Aluminum E-Tracks */}
      {trackPositions.map(posClass => (
        <div
          key={posClass}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 ${posClass} w-px bg-outline-variant/70 dark:bg-outline-variant/55`}
        />
      ))}

      {/* Single- or Two-Tier Vitsoe 606 Shelf Rails */}
      <div
        className={
          variant === 'lightbox'
            ? `relative z-10 w-full h-full px-4 sm:px-8 md:px-12 py-4 sm:py-6 flex flex-col ${
                isTwoTier ? 'justify-center gap-2.5 sm:gap-3.5' : 'justify-end'
              }`
            : variant === 'card'
              ? `absolute inset-x-3 top-2.5 bottom-2.5 flex flex-col ${
                  isTwoTier ? 'justify-center gap-1.5 sm:gap-2' : 'justify-end'
                }`
              : `relative z-10 w-full h-full px-2 sm:px-5 lg:px-8 pt-10 sm:pt-11 md:pt-12 pb-1 flex flex-col ${
                  isTwoTier ? 'justify-start gap-2 sm:gap-2.5' : 'justify-end'
                }`
        }
      >
        {rows.map((rowItems, rowIndex) => {
          const baseOffset = rowIndex === 0 ? 0 : splitAt;
          const showLedge =
            variant !== 'header' || (isTwoTier && rowIndex === 0);

          return (
            <div key={`vitsoe-tier-${rowIndex}`} className="w-full">
              <div
                className={
                  variant === 'lightbox'
                    ? 'relative z-10 flex items-end justify-center gap-1.5 sm:gap-2.5 md:gap-3 px-1'
                    : variant === 'card'
                      ? 'relative z-10 flex items-end justify-center gap-1.5 sm:gap-2 px-0.5'
                      : 'relative z-10 flex items-end justify-center gap-1.5 sm:gap-2.5 md:gap-3 lg:gap-3.5 px-1'
                }
              >
                {rowItems.map((item, localIdx) => {
                  const globalIdx = baseOffset + localIdx;
                  const tileClass = isTwoTier
                    ? variant === 'lightbox'
                      ? `relative aspect-[2/3] h-[82px] sm:h-[112px] md:h-[138px] rounded-[2.5px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0 ${
                          localIdx >= 8
                            ? 'hidden xl:block'
                            : localIdx >= 6
                              ? 'hidden md:block'
                              : localIdx >= 5
                                ? 'hidden sm:block'
                                : ''
                        }`
                      : variant === 'card'
                        ? `relative aspect-[2/3] h-[78px] sm:h-[90px] rounded-[2.5px] overflow-hidden border border-outline-variant/65 bg-surface shadow-elevation-1 shrink-0 ${
                            localIdx >= 5 ? 'hidden sm:block' : ''
                          }`
                        : `relative aspect-[2/3] h-[104px] sm:h-[134px] md:h-[160px] lg:h-[176px] rounded-[2.5px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0 ${
                            localIdx >= 9
                              ? 'hidden xl:block'
                              : localIdx >= 7
                                ? 'hidden lg:block'
                                : localIdx >= 5
                                  ? 'hidden sm:block'
                                  : ''
                          }`
                    : variant === 'lightbox'
                      ? 'relative aspect-[2/3] h-[116px] sm:h-[172px] md:h-[216px] rounded-[3px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0'
                      : variant === 'card'
                        ? 'relative aspect-[2/3] h-[134px] sm:h-[152px] rounded-[3px] overflow-hidden border border-outline-variant/65 bg-surface shadow-elevation-2 shrink-0'
                        : 'relative aspect-[2/3] h-[168px] sm:h-[224px] md:h-[268px] lg:h-[296px] rounded-[3px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0';

                  return (
                    <CoverTile
                      key={item.bookId}
                      item={item}
                      index={globalIdx}
                      variant={variant}
                      libraryId={libraryId}
                      collectionIndex={collectionIndex}
                      onCoverBroken={onCoverBroken}
                      onBookNavigate={onBookNavigate}
                      className={tileClass}
                    />
                  );
                })}
              </div>

              {showLedge && (
                <>
                  <div
                    aria-hidden="true"
                    className={`relative z-20 ${
                      variant === 'lightbox' ? 'h-1.5 sm:h-2' : 'h-1 sm:h-1.5'
                    } w-full rounded-[1px] bg-gradient-to-b from-surface-bright via-surface-container-highest to-outline-variant/80 border-t border-white/40 dark:border-white/15 shadow-xs`}
                  />
                  <div
                    aria-hidden="true"
                    className={`${
                      variant === 'lightbox' ? 'h-1.5 sm:h-2' : 'h-1'
                    } w-[98%] mx-auto bg-gradient-to-b from-black/14 dark:from-black/40 to-transparent`}
                  />
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 2. Studio Knolling 90° Flat-Lay (Two-row orthogonal overhead specimen grid on drafting paper)
 */
export function StudioKnollingStage({
  items,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
}: HeroStyleStageProps) {
  const maxItems = variant === 'card' ? 12 : variant === 'lightbox' ? 18 : 20;
  const shown = items.slice(0, maxItems);
  const isDenseGrid = shown.length >= 6;
  const gridCellPx = variant === 'lightbox' ? 26 : 22;

  return (
    <div
      data-testid={`hero-style-studio_knolling-${variant}`}
      className={`relative w-full h-full overflow-hidden ${
        variant === 'header' ? 'bg-background' : 'bg-surface-container-low'
      }`}
    >
      {/* Subtle Architectural Drafting Grid */}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 w-full h-full text-outline-variant/45 dark:text-outline-variant/35"
      >
        <defs>
          <pattern
            id={`knoll-grid-${variant}-${libraryId || 'default'}`}
            width={gridCellPx}
            height={gridCellPx}
            patternUnits="userSpaceOnUse"
          >
            <path
              d={`M ${gridCellPx} 0 L 0 0 0 ${gridCellPx}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="0.75"
            />
          </pattern>
        </defs>
        <rect
          width="100%"
          height="100%"
          fill={`url(#knoll-grid-${variant}-${libraryId || 'default'})`}
        />
      </svg>

      {isDenseGrid ? (
        <div
          className={
            variant === 'lightbox'
              ? 'relative z-10 w-full h-full px-4 sm:px-8 md:px-12 py-4 sm:py-6 flex items-center justify-center'
              : variant === 'card'
                ? 'relative z-10 w-full h-full px-3 py-2.5 flex items-center justify-center'
                : 'relative z-10 w-full h-full px-2.5 sm:px-6 lg:px-10 pt-10 sm:pt-11 pb-2 flex items-start justify-center'
          }
        >
          <div
            className={
              variant === 'lightbox'
                ? 'w-full grid grid-cols-6 sm:grid-cols-9 gap-x-2 sm:gap-x-3 gap-y-2.5 sm:gap-y-3 items-start justify-items-center'
                : variant === 'card'
                  ? 'w-full grid grid-cols-5 sm:grid-cols-6 gap-x-2 gap-y-1.5 items-start justify-items-center'
                  : 'w-full max-w-[1320px] grid grid-cols-5 sm:grid-cols-7 md:grid-cols-8 lg:grid-cols-10 gap-x-2 sm:gap-x-3 md:gap-x-3.5 gap-y-2.5 sm:gap-y-3 items-start justify-items-center'
            }
          >
            {shown.map((item, idx) => (
              <div
                key={item.bookId}
                className={`w-full flex flex-col items-start gap-0.5 sm:gap-1 ${
                  variant === 'card' && idx >= 10
                    ? 'hidden sm:flex'
                    : variant === 'lightbox' && idx >= 12
                      ? 'hidden sm:flex'
                      : ''
                }`}
              >
                <span className="font-mono tabular-nums text-[8px] sm:text-[9px] tracking-wider text-on-surface-variant/80 leading-none">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <CoverTile
                  item={item}
                  index={idx}
                  variant={variant}
                  libraryId={libraryId}
                  collectionIndex={collectionIndex}
                  onCoverBroken={onCoverBroken}
                  onBookNavigate={onBookNavigate}
                  className={
                    variant === 'card'
                      ? 'relative aspect-[2/3] w-full max-w-[54px] sm:max-w-[62px] rounded-[2px] overflow-hidden bg-surface border border-outline-variant/75 shadow-elevation-1'
                      : variant === 'lightbox'
                        ? 'relative aspect-[2/3] w-full max-w-[74px] sm:max-w-[82px] md:max-w-[92px] rounded-[2px] overflow-hidden bg-surface border border-outline-variant/80 shadow-elevation-1'
                        : 'relative aspect-[2/3] w-full max-w-[96px] sm:max-w-[108px] md:max-w-[116px] rounded-[2px] overflow-hidden bg-surface border border-outline-variant/80 shadow-elevation-1'
                  }
                />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div
          className={
            variant === 'lightbox'
              ? 'relative z-10 w-full h-full px-5 sm:px-10 py-6 flex items-center justify-center gap-3 sm:gap-5'
              : variant === 'card'
                ? 'relative z-10 w-full h-full px-3.5 py-3 flex items-center justify-center gap-2.5 sm:gap-3.5'
                : 'relative z-10 w-full h-full px-2 sm:px-6 lg:px-10 pt-10 sm:pt-11 md:pt-12 pb-1 flex items-end justify-center gap-2.5 sm:gap-4 md:gap-5'
          }
        >
          {shown.map((item, idx) => (
            <div
              key={item.bookId}
              className="flex flex-col items-start gap-1 shrink-0"
            >
              <span className="font-mono tabular-nums text-[9px] sm:text-[10px] tracking-wider text-on-surface-variant/80">
                {String(idx + 1).padStart(2, '0')}
              </span>
              <CoverTile
                item={item}
                index={idx}
                variant={variant}
                libraryId={libraryId}
                collectionIndex={collectionIndex}
                onCoverBroken={onCoverBroken}
                onBookNavigate={onBookNavigate}
                className={
                  variant === 'lightbox'
                    ? 'relative aspect-[2/3] h-[118px] sm:h-[168px] md:h-[208px] rounded-[2px] overflow-hidden bg-surface border border-outline-variant/80 shadow-elevation-1'
                    : variant === 'card'
                      ? 'relative aspect-[2/3] h-[126px] sm:h-[144px] rounded-[2px] overflow-hidden bg-surface border border-outline-variant/75 shadow-elevation-1'
                      : 'relative aspect-[2/3] h-[158px] sm:h-[212px] md:h-[254px] lg:h-[278px] rounded-[2px] overflow-hidden bg-surface border border-outline-variant/80 shadow-elevation-1'
                }
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 3. Ideal Bookshelf Spine & Cover Stacks (Twin cloth-bound horizontal spine stacks + upright editions)
 * Uses strictly Plus Jakarta Sans (`font-serif`) + JetBrains Mono (`font-mono`) — zero serif fonts.
 */
export function IdealStacksStage({
  items,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
}: HeroStyleStageProps) {
  const centerUprightMax = variant === 'card' ? 4 : 5;
  const spineStackMax = variant === 'card' ? 4 : 5;
  const centerUpright = items.slice(0, centerUprightMax);
  const leftSpines =
    items.length > centerUpright.length
      ? items.slice(centerUpright.length, centerUpright.length + spineStackMax)
      : items.slice(0, Math.min(variant === 'lightbox' ? 4 : 3, items.length));
  const rightStackStart =
    centerUpright.length +
    (items.length > centerUpright.length ? leftSpines.length : 0);
  const rightSpines =
    items.length > rightStackStart
      ? items.slice(rightStackStart, rightStackStart + spineStackMax)
      : [];
  const farRightUpright =
    variant === 'card'
      ? []
      : items.slice(
          rightStackStart + rightSpines.length,
          rightStackStart + rightSpines.length + 3,
        );

  const renderSpineStack = (
    stackItems: HeroShowcaseItem[],
    stackKey: string,
    visibilityClass: string,
    indexOffset: number,
  ) => (
    <div
      className={`${visibilityClass} flex-col justify-end gap-1 sm:gap-1.5 ${
        variant === 'lightbox'
          ? 'w-[126px] sm:w-[172px] md:w-[214px]'
          : variant === 'card'
            ? 'w-[106px] sm:w-[128px]'
            : 'w-[124px] sm:w-[180px] md:w-[224px] lg:w-[248px]'
      } shrink-0`}
    >
      {stackItems.map((spineItem, idx) => {
        const spineInner = (
          <>
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 w-full h-full"
              preserveAspectRatio="none"
            >
              <rect width="100%" height="100%" fill={spineItem.accentHex} />
              <rect
                width="100%"
                height="2"
                y="0"
                fill="#ffffff"
                fillOpacity="0.18"
              />
              <line
                x1="9"
                y1="0"
                x2="9"
                y2="100%"
                stroke="#ffffff"
                strokeOpacity="0.22"
                strokeWidth="1"
              />
            </svg>
            <span className="relative z-10 font-serif text-[9.5px] sm:text-[11px] font-semibold tracking-tight text-white truncate pl-1.5">
              {spineItem.title}
            </span>
            <span className="relative z-10 font-mono tabular-nums text-[8px] sm:text-[9.5px] text-white/85 shrink-0">
              {extractYearLabel(spineItem.publishedDate, indexOffset + idx)}
            </span>
          </>
        );

        const spineClasses = `relative ${
          variant === 'lightbox'
            ? 'h-5 sm:h-6 md:h-7 px-2 sm:px-2.5'
            : variant === 'header'
              ? 'h-5 sm:h-7 md:h-8 px-2 sm:px-3'
              : 'h-5 sm:h-6 px-2'
        } w-full rounded-[2px] overflow-hidden border border-black/20 dark:border-white/15 shadow-2xs flex items-center justify-between gap-1.5`;

        if (variant === 'lightbox' && libraryId) {
          return (
            <Link
              key={`${stackKey}-${spineItem.bookId}-${idx}`}
              to={`/library/${encodeURIComponent(libraryId)}/book/${encodeURIComponent(spineItem.bookId)}`}
              onClick={() => onBookNavigate?.(spineItem.bookId)}
              title={spineItem.title}
              aria-label={`Open ${spineItem.title}`}
              className={`${spineClasses} transition-transform duration-150 hover:-translate-x-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50`}
            >
              {spineInner}
            </Link>
          );
        }

        return (
          <div
            key={`${stackKey}-${spineItem.bookId}-${idx}`}
            className={spineClasses}
            title={spineItem.title}
          >
            {spineInner}
          </div>
        );
      })}
    </div>
  );

  return (
    <div
      data-testid={`hero-style-ideal_stacks-${variant}`}
      className={`relative w-full h-full overflow-hidden ${
        variant === 'header'
          ? 'bg-gradient-to-b from-background via-surface-container-low/85 to-surface-container/60'
          : 'bg-gradient-to-br from-surface-container-low via-surface-container to-surface-container-high'
      }`}
    >
      <div
        className={
          variant === 'lightbox'
            ? 'relative z-10 w-full h-full px-4 sm:px-8 md:px-10 pb-6 sm:pb-8 pt-8 sm:pt-12 flex items-end justify-center gap-2.5 sm:gap-4 md:gap-5'
            : variant === 'card'
              ? 'absolute inset-x-3 bottom-3 top-3 flex flex-col justify-end'
              : 'relative z-10 w-full h-full px-2 sm:px-5 lg:px-8 pt-11 sm:pt-12 md:pt-14 pb-1 flex items-end justify-center gap-2 sm:gap-4 md:gap-5'
        }
      >
        <div
          className={
            variant === 'card'
              ? 'relative z-10 flex items-end justify-center gap-2 sm:gap-3 w-full'
              : 'contents'
          }
        >
          {/* Left Horizontal Cloth-Bound Spine Stack */}
          {leftSpines.length > 0 &&
            renderSpineStack(leftSpines, 'spine-left', 'flex', 0)}

          {/* Center Upright Face-Out Editions */}
          <div className="flex items-end gap-1.5 sm:gap-2.5 md:gap-3 shrink-0">
            {centerUpright.map((item, idx) => (
              <CoverTile
                key={item.bookId}
                item={item}
                index={idx}
                variant={variant}
                libraryId={libraryId}
                collectionIndex={collectionIndex}
                onCoverBroken={onCoverBroken}
                onBookNavigate={onBookNavigate}
                className={
                  variant === 'lightbox'
                    ? `relative aspect-[2/3] h-[112px] sm:h-[156px] md:h-[196px] rounded-[3px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0 ${
                        idx >= 4
                          ? 'hidden xl:block'
                          : idx >= 3
                            ? 'hidden md:block'
                            : idx >= 2
                              ? 'hidden sm:block'
                              : ''
                      }`
                    : variant === 'card'
                      ? `relative aspect-[2/3] h-[126px] sm:h-[144px] rounded-[3px] overflow-hidden border border-outline-variant/65 bg-surface shadow-elevation-2 shrink-0 ${
                          idx >= 3
                            ? 'hidden xl:block'
                            : idx >= 2
                              ? 'hidden sm:block'
                              : ''
                        }`
                      : `relative aspect-[2/3] h-[160px] sm:h-[212px] md:h-[252px] lg:h-[278px] rounded-[3px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0 ${
                          idx >= 4
                            ? 'hidden xl:block'
                            : idx >= 3
                              ? 'hidden lg:block'
                              : idx >= 2
                                ? 'hidden sm:block'
                                : ''
                        }`
                }
              />
            ))}
          </div>

          {/* Right Companion Cloth-Bound Spine Stack */}
          {rightSpines.length > 0 &&
            renderSpineStack(
              rightSpines,
              'spine-right',
              variant === 'card' ? 'hidden sm:flex' : 'hidden md:flex',
              leftSpines.length,
            )}

          {/* Far-Right Companion Upright Editions (Header & Lightbox wide screens) */}
          {farRightUpright.length > 0 && (
            <div className="hidden lg:flex items-end gap-2 md:gap-3 shrink-0">
              {farRightUpright.map((item, idx) => (
                <CoverTile
                  key={item.bookId}
                  item={item}
                  index={rightStackStart + rightSpines.length + idx}
                  variant={variant}
                  libraryId={libraryId}
                  collectionIndex={collectionIndex}
                  onCoverBroken={onCoverBroken}
                  onBookNavigate={onBookNavigate}
                  className={
                    variant === 'lightbox'
                      ? `relative aspect-[2/3] h-[108px] sm:h-[150px] md:h-[188px] rounded-[3px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0 ${
                          idx >= 2 ? 'hidden xl:block' : ''
                        }`
                      : `relative aspect-[2/3] h-[156px] sm:h-[206px] md:h-[244px] lg:h-[268px] rounded-[3px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-2 shrink-0 ${
                          idx >= 2 ? 'hidden xl:block' : ''
                        }`
                  }
                />
              ))}
            </div>
          )}
        </div>

        {/* Extruded Shelf Ledge on Card */}
        {variant === 'card' && (
          <>
            <div
              aria-hidden="true"
              className="relative z-20 h-1.5 sm:h-2 w-full rounded-[1px] bg-gradient-to-b from-surface-bright via-surface-container-highest to-outline-variant/80 border-t border-white/40 dark:border-white/15 shadow-xs"
            />
            <div
              aria-hidden="true"
              className="h-1.5 w-[98%] mx-auto bg-gradient-to-b from-black/14 dark:from-black/45 to-transparent"
            />
          </>
        )}
      </div>

      {/* Warm Timber / Limestone Base Line in Lightbox */}
      {variant === 'lightbox' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-3 bg-surface-container-highest/90 border-t border-outline-variant/65"
        />
      )}
    </div>
  );
}

/**
 * 4. Exhibition Reading Table Plinth (Staggered two-row gallery table editions with cream paper-edge depth)
 */
export function ExhibitionPlinthStage({
  items,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
}: HeroStyleStageProps) {
  const maxItems = variant === 'card' ? 12 : variant === 'lightbox' ? 16 : 18;
  const shown = items.slice(0, maxItems);
  const isTwoRow = shown.length >= 6;
  const splitAt = isTwoRow ? Math.ceil(shown.length / 2) : shown.length;
  const rows = isTwoRow
    ? [shown.slice(0, splitAt), shown.slice(splitAt)]
    : [shown];

  return (
    <div
      data-testid={`hero-style-exhibition_plinth-${variant}`}
      className={`relative w-full h-full overflow-hidden ${
        variant === 'header'
          ? 'bg-gradient-to-b from-background via-surface-container-low/85 to-surface-container/60'
          : 'bg-gradient-to-tr from-surface-container via-surface-container-low to-surface-bright'
      }`}
    >
      {/* Plinth Mat Frame (card & lightbox; omitted on full-bleed header for borderless dissolve) */}
      {variant !== 'header' && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute ${
            variant === 'lightbox'
              ? 'inset-3 sm:inset-5 rounded-xl border border-outline-variant/55'
              : 'inset-2 sm:inset-3 rounded-lg border border-outline-variant/45'
          }`}
        />
      )}

      <div
        className={
          variant === 'lightbox'
            ? `relative z-10 w-full h-full px-5 sm:px-10 py-5 sm:py-7 flex flex-col items-center ${
                isTwoRow
                  ? 'justify-center gap-2.5 sm:gap-3.5'
                  : 'justify-center'
              }`
            : variant === 'card'
              ? `relative z-10 w-full h-full px-3 py-2.5 flex flex-col items-center ${
                  isTwoRow
                    ? 'justify-center gap-1.5 sm:gap-2'
                    : 'justify-center'
                }`
              : `relative z-10 w-full h-full px-2 sm:px-6 pt-10 sm:pt-11 md:pt-12 pb-2 flex flex-col items-center ${
                  isTwoRow ? 'justify-start gap-2 sm:gap-3' : 'justify-end'
                }`
        }
      >
        {rows.map((rowItems, rowIndex) => {
          const baseOffset = rowIndex === 0 ? 0 : splitAt;
          return (
            <div
              key={`plinth-row-${rowIndex}`}
              className={`flex items-center justify-center ${
                variant === 'lightbox'
                  ? '-space-x-1.5 sm:-space-x-2 md:-space-x-1.5'
                  : '-space-x-1.5 sm:-space-x-2'
              } ${isTwoRow && rowIndex === 1 ? 'translate-x-2 sm:translate-x-3' : ''}`}
            >
              {rowItems.map((item, localIdx) => {
                const globalIdx = baseOffset + localIdx;
                const rotClass =
                  PLINTH_ROTATION_CLASSES[
                    (globalIdx + rowIndex * 2) % PLINTH_ROTATION_CLASSES.length
                  ];
                const visibilityClass = isTwoRow
                  ? variant === 'lightbox'
                    ? localIdx >= 7
                      ? 'hidden lg:block'
                      : localIdx >= 5
                        ? 'hidden sm:block'
                        : ''
                    : variant === 'header'
                      ? localIdx >= 8
                        ? 'hidden xl:block'
                        : localIdx >= 7
                          ? 'hidden lg:block'
                          : localIdx >= 5
                            ? 'hidden sm:block'
                            : ''
                      : localIdx >= 5
                        ? 'hidden sm:block'
                        : ''
                  : '';

                return (
                  <div
                    key={item.bookId}
                    className={`relative hover:z-30 transition-transform duration-150 ${rotClass} ${visibilityClass}`}
                  >
                    {/* Cream Paper-Block Thickness Edge */}
                    <div
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-0 ${
                        isTwoRow
                          ? 'translate-x-1 translate-y-1'
                          : variant === 'lightbox' || variant === 'header'
                            ? 'translate-x-1.5 translate-y-1.5'
                            : 'translate-x-1 translate-y-1'
                      } rounded-[3px] bg-surface-bright border border-outline-variant/80 shadow-xs`}
                    />
                    <CoverTile
                      item={item}
                      index={globalIdx}
                      variant={variant}
                      libraryId={libraryId}
                      collectionIndex={collectionIndex}
                      onCoverBroken={onCoverBroken}
                      onBookNavigate={onBookNavigate}
                      className={
                        isTwoRow
                          ? variant === 'lightbox'
                            ? 'relative aspect-[2/3] h-[84px] sm:h-[118px] md:h-[144px] rounded-[3px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-2'
                            : variant === 'card'
                              ? 'relative aspect-[2/3] h-[80px] sm:h-[92px] rounded-[3px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-1'
                              : 'relative aspect-[2/3] h-[106px] sm:h-[138px] md:h-[162px] lg:h-[178px] rounded-[3px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-2'
                          : variant === 'lightbox'
                            ? 'relative aspect-[2/3] h-[118px] sm:h-[170px] md:h-[214px] rounded-[3px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-2'
                            : variant === 'card'
                              ? 'relative aspect-[2/3] h-[130px] sm:h-[148px] rounded-[3px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-2'
                              : 'relative aspect-[2/3] h-[164px] sm:h-[220px] md:h-[264px] lg:h-[290px] rounded-[3px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-2'
                      }
                    />
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 5. Swiss Modernist Color-Block Grid (Two-row Josef Müller-Brockmann rectilinear hairline matrix)
 */
export function SwissGridStage({
  items,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
}: HeroStyleStageProps) {
  const maxCoverItems =
    variant === 'card' ? 10 : variant === 'lightbox' ? 12 : 16;
  const shown = items.slice(0, maxCoverItems);
  const isTwoRow = shown.length >= 6;

  // Interleave crisp Swiss color-block callout tiles at architectural intervals
  interface SwissGridCell {
    kind: 'cover' | 'accent';
    item: HeroShowcaseItem;
    coverIndex: number;
    solidAccent: boolean;
    key: string;
  }

  const cells: SwissGridCell[] = [];
  const accentAfterIndices =
    variant === 'card'
      ? new Set([1, 6])
      : variant === 'lightbox'
        ? new Set([0, 4, 7, 10])
        : new Set([1, 5, 9, 13]);

  shown.forEach((item, idx) => {
    cells.push({
      kind: 'cover',
      item,
      coverIndex: idx,
      solidAccent: false,
      key: `swiss-cover-${item.bookId}-${idx}`,
    });
    if (accentAfterIndices.has(idx)) {
      cells.push({
        kind: 'accent',
        item,
        coverIndex: idx,
        solidAccent: idx <= 1 || idx === 9,
        key: `swiss-accent-${item.bookId}-${idx}`,
      });
    }
  });

  const gridClass = isTwoRow
    ? variant === 'lightbox'
      ? 'w-full h-full grid grid-cols-4 sm:grid-cols-8 grid-rows-2 gap-px bg-outline-variant/65'
      : variant === 'card'
        ? 'w-full h-full grid grid-cols-5 sm:grid-cols-6 grid-rows-2 gap-px bg-outline-variant/65'
        : 'w-full h-full grid grid-cols-5 sm:grid-cols-8 lg:grid-cols-10 grid-rows-2 gap-px bg-outline-variant/50'
    : variant === 'lightbox'
      ? 'w-full h-full grid grid-cols-4 sm:grid-cols-6 gap-px bg-outline-variant/65'
      : variant === 'card'
        ? 'w-full h-full grid grid-cols-4 sm:grid-cols-6 gap-px bg-outline-variant/65'
        : 'w-full h-full grid grid-cols-4 sm:grid-cols-6 gap-px bg-outline-variant/50';

  return (
    <div
      data-testid={`hero-style-swiss_grid-${variant}`}
      className="relative w-full h-full overflow-hidden bg-surface-container"
    >
      <div className={gridClass}>
        {cells.map((cell, cellIdx) => {
          const responsiveCellClass = isTwoRow
            ? variant === 'card'
              ? cellIdx >= 10
                ? 'hidden sm:flex'
                : 'flex'
              : variant === 'header'
                ? cellIdx >= 16
                  ? 'hidden lg:flex'
                  : cellIdx >= 10
                    ? 'hidden sm:flex'
                    : 'flex'
                : cellIdx >= 8
                  ? 'hidden sm:flex'
                  : 'flex'
            : 'flex';

          if (cell.kind === 'accent') {
            return (
              <div
                key={cell.key}
                className={`${responsiveCellClass} relative ${
                  variant === 'card'
                    ? 'p-2'
                    : variant === 'lightbox'
                      ? 'p-2.5 sm:p-3'
                      : 'px-2.5 sm:px-3 pt-4 sm:pt-5 pb-3'
                } flex-col justify-between overflow-hidden bg-surface-container-low`}
              >
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 w-full h-full"
                >
                  <rect
                    width="100%"
                    height="100%"
                    fill={cell.item.accentHex}
                    fillOpacity={cell.solidAccent ? '0.88' : '0.2'}
                  />
                </svg>
                <span
                  className={`relative z-10 font-mono tabular-nums text-[8px] sm:text-[9.5px] uppercase tracking-wider ${
                    cell.solidAccent
                      ? 'text-white/90'
                      : 'text-on-surface-variant'
                  }`}
                >
                  {cell.item.clusterId !== undefined
                    ? `CL.${String(cell.item.clusterId + 1).padStart(2, '0')}`
                    : `ED.${String(cell.coverIndex + 1).padStart(2, '0')}`}
                </span>
                <div className="relative z-10 space-y-0.5 min-w-0">
                  <span
                    className={`block font-serif ${
                      variant === 'card'
                        ? 'text-[10px] leading-tight line-clamp-2'
                        : 'text-[11px] sm:text-xs leading-snug line-clamp-3'
                    } font-semibold ${
                      cell.solidAccent ? 'text-white' : 'text-on-surface'
                    }`}
                  >
                    {cell.item.title}
                  </span>
                  {variant !== 'card' && cell.item.author && (
                    <span
                      className={`block font-sans text-[10px] truncate ${
                        cell.solidAccent
                          ? 'text-white/80'
                          : 'text-on-surface-variant'
                      }`}
                    >
                      {cell.item.author}
                    </span>
                  )}
                </div>
              </div>
            );
          }

          return (
            <div
              key={cell.key}
              className={`${responsiveCellClass} bg-surface-container-low ${
                variant === 'card'
                  ? 'p-1.5 flex-col items-center justify-center'
                  : variant === 'lightbox'
                    ? 'p-2 sm:p-2.5 flex-col justify-between items-center'
                    : 'px-2 sm:px-2.5 py-2 sm:py-2.5 flex-col justify-between items-center'
              } overflow-hidden`}
            >
              {variant !== 'card' && (
                <div className="w-full flex items-center justify-between font-mono tabular-nums text-[8.5px] sm:text-[9.5px] text-on-surface-variant/80 leading-none mb-1">
                  <span>{String(cell.coverIndex + 1).padStart(2, '0')}</span>
                  <span>
                    {extractYearLabel(cell.item.publishedDate, cell.coverIndex)}
                  </span>
                </div>
              )}
              <CoverTile
                item={cell.item}
                index={cell.coverIndex}
                variant={variant}
                libraryId={libraryId}
                collectionIndex={collectionIndex}
                onCoverBroken={onCoverBroken}
                onBookNavigate={onBookNavigate}
                className={
                  isTwoRow
                    ? variant === 'card'
                      ? 'relative aspect-[2/3] h-[78px] sm:h-[90px] rounded-[2px] overflow-hidden border border-outline-variant/65 bg-surface shadow-elevation-1'
                      : variant === 'lightbox'
                        ? 'relative aspect-[2/3] h-[82px] sm:h-[112px] md:h-[136px] rounded-[2px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-1 my-auto'
                        : 'relative aspect-[2/3] h-[106px] sm:h-[136px] md:h-[158px] lg:h-[172px] rounded-[2px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-1 my-auto'
                    : variant === 'card'
                      ? 'relative aspect-[2/3] h-[128px] sm:h-[146px] rounded-[2px] overflow-hidden border border-outline-variant/65 bg-surface shadow-elevation-1'
                      : variant === 'lightbox'
                        ? 'relative aspect-[2/3] h-[108px] sm:h-[152px] md:h-[186px] rounded-[2px] overflow-hidden border border-outline-variant/75 bg-surface shadow-elevation-1 my-auto'
                        : 'relative aspect-[2/3] h-[148px] sm:h-[204px] md:h-[244px] lg:h-[268px] rounded-[2px] overflow-hidden border border-outline-variant/70 bg-surface shadow-elevation-1 my-auto'
                }
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 6. Dense Cover Mosaic (`cover_mosaic`):
 * Quilted editorial contact wall showcasing 24–42 real book covers across
 * harmonic `1×1` and `2×2` (`2:3`-ratio) tiles packed cleanly via CSS `grid-flow-dense`.
 * Purely ambient on card & header; interactive cover links inside the lightbox.
 */
export function CoverMosaicStage({
  items,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
}: HeroStyleStageProps) {
  const maxItems = variant === 'card' ? 27 : 42;
  const shown = items.slice(0, maxItems);
  const isDensePool = shown.length >= 16;

  // Deterministic editorial focal anchors (`2×2` preserves exact 2:3 cover aspect ratio)
  const featuredIndices = new Set<number>();
  if (variant === 'card') {
    if (shown.length >= 16) {
      featuredIndices.add(2);
    }
  } else if (shown.length >= 24) {
    featuredIndices.add(2);
    featuredIndices.add(11);
    featuredIndices.add(21);
  } else if (shown.length >= 16) {
    featuredIndices.add(2);
    featuredIndices.add(10);
  }

  const gridColumnClass = isDensePool
    ? variant === 'card'
      ? 'grid-cols-6 sm:grid-cols-8 gap-1 p-1.5'
      : variant === 'lightbox'
        ? 'grid-cols-6 sm:grid-cols-9 md:grid-cols-12 gap-1.5 sm:gap-2 p-2.5 sm:p-4'
        : 'grid-cols-6 sm:grid-cols-9 md:grid-cols-11 lg:grid-cols-14 gap-1 sm:gap-1.5 px-1 sm:px-2 pt-1'
    : variant === 'card'
      ? 'grid-cols-4 sm:grid-cols-6 gap-1.5 p-2'
      : variant === 'lightbox'
        ? 'grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2 p-4'
        : 'grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-1.5 sm:gap-2 px-3 sm:px-6 pt-8 sm:pt-10';

  return (
    <div
      data-testid={`hero-style-cover_mosaic-${variant}`}
      className={`relative w-full h-full overflow-hidden select-none ${
        variant === 'header' ? 'bg-background' : 'bg-surface-container-high/85'
      }`}
    >
      <div
        className={`w-full ${
          isDensePool ? 'min-h-full' : 'h-full content-center'
        } grid grid-flow-dense auto-rows-max ${gridColumnClass}`}
      >
        {shown.map((item, idx) => {
          const isFeatured = featuredIndices.has(idx);
          return (
            <div
              key={`mosaic-${item.bookId}-${idx}`}
              data-mosaic-size={isFeatured ? 'featured' : 'standard'}
              className={
                isFeatured
                  ? 'col-span-2 row-span-2 aspect-[2/3] w-full h-full'
                  : 'aspect-[2/3] w-full h-full'
              }
            >
              <CoverTile
                item={item}
                index={idx}
                variant={variant}
                libraryId={libraryId}
                collectionIndex={collectionIndex}
                onCoverBroken={onCoverBroken}
                onBookNavigate={onBookNavigate}
                className={`relative block w-full h-full rounded-[2px] sm:rounded-[3px] overflow-hidden border border-black/15 dark:border-white/12 bg-surface-container shadow-2xs ${
                  variant === 'lightbox'
                    ? 'hover:z-20 hover:scale-[1.03] hover:shadow-elevation-2'
                    : ''
                }`}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
