import {WORLD_COUNTRIES} from '../../../../constants/geo';
import {computeAuthorCanonicalKey} from '../../../../lib/authorNormalization';
import {createSeededRng} from '../../../../lib/clustering';
import type {HeroComposition} from '../../../../schemas/library';
import {
  type GeoMacroRegion,
  geoMacroRegionEnum,
} from '../../../../schemas/readingState';
import type {StoredBookDoc} from '../../../../types';
import {
  isSyntacticallyPlausibleCoverUrl,
  upgradeCatalogCoverUrl,
} from './coverAssets';

export type HeroRegionKey = GeoMacroRegion | 'unplaced';

export const HERO_REGION_LABELS: Record<HeroRegionKey, string> = {
  'North America': 'North America',
  'Latin America & Caribbean': 'Latin America',
  Europe: 'Europe',
  'Middle East & North Africa': 'MENA',
  'Sub-Saharan Africa': 'Africa',
  'South & Central Asia': 'South & Central Asia',
  'East & Southeast Asia': 'East & Southeast Asia',
  Oceania: 'Oceania',
  'Polar & High Seas': 'Polar & High Seas',
  unplaced: 'Unplaced',
};

export interface HeroCandidate {
  bookId: string;
  title: string;
  author?: string;
  series?: string;
  genreKey: string;
  genreLabel: string;
  regionKey: HeroRegionKey;
  coverUrl: string;
}

export interface RepresentativeSampleOptions {
  count: number;
  seed: number;
  avoidBookIds?: ReadonlySet<string>;
}

export interface RepresentativeSampleResult {
  ordered: HeroCandidate[];
  primaryCount: number;
}

const COUNTRY_BY_CODE = new Map(
  WORLD_COUNTRIES.map(entry => [entry.countryCode.toUpperCase(), entry]),
);

function nearestCountryMacroRegion(
  lat: number,
  lng: number,
): GeoMacroRegion | undefined {
  let bestRegion: GeoMacroRegion | undefined;
  let bestDistSq = Infinity;
  const cosLat = Math.cos((lat * Math.PI) / 180);

  for (const country of WORLD_COUNTRIES) {
    const dLat = country.coordinates.lat - lat;
    const dLng = (((country.coordinates.lng - lng + 540) % 360) - 180) * cosLat;
    const distSq = dLat * dLat + dLng * dLng;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestRegion = country.macroRegion;
    }
  }
  return bestRegion;
}

/**
 * Resolves a book's geographic literary setting into one of the 9 canonical
 * `GeoMacroRegion` strata (or `'unplaced'` when unset or off-Earth).
 */
export function resolveHeroRegionKey(
  geo: StoredBookDoc['geoMetadata'] | undefined,
): HeroRegionKey {
  if (!geo || geo.isNonEarth) {
    return 'unplaced';
  }

  for (const country of geo.countries ?? []) {
    const parsedRegion = geoMacroRegionEnum.safeParse(country.macroRegion);
    if (parsedRegion.success) {
      return parsedRegion.data;
    }
    const matchedCode = COUNTRY_BY_CODE.get(country.countryCode?.toUpperCase());
    if (matchedCode) {
      return matchedCode.macroRegion;
    }
    if (country.coordinates) {
      const nearest = nearestCountryMacroRegion(
        country.coordinates.lat,
        country.coordinates.lng,
      );
      if (nearest) {
        return nearest;
      }
    }
  }

  return 'unplaced';
}

