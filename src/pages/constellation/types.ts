import type React from 'react';
import type {VisualizerStatusFilter} from '../../components/visualizer/visualizerFilters';
import type {BookDoc, ScatterPoint} from '../../hooks/useConstellationData';
import type {
  Point2D,
  CrossClusterBridge,
  SemanticWebEdge,
} from '../../lib/clustering';

/**
 * High-Chroma Editorial Cartographic Gouache & Ink Palette — Light Mode (18 pigments).
 * Small scatter-plot marks lose ~60% perceived chroma relative to large UI fills, so
 * adjacent theme indices are spaced around the full perceptual hue wheel for crisp
 * legibility on Warm Archival Paper (#FAF7F2) without introducing neon UI chrome.
 */
export const CLUSTER_COLORS_LIGHT = [
  '#D13B1F', // Vermilion Cinnabar
  '#1565C0', // Cobalt Ultramarine
  '#15803D', // Botanical Emerald
  '#C47B00', // Burnished Marigold
  '#6D28D9', // Imperial Amethyst
  '#0D8B82', // Malachite Viridian
  '#BE185D', // Tyrian Magenta
  '#EA580C', // Persimmon Flame
  '#0284C7', // Aegean Cerulean
  '#B91C1C', // Carmine Ruby
  '#65940A', // Moss Chartreuse
  '#3E3CD4', // Lapis Indigo
  '#A21CAF', // Orchid Plum
  '#0F766E', // Deep Peacock
  '#9A3412', // Burnt Sienna
  '#A16207', // Saffron Citrine
  '#0369A1', // Aegean Sapphire
  '#047857', // Forest Pine
];

/**
 * Luminous Jewel & Enamel Pigment Palette — Dark Mode (18 saturated pigments on #161310).
 * Paired 1-to-1 by hue with Light Mode while avoiding chalky pastels so every cluster
 * reads distinctly on warm espresso obsidian.
 */
export const CLUSTER_COLORS_DARK = [
  '#FF5A36', // Luminous Vermilion
  '#3B96FF', // Radiant Cobalt
  '#22C55E', // Jewel Emerald
  '#F5A623', // Saffron Gold
  '#A26BFF', // Royal Amethyst
  '#14CCB8', // Turquoise Viridian
  '#F44398', // Vivid Tyrian Rose
  '#FF8533', // Tangerine Flame
  '#29B8F8', // Aegean Cerulean
  '#F43F5E', // Ruby Carmine
  '#99D91C', // Luminous Chartreuse
  '#7480FF', // Lapis Periwinkle
  '#E056E8', // Orchid Fuchsia
  '#2DD4BF', // Peacock Cyan
  '#E87A48', // Burnished Sienna
  '#FACC15', // Gilded Citrine
  '#60A5FA', // Sapphire Azure
  '#34D399', // Spring Jade
];

/** Backward-compatible light palette alias. */
export const CLUSTER_COLORS = CLUSTER_COLORS_LIGHT;

export function getClusterColor(clusterId: number, isDark = false): string {
  if (clusterId < 0) {
    return isDark ? '#9C948A' : '#78716C';
  }
  const palette = isDark ? CLUSTER_COLORS_DARK : CLUSTER_COLORS_LIGHT;
  return palette[clusterId % palette.length];
}

export type ConstellationColorLens = 'themes' | 'status' | 'genre' | 'era';

export type ConstellationStatusFilter = VisualizerStatusFilter;

export type ConstellationStatusKey = Exclude<ConstellationStatusFilter, 'all'>;

export interface LensLegendItem {
  id: string;
  label: string;
  color: string;
  count: number;
}

export interface KinshipTier {
  label: 'Close Kin' | 'Related' | 'Bridge';
  badgeClass: string;
}

/**
 * Maps cosine similarity into calibrated reader-friendly kinship tiers
 * alongside the raw percentage score.
 */
export function getKinshipTier(similarity: number): KinshipTier {
  if (similarity >= 0.86) {
    return {
      label: 'Close Kin',
      badgeClass: 'bg-primary/12 text-primary border-primary/25',
    };
  }
  if (similarity >= 0.74) {
    return {
      label: 'Related',
      badgeClass: 'bg-tertiary/12 text-tertiary border-tertiary/25',
    };
  }
  return {
    label: 'Bridge',
    badgeClass:
      'bg-surface-container-high text-on-surface-variant border-outline-variant/60',
  };
}

