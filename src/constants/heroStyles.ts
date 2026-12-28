import type {HeroRenditionKey, LibraryHeroStyle} from '../schemas/library';

export type HeroStyleKind = 'covers' | 'illustrated';

export interface HeroStyleDescriptor {
  id: LibraryHeroStyle;
  label: string;
  shortLabel: string;
  description: string;
  kind: HeroStyleKind;
  /** Minimum verified high-resolution covers required to compose this style. */
  minCovers: number;
  /** Target number of covers sampled before style-specific filtering. */
  sampleTarget: number;
  /** Number of covers actively used in the rendered composition. */
  compositionLimit: number;
  /** True when the style strictly requires an active AI plan (no bundled fallback). */
  requiresAiPlan: boolean;
  /** Action label shown on the header & lightbox refresh/reshuffle control. */
  refreshLabel: string;
}

/**
 * Single source of truth for the 7 pre-rendered full-bleed library hero styles,
 * shared cleanly across client UI and server rendering pipelines.
 */
export const HERO_STYLE_CATALOG: readonly HeroStyleDescriptor[] = [
  {
    id: 'studio_poster',
    label: 'Studio Poster',
    shortLabel: 'Studio Poster',
    description:
      'Minimalist ink & terracotta poster art with bold scale and risograph grain',
    kind: 'illustrated',
    minCovers: 0,
    sampleTarget: 0,
    compositionLimit: 0,
    requiresAiPlan: false,
    refreshLabel: 'New Poster',
  },
  {
    id: 'cover_mosaic',
    label: 'Cover Mosaic',
    shortLabel: 'Cover Mosaic',
    description:
      'Full-bleed archival cover wall with large rule-of-thirds anchor editions',
    kind: 'covers',
    minCovers: 16,
    sampleTarget: 56,
    compositionLimit: 44,
    requiresAiPlan: false,
    refreshLabel: 'Reshuffle Covers',
  },
  {
    id: 'spectrum',
    label: 'Spectrum',
    shortLabel: 'Spectrum',
    description:
      'Covers sorted by key hue into one continuous full-bleed color gradient',
    kind: 'covers',
    minCovers: 24,
    sampleTarget: 96,
    compositionLimit: 52,
    requiresAiPlan: false,
    refreshLabel: 'Reshuffle Covers',
  },
  {
    id: 'gallery_tilt',
    label: 'Gallery Tilt',
    shortLabel: 'Gallery Tilt',
    description:
      'Tilted masonry poster wall with staggered columns and layered shadows',
    kind: 'covers',
    minCovers: 14,
    sampleTarget: 42,
    compositionLimit: 32,
    requiresAiPlan: false,
    refreshLabel: 'Reshuffle Covers',
  },
  {
    id: 'spotlight',
    label: 'Spotlight',
    shortLabel: 'Spotlight',
    description:
      'Representative hero covers suspended over a soft glow of their own colors',
    kind: 'covers',
    minCovers: 3,
    sampleTarget: 18,
    compositionLimit: 9,
    requiresAiPlan: false,
    refreshLabel: 'Reshuffle Covers',
  },
  {
    id: 'duotone_press',
    label: 'Duotone Press',
    shortLabel: 'Duotone Press',
    description:
      'Covers printed in archival ink & terracotta pairs on warm paper gutters',
    kind: 'covers',
    minCovers: 16,
    sampleTarget: 56,
    compositionLimit: 44,
    requiresAiPlan: false,
    refreshLabel: 'Reshuffle Covers',
  },
  {
    id: 'ai_illustration',
    label: 'Illustrated Sanctuary',
    shortLabel: 'Sanctuary',
    description:
      'Panoramic watercolor & gouache painting of an inviting reading sanctuary',
    kind: 'illustrated',
    minCovers: 0,
    sampleTarget: 0,
    compositionLimit: 0,
    requiresAiPlan: true,
    refreshLabel: 'Repaint Sanctuary',
  },
];

export const DEFAULT_HERO_STYLE: LibraryHeroStyle = 'studio_poster';

export const HERO_BUNDLED_POSTER_COUNT = 6;

export function getHeroStyleDescriptor(
  style: LibraryHeroStyle | null | undefined,
): HeroStyleDescriptor {
  return (
    HERO_STYLE_CATALOG.find(item => item.id === style) ?? HERO_STYLE_CATALOG[0]
  );
}

export function normalizeBundledPosterIndex(index: number): number {
  const truncated = Math.trunc(index);
  return (
    ((truncated % HERO_BUNDLED_POSTER_COUNT) + HERO_BUNDLED_POSTER_COUNT) %
    HERO_BUNDLED_POSTER_COUNT
  );
}

export function getBundledPosterUrl(
  index: number,
  rendition: HeroRenditionKey,
): string {
  const safeIndex = normalizeBundledPosterIndex(index);
  return `/hero-defaults/studio-poster-${safeIndex}-${rendition}.webp`;
}

export function getHeroStylePreviewUrl(style: LibraryHeroStyle): string {
  return `/hero-previews/${style}.webp`;
}

/** Deterministic FNV-1a positive 31-bit integer seed. */
export function hashHeroSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2147483647 || 1;
}