function resolveRegionFromRawGeo(
  rawGeo: Record<string, unknown> | undefined,
): HeroRegionKey {
  if (!rawGeo || rawGeo.isNonEarth === true) {
    return 'unplaced';
  }

  if (Array.isArray(rawGeo.countries)) {
    for (const rawCountry of rawGeo.countries) {
      if (!rawCountry || typeof rawCountry !== 'object') {
        continue;
      }
      const entry = rawCountry as Record<string, unknown>;
      const parsedMacro = geoMacroRegionEnum.safeParse(entry.macroRegion);
      if (parsedMacro.success) {
        return parsedMacro.data;
      }
      if (typeof entry.countryCode === 'string') {
        const matched = COUNTRY_BY_CODE.get(entry.countryCode.toUpperCase());
        if (matched) {
          return matched.macroRegion;
        }
      }
      const coords = entry.coordinates as
        {lat?: unknown; lng?: unknown} | undefined;
      if (
        coords &&
        typeof coords.lat === 'number' &&
        Number.isFinite(coords.lat) &&
        typeof coords.lng === 'number' &&
        Number.isFinite(coords.lng)
      ) {
        const nearest = nearestCountryMacroRegion(coords.lat, coords.lng);
        if (nearest) {
          return nearest;
        }
      }
    }
  }

  if (Array.isArray(rawGeo.locations)) {
    for (const rawLoc of rawGeo.locations) {
      if (!rawLoc || typeof rawLoc !== 'object') {
        continue;
      }
      const loc = rawLoc as Record<string, unknown>;
      const coords = loc.coordinates as
        {lat?: unknown; lng?: unknown} | undefined;
      if (
        coords &&
        typeof coords.lat === 'number' &&
        Number.isFinite(coords.lat) &&
        typeof coords.lng === 'number' &&
        Number.isFinite(coords.lng)
      ) {
        const nearest = nearestCountryMacroRegion(coords.lat, coords.lng);
        if (nearest) {
          return nearest;
        }
      }
      if (typeof loc.name === 'string') {
        const lowerName = loc.name.trim().toLowerCase();
        const byName = WORLD_COUNTRIES.find(c =>
          lowerName.includes(c.name.toLowerCase()),
        );
        if (byName) {
          return byName.macroRegion;
        }
      }
    }
  }

  return 'unplaced';
}

function formatGenreLabel(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .map(word =>
      word.length > 2 || word === word.toUpperCase()
        ? word.charAt(0).toUpperCase() + word.slice(1)
        : word,
    )
    .join(' ');
}

export interface BookCandidateSource {
  id: string;
  title: string;
  author?: string;
  series?: string | null;
  coverUrl?: string;
  coverUrlRaw?: string;
  primaryGenre?: string | null;
  subgenres?: string[];
  clusterName?: string;
  geoMetadata?: StoredBookDoc['geoMetadata'];
  regionKeyOverride?: HeroRegionKey;
}

export function toHeroCandidate(
  book: BookCandidateSource,
): HeroCandidate | null {
  const rawUrl = book.coverUrl?.trim() || book.coverUrlRaw?.trim() || '';
  if (!isSyntacticallyPlausibleCoverUrl(rawUrl)) {
    return null;
  }
  const coverUrl = upgradeCatalogCoverUrl(rawUrl);
  const title = book.title?.trim() ?? '';
  if (!title || !isSyntacticallyPlausibleCoverUrl(coverUrl)) {
    return null;
  }

  const rawGenre =
    book.primaryGenre?.trim() ||
    book.clusterName?.trim() ||
    book.subgenres?.[0]?.trim() ||
    '';
  const genreKey = rawGenre.toLowerCase() || 'general';
  const genreLabel = rawGenre ? formatGenreLabel(rawGenre) : 'General';
  const author = book.author?.trim();
  const series = book.series?.trim();

  return {
    bookId: book.id,
    title,
    ...(author && author.toLowerCase() !== 'unknown author' ? {author} : {}),
    ...(series ? {series} : {}),
    genreKey,
    genreLabel,
    regionKey: book.regionKeyOverride ?? resolveHeroRegionKey(book.geoMetadata),
    coverUrl,
  };
}

function cleanOptionalString(val: unknown): string | undefined {
  return typeof val === 'string' && val.trim().length > 0
    ? val.trim()
    : undefined;
}

/**
 * Extracts a `HeroCandidate` leniently from a raw Firestore book snapshot so
 * unhealed fields never exclude a valid cover from hero rendering.
 */
export function toHeroCandidateFromRaw(
  docId: string,
  raw: Record<string, unknown>,
): HeroCandidate | null {
  const rawGeo =
    raw.geoMetadata &&
    typeof raw.geoMetadata === 'object' &&
    !Array.isArray(raw.geoMetadata)
      ? (raw.geoMetadata as Record<string, unknown>)
      : undefined;

  const rawCluster =
    raw.clusterCoordinates &&
    typeof raw.clusterCoordinates === 'object' &&
    !Array.isArray(raw.clusterCoordinates)
      ? (raw.clusterCoordinates as Record<string, unknown>)
      : undefined;

  return toHeroCandidate({
    id: docId,
    title: cleanOptionalString(raw.title) ?? '',
    author: cleanOptionalString(raw.author),
    series: cleanOptionalString(raw.series) ?? null,
    coverUrl: cleanOptionalString(raw.coverUrl),
    coverUrlRaw: cleanOptionalString(raw.coverUrlRaw),
    primaryGenre: cleanOptionalString(raw.primaryGenre) ?? null,
    subgenres: Array.isArray(raw.subgenres)
      ? raw.subgenres.filter((s): s is string => typeof s === 'string')
      : undefined,
    clusterName: cleanOptionalString(rawCluster?.clusterName),
    regionKeyOverride: resolveRegionFromRawGeo(rawGeo),
  });
}