export function extractPublicationYear(value?: string): number | null {
  if (!value) {
    return null;
  }
  const match = value.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  return Number.isFinite(year) ? year : null;
}

/**
 * Extracts concise shared-attribute cues explaining why two neighboring books connect.
 */
export function getSharedAttributeCues(
  sourceBook: Pick<BookDoc, 'author' | 'primaryGenre' | 'publishedDate'>,
  targetBook: Pick<BookDoc, 'author' | 'primaryGenre' | 'publishedDate'>,
): string[] {
  const cues: string[] = [];
  const authorA = sourceBook.author?.trim().toLowerCase();
  const authorB = targetBook.author?.trim().toLowerCase();
  if (authorA && authorB && authorA === authorB) {
    cues.push('Same author');
  }

  const genreATrim = sourceBook.primaryGenre?.trim();
  const genreBTrim = targetBook.primaryGenre?.trim();
  if (
    genreATrim &&
    genreBTrim &&
    genreATrim.toLowerCase() === genreBTrim.toLowerCase()
  ) {
    cues.push(genreATrim);
  }

  const yearA = extractPublicationYear(sourceBook.publishedDate);
  const yearB = extractPublicationYear(targetBook.publishedDate);
  if (yearA !== null && yearB !== null) {
    const decA = Math.floor(yearA / 10) * 10;
    const decB = Math.floor(yearB / 10) * 10;
    if (decA === decB) {
      cues.push(`${decA}s`);
    }
  }

  return cues.slice(0, 2);
}

const STATUS_META: Record<
  ConstellationStatusKey,
  {label: string; light: string; dark: string}
> = {
  reading: {label: 'Reading', light: '#C47B00', dark: '#F5A623'},
  finished: {label: 'Finished', light: '#15803D', dark: '#22C55E'},
  want_to_read: {label: 'Want to Read', light: '#1565C0', dark: '#3B96FF'},
  unread: {label: 'Unread', light: '#78716C', dark: '#8C847A'},
};

export function normalizeConstellationStatus(
  raw?: string | null,
): ConstellationStatusKey {
  if (raw === 'reading' || raw === 'finished' || raw === 'want_to_read') {
    return raw;
  }
  return 'unread';
}

const ERA_BUCKETS: ReadonlyArray<{
  id: string;
  label: string;
  light: string;
  dark: string;
  matches: (year: number | null) => boolean;
}> = [
  {
    id: 'pre-1900',
    label: 'Pre-1900',
    light: '#D13B1F',
    dark: '#FF5A36',
    matches: y => y !== null && y < 1900,
  },
  {
    id: '1900-1959',
    label: '1900–1959',
    light: '#C47B00',
    dark: '#F5A623',
    matches: y => y !== null && y >= 1900 && y < 1960,
  },
  {
    id: '1960-1999',
    label: '1960–1999',
    light: '#15803D',
    dark: '#22C55E',
    matches: y => y !== null && y >= 1960 && y < 2000,
  },
  {
    id: '2000-2014',
    label: '2000–2014',
    light: '#1565C0',
    dark: '#3B96FF',
    matches: y => y !== null && y >= 2000 && y < 2015,
  },
  {
    id: '2015-plus',
    label: '2015–Present',
    light: '#6D28D9',
    dark: '#A26BFF',
    matches: y => y !== null && y >= 2015,
  },
  {
    id: 'undated',
    label: 'Undated',
    light: '#78716C',
    dark: '#8C847A',
    matches: y => y === null,
  },
];

export function buildGenreIndexMap(
  plotData: ScatterPoint[],
  maxGenres = 7,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const pt of plotData) {
    const genre = pt.book.primaryGenre?.trim();
    if (genre) {
      counts.set(genre, (counts.get(genre) ?? 0) + 1);
    }
  }
  const topGenres = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxGenres);

  const indexMap = new Map<string, number>();
  topGenres.forEach(([genre], idx) => {
    indexMap.set(genre, idx);
  });
  return indexMap;
}

export function resolveStarLensColor(
  pt: ScatterPoint,
  lens: ConstellationColorLens,
  isDark: boolean,
  genreIndexMap: Map<string, number>,
): {primary: string; secondary: string; blended: string} {
  if (lens === 'themes') {
    const primaryColor = getClusterColor(pt.clusterId, isDark);
    const secondaryClusterId = pt.secondaryClusterId;
    const secondaryWeight = pt.secondaryWeight;
    const hasSecondaryAffinity =
      typeof secondaryClusterId === 'number' &&
      secondaryClusterId >= 0 &&
      typeof secondaryWeight === 'number' &&
      secondaryWeight >= 0.14;
    const secondaryColor = hasSecondaryAffinity
      ? getClusterColor(secondaryClusterId, isDark)
      : primaryColor;
    // Keep primary cluster chroma intact (subtle <=10% nuance avoids RGB grey washout on complementary pairs)
    const blended = hasSecondaryAffinity
      ? blendHexColors(
          primaryColor,
          secondaryColor,
          Math.min(0.1, secondaryWeight * 0.22),
        )
      : primaryColor;
    return {primary: primaryColor, secondary: secondaryColor, blended};
  }

  if (lens === 'status') {
    const statusKey = normalizeConstellationStatus(pt.book.readingStatus);
    const meta = STATUS_META[statusKey];
    const color = isDark ? meta.dark : meta.light;
    return {primary: color, secondary: color, blended: color};
  }

  if (lens === 'genre') {
    const genre = pt.book.primaryGenre?.trim();
    const idx = genre ? genreIndexMap.get(genre) : undefined;
    const color =
      idx !== undefined
        ? getClusterColor(idx, isDark)
        : isDark
          ? '#9C948A'
          : '#78716C';
    return {primary: color, secondary: color, blended: color};
  }

  // lens === 'era'
  const year = extractPublicationYear(pt.book.publishedDate);
  const bucket =
    ERA_BUCKETS.find(candidate => candidate.matches(year)) ??
    ERA_BUCKETS[ERA_BUCKETS.length - 1];
  const color = isDark ? bucket.dark : bucket.light;
  return {primary: color, secondary: color, blended: color};
}

export function buildLensLegend(
  plotData: ScatterPoint[],
  lens: ConstellationColorLens,
  isDark: boolean,
  genreIndexMap: Map<string, number>,
): LensLegendItem[] {
  if (lens === 'themes') {
    return [];
  }

  if (lens === 'status') {
    const counts = new Map<ConstellationStatusKey, number>();
    for (const pt of plotData) {
      const key = normalizeConstellationStatus(pt.book.readingStatus);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const orderedKeys: readonly ConstellationStatusKey[] = [
      'reading',
      'finished',
      'want_to_read',
      'unread',
    ];
    return orderedKeys
      .filter(key => (counts.get(key) ?? 0) > 0)
      .map(key => ({
        id: key,
        label: STATUS_META[key].label,
        color: isDark ? STATUS_META[key].dark : STATUS_META[key].light,
        count: counts.get(key) ?? 0,
      }));
  }

  if (lens === 'genre') {
    const counts = new Map<string, number>();
    let otherCount = 0;
    for (const pt of plotData) {
      const genre = pt.book.primaryGenre?.trim();
      if (genre && genreIndexMap.has(genre)) {
        counts.set(genre, (counts.get(genre) ?? 0) + 1);
      } else {
        otherCount += 1;
      }
    }
    const items: LensLegendItem[] = Array.from(genreIndexMap.entries()).map(
      ([genre, idx]) => ({
        id: genre,
        label: genre,
        color: getClusterColor(idx, isDark),
        count: counts.get(genre) ?? 0,
      }),
    );
    if (otherCount > 0) {
      items.push({
        id: 'other',
        label: 'Other / Uncategorized',
        color: isDark ? '#9C948A' : '#78716C',
        count: otherCount,
      });
    }
    return items;
  }

  // era
  const counts = new Map<string, number>();
  for (const pt of plotData) {
    const year = extractPublicationYear(pt.book.publishedDate);
    const bucket =
      ERA_BUCKETS.find(candidate => candidate.matches(year)) ??
      ERA_BUCKETS[ERA_BUCKETS.length - 1];
    counts.set(bucket.id, (counts.get(bucket.id) ?? 0) + 1);
  }
  return ERA_BUCKETS.filter(b => (counts.get(b.id) ?? 0) > 0).map(b => ({
    id: b.id,
    label: b.label,
    color: isDark ? b.dark : b.light,
    count: counts.get(b.id) ?? 0,
  }));
}

export interface NebulaKernel {
  x: number;
  y: number;
  radius: number;
  weight: number;
}

export interface ClusterGeometry {
  clusterId: number;
  name: string;
  thesis?: string;
  color: string;
  centroid: Point2D;
  labelAnchor?: Point2D;
  pointIndices: number[];
  mstEdges: Array<[number, number]>;
  hullPoints: Point2D[];
  nebulaKernels?: NebulaKernel[];
  dominantGenres: string[];
  anchorIndices?: number[];
}

export interface StippleGrain {
  x: number;
  y: number;
  radius: number;
  alpha: number;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
  vx: number;
  vy: number;
}

export interface SemanticLodWeights {
  tier: 1 | 2 | 3;
  tierLabel: 'Atlas Overview' | 'Neighborhood' | 'Close-Up';
  bannerOpacity: number;
  titleOpacity: number;
  coverOpacity: number;
  nebulaAlphaMultiplier: number;
  starScaleMultiplier: number;
}

export interface ConstellationChartProps {
  plotData: ScatterPoint[];
  clusterNames: Record<number, string>;
  clusterTheses?: Record<number, string>;
  crossClusterBridges?: CrossClusterBridge[];
  semanticWebEdges?: SemanticWebEdge[];
  libraryId?: string;
  isReadingMode?: boolean;
  isOnline?: boolean;
  isRefreshing?: boolean;
  onRefreshMap?: () => void;
  readingScopeControls?: React.ReactNode;
  controlsSectionId?: string;
  onActiveFilterCountChange?: (count: number) => void;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(
    0,
    Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)),
  );
  return t * t * (3 - 2 * t);
}