function seededShuffleInPlace<Item>(items: Item[], rng: () => number): Item[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

/**
 * Square-root compromise allocation (`slots_k ∝ √count_k`) with a floor of 1
 * slot per stratum while slots last, largest-remainder rounding, and capacity clamping.
 */
export function allocateSquareRootQuotas(
  counts: ReadonlyMap<string, number>,
  slots: number,
  rng: () => number,
): Map<string, number> {
  const allocation = new Map<string, number>();
  const activeKeys = Array.from(counts.keys()).filter(
    key => (counts.get(key) ?? 0) > 0,
  );
  for (const key of activeKeys) {
    allocation.set(key, 0);
  }

  const totalCapacity = activeKeys.reduce(
    (sum, key) => sum + (counts.get(key) ?? 0),
    0,
  );
  let remaining = Math.min(Math.max(0, Math.floor(slots)), totalCapacity);
  if (remaining === 0) {
    return allocation;
  }

  // Floor pass: 1 slot per stratum; if strata exceed slots, choose sqrt-weighted order
  const floorOrder = activeKeys
    .map(key => ({
      key,
      score: Math.pow(rng(), 1 / Math.sqrt(counts.get(key) ?? 1)),
    }))
    .sort((a, b) => b.score - a.score)
    .map(entry => entry.key);

  for (const key of floorOrder) {
    if (remaining === 0) {
      break;
    }
    allocation.set(key, 1);
    remaining--;
  }

  while (remaining > 0) {
    const openKeys = activeKeys.filter(
      key => (allocation.get(key) ?? 0) < (counts.get(key) ?? 0),
    );
    if (openKeys.length === 0) {
      break;
    }

    const weightSum = openKeys.reduce(
      (sum, key) => sum + Math.sqrt(counts.get(key) ?? 1),
      0,
    );
    const shares = openKeys.map(key => {
      const exact = (remaining * Math.sqrt(counts.get(key) ?? 1)) / weightSum;
      return {key, exact, whole: Math.floor(exact)};
    });

    let distributed = 0;
    for (const share of shares) {
      const capacity =
        (counts.get(share.key) ?? 0) - (allocation.get(share.key) ?? 0);
      const added = Math.min(share.whole, capacity);
      allocation.set(share.key, (allocation.get(share.key) ?? 0) + added);
      distributed += added;
    }
    remaining -= distributed;

    if (remaining > 0) {
      const remainders = shares
        .filter(
          share =>
            (allocation.get(share.key) ?? 0) < (counts.get(share.key) ?? 0),
        )
        .sort((a, b) => b.exact - b.whole - (a.exact - a.whole));
      if (remainders.length === 0) {
        break;
      }
      for (const share of remainders) {
        if (remaining === 0) {
          break;
        }
        allocation.set(share.key, (allocation.get(share.key) ?? 0) + 1);
        remaining--;
      }
    }
  }

  return allocation;
}

function groupItemsBy<Item>(
  items: readonly Item[],
  keyFn: (item: Item) => string,
): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = keyFn(item);
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      groups.set(key, [item]);
    }
  }
  return groups;
}

function countMapOf<Item>(
  groups: ReadonlyMap<string, readonly Item[]>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [key, list] of groups.entries()) {
    counts.set(key, list.length);
  }
  return counts;
}

/**
 * Selects a representative random sample across a library's genres and world regions:
 * 1. Allocates genre slots via `√count` so minority shelves stay visible.
 * 2. Allocates each genre's slots across world regions via `√count`.
 * 3. Avoids duplicate authors and series on the first pass (relaxed only to fill remaining slots).
 * 4. Deprioritizes previously featured book IDs on reshuffle.
 * 5. Interleaves picks round-robin across genres, followed by stratified backfill.
 */