/**
 * Computes progressive 3-tier semantic zoom weights across [0.55x - 6.0x]:
 * - Tier 1 (0.55x - 1.45x): Atlas Overview (unboxed theme titles + pruned asterisms)
 * - Tier 2 (1.45x - 2.65x): Neighborhood (landmark book titles + kinship filaments)
 * - Tier 3 (2.65x - 6.0x): Close-Up (full-size stars + dense title labels; book covers
 *   appear strictly when the reader taps/clicks a star)
 */
export function computeSemanticLod(zoom: number): SemanticLodWeights {
  const tier: 1 | 2 | 3 = zoom < 1.45 ? 1 : zoom < 2.65 ? 2 : 3;
  const tierLabel =
    tier === 1 ? 'Atlas Overview' : tier === 2 ? 'Neighborhood' : 'Close-Up';

  const bannerOpacity = 1 - smoothstep(1.35, 2.15, zoom);

  const titleOpacity = smoothstep(1.2, 1.55, zoom);
  const coverOpacity = 0;

  const nebulaAlphaMultiplier = 1 - 0.3 * smoothstep(2.0, 3.8, zoom);
  const starScaleMultiplier = 1;

  return {
    tier,
    tierLabel,
    bannerOpacity,
    titleOpacity,
    coverOpacity,
    nebulaAlphaMultiplier,
    starScaleMultiplier,
  };
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) {
    return `rgba(120, 108, 92, ${alpha})`;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Blends two hex pigments by weightB in [0, 1] so transitional border books
 * reflect both their primary and runner-up constellation hues.
 */
export function blendHexColors(
  hexA: string,
  hexB: string,
  weightB: number,
): string {
  const cleanA = hexA.replace('#', '');
  const cleanB = hexB.replace('#', '');
  if (cleanA.length !== 6 || cleanB.length !== 6) {
    return hexA;
  }
  const t = Math.max(0, Math.min(1, weightB));
  const rA = parseInt(cleanA.slice(0, 2), 16);
  const gA = parseInt(cleanA.slice(2, 4), 16);
  const bA = parseInt(cleanA.slice(4, 6), 16);

  const rB = parseInt(cleanB.slice(0, 2), 16);
  const gB = parseInt(cleanB.slice(2, 4), 16);
  const bB = parseInt(cleanB.slice(4, 6), 16);

  const r = Math.round(rA * (1 - t) + rB * t)
    .toString(16)
    .padStart(2, '0');
  const g = Math.round(gA * (1 - t) + gB * t)
    .toString(16)
    .padStart(2, '0');
  const b = Math.round(bA * (1 - t) + bB * t)
    .toString(16)
    .padStart(2, '0');
  return `#${r}${g}${b}`;
}