export function sampleRepresentativeCandidates(
  candidates: readonly HeroCandidate[],
  options: RepresentativeSampleOptions,
): RepresentativeSampleResult {
  const rng = createSeededRng(options.seed);
  const avoidIds = options.avoidBookIds ?? new Set<string>();

  const seenBookIds = new Set<string>();
  const seenCoverUrls = new Set<string>();
  const deduped: HeroCandidate[] = [];
  for (const candidate of candidates) {
    if (
      seenBookIds.has(candidate.bookId) ||
      seenCoverUrls.has(candidate.coverUrl)
    ) {
      continue;
    }
    seenBookIds.add(candidate.bookId);
    seenCoverUrls.add(candidate.coverUrl);
    deduped.push(candidate);
  }

  seededShuffleInPlace(deduped, rng);
  deduped.sort(
    (a, b) => Number(avoidIds.has(a.bookId)) - Number(avoidIds.has(b.bookId)),
  );

  const targetCount = Math.min(Math.max(0, options.count), deduped.length);
  const byGenre = groupItemsBy(deduped, item => item.genreKey);
  const genreQuotas = allocateSquareRootQuotas(
    countMapOf(byGenre),
    targetCount,
    rng,
  );

  const usedAuthors = new Set<string>();
  const usedSeries = new Set<string>();
  const pickedIds = new Set<string>();
  const picksByGenre = new Map<string, HeroCandidate[]>();

  function passesVariety(candidate: HeroCandidate): boolean {
    const authorVarietyKey = candidate.author
      ? computeAuthorCanonicalKey(candidate.author) ||
        candidate.author.toLowerCase()
      : '';
    if (authorVarietyKey && usedAuthors.has(authorVarietyKey)) {
      return false;
    }
    if (candidate.series && usedSeries.has(candidate.series.toLowerCase())) {
      return false;
    }
    return true;
  }

  function recordPick(candidate: HeroCandidate): void {
    pickedIds.add(candidate.bookId);
    const authorVarietyKey = candidate.author
      ? computeAuthorCanonicalKey(candidate.author) ||
        candidate.author.toLowerCase()
      : '';
    if (authorVarietyKey) {
      usedAuthors.add(authorVarietyKey);
    }
    if (candidate.series) {
      usedSeries.add(candidate.series.toLowerCase());
    }
    const existing = picksByGenre.get(candidate.genreKey) ?? [];
    existing.push(candidate);
    picksByGenre.set(candidate.genreKey, existing);
  }

  for (const relaxVariety of [false, true]) {
    for (const [genreKey, members] of byGenre.entries()) {
      const quota = genreQuotas.get(genreKey) ?? 0;
      const alreadyPicked = picksByGenre.get(genreKey)?.length ?? 0;
      if (alreadyPicked >= quota) {
        continue;
      }

      const available = members.filter(m => !pickedIds.has(m.bookId));
      const byRegion = groupItemsBy(available, m => m.regionKey);
      const regionQuotas = allocateSquareRootQuotas(
        countMapOf(byRegion),
        quota - alreadyPicked,
        rng,
      );

      for (const [regionKey, regionMembers] of byRegion.entries()) {
        let needed = regionQuotas.get(regionKey) ?? 0;
        for (const member of regionMembers) {
          if (needed <= 0) {
            break;
          }
          if (
            !pickedIds.has(member.bookId) &&
            (relaxVariety || passesVariety(member))
          ) {
            recordPick(member);
            needed--;
          }
        }
      }

      for (const member of available) {
        if ((picksByGenre.get(genreKey)?.length ?? 0) >= quota) {
          break;
        }
        if (
          !pickedIds.has(member.bookId) &&
          (relaxVariety || passesVariety(member))
        ) {
          recordPick(member);
        }
      }
    }
  }

  const genreQueues = Array.from(picksByGenre.values()).sort(
    (a, b) => b.length - a.length,
  );
  const primary: HeroCandidate[] = [];
  for (let depth = 0; primary.length < pickedIds.size; depth++) {
    let addedAtDepth = false;
    for (const queue of genreQueues) {
      if (depth < queue.length) {
        primary.push(queue[depth]);
        addedAtDepth = true;
      }
    }
    if (!addedAtDepth) {
      break;
    }
  }

  const backfill = deduped.filter(item => !pickedIds.has(item.bookId));
  return {
    ordered: [...primary, ...backfill],
    primaryCount: primary.length,
  };
}

export function summarizeHeroComposition(
  selected: readonly HeroCandidate[],
): HeroComposition {
  function topLabels(
    extract: (candidate: HeroCandidate) => string | null,
    limit: number,
  ): string[] {
    const counts = new Map<string, number>();
    for (const item of selected) {
      const label = extract(item);
      if (label) {
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([label]) => label);
  }

  return {
    genres: topLabels(
      item => (item.genreKey === 'general' ? null : item.genreLabel),
      6,
    ),
    regions: topLabels(
      item =>
        item.regionKey === 'unplaced'
          ? null
          : HERO_REGION_LABELS[item.regionKey],
      6,
    ),
  };
}
