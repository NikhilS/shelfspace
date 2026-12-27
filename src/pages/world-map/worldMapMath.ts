import {type Book} from '../../types';
import type {
  FlattenedLocationPin,
  LiteraryCapitalSummary,
  MapCluster,
  MapSemanticLevel,
  RegionalCoverageEntry,
  WorldMapStatusFilter,
} from './types';

export const ATLAS_STAGE_WIDTH = 1000;
export const ATLAS_STAGE_HEIGHT = 500;

/**
 * Web Mercator zoom threshold where the World Atlas transitions from
 * Country-level aggregates (`z < 4.2`) to City / State / Region pins (`z >= 4.2`).
 */
export const DETAIL_ZOOM_THRESHOLD = 4.2;

/**
 * Equirectangular fallback canvas zoom threshold for Country -> Detail transition.
 */
export const FALLBACK_DETAIL_ZOOM_THRESHOLD = 3.0;

/**
 * Projects `(lat, lng)` into exact `1000x500` Archival Vector Atlas coordinates
 * matching `ArchivalWorldMapSvg`'s equirectangular viewBox (`80°N..-60°S`, `-180°..+180°`).
 */
export function projectGeoToAtlas(
  lat: number,
  lng: number,
): {x: number; y: number} {
  const rawX = ((lng + 180) / 360) * ATLAS_STAGE_WIDTH;
  const rawY = ((80 - lat) / 140) * ATLAS_STAGE_HEIGHT;
  return {
    x: Math.max(12, Math.min(ATLAS_STAGE_WIDTH - 12, rawX)),
    y: Math.max(12, Math.min(ATLAS_STAGE_HEIGHT - 12, rawY)),
  };
}

/**
 * Resolves the active semantic map layer (`country` vs `detail`) for a Mercator zoom level.
 */
export function resolveSemanticLevelForZoom(zoom: number): MapSemanticLevel {
  return zoom >= DETAIL_ZOOM_THRESHOLD ? 'detail' : 'country';
}

/**
 * Extracts 1 country-level pin per `(book, countryCode)` for zoomed-out World &
 * Continental views. A book set in multiple cities within the same country counts
 * once for that country while preserving its `sublocationNames` for drill-down tooltips.
 */
export function extractCountryPins(books: Book[]): FlattenedLocationPin[] {
  const list: FlattenedLocationPin[] = [];
  for (const book of books) {
    const geo = book.geoMetadata;
    if (!geo || geo.isNonEarth || !Array.isArray(geo.countries)) {
      continue;
    }
    const seenCountryCodes = new Set<string>();
    for (const country of geo.countries) {
      if (
        !country.countryCode ||
        seenCountryCodes.has(country.countryCode) ||
        country.coordinates?.lat === undefined ||
        country.coordinates?.lng === undefined
      ) {
        continue;
      }
      seenCountryCodes.add(country.countryCode);
      const subNames = Array.isArray(country.sublocations)
        ? country.sublocations.map(sub => sub.name).filter(Boolean)
        : [];
      list.push({
        book,
        name: country.name,
        adminLevel: 'country',
        countryCode: country.countryCode,
        countryName: country.name,
        macroRegion: country.macroRegion,
        isNationwide: subNames.length === 0,
        sublocationNames: subNames,
        rationale: country.rationale ?? '',
        lat: country.coordinates.lat,
        lng: country.coordinates.lng,
      });
    }
  }
  return list;
}

/**
 * Extracts granular City / State / Region pins for zoomed-in National & City views.
 * Country-only books (`sublocations: []`) remain visible as distinct `isNationwide: true`
 * pins anchored at their country centroid so they never disappear when zooming in.
 */
export function extractDetailPins(books: Book[]): FlattenedLocationPin[] {
  const list: FlattenedLocationPin[] = [];
  for (const book of books) {
    const geo = book.geoMetadata;
    if (!geo || geo.isNonEarth || !Array.isArray(geo.countries)) {
      continue;
    }
    for (const country of geo.countries) {
      const subs = Array.isArray(country.sublocations)
        ? country.sublocations
        : [];

      if (subs.length > 0) {
        for (const sub of subs) {
          if (
            sub.coordinates?.lat === undefined ||
            sub.coordinates?.lng === undefined
          ) {
            continue;
          }
          list.push({
            book,
            name: sub.name,
            adminLevel: sub.adminLevel,
            countryCode: country.countryCode,
            countryName: country.name,
            macroRegion: country.macroRegion,
            isNationwide: false,
            rationale: sub.rationale ?? country.rationale ?? '',
            lat: sub.coordinates.lat,
            lng: sub.coordinates.lng,
          });
        }
      } else if (
        country.coordinates?.lat !== undefined &&
        country.coordinates?.lng !== undefined
      ) {
        list.push({
          book,
          name: country.name,
          adminLevel: 'country',
          countryCode: country.countryCode,
          countryName: country.name,
          macroRegion: country.macroRegion,
          isNationwide: true,
          rationale: country.rationale ?? '',
          lat: country.coordinates.lat,
          lng: country.coordinates.lng,
        });
      }
    }
  }
  return list;
}

/**
 * Canonical detail-pin extraction helper (cities/states/regions + nationwide fallback).
 */
export function extractLocationPins(books: Book[]): FlattenedLocationPin[] {
  return extractDetailPins(books);
}

export function filterLocationPins(
  flattenedPins: FlattenedLocationPin[],
  searchQuery: string,
  selectedGenre: string,
  statusFilter: WorldMapStatusFilter = 'all',
): FlattenedLocationPin[] {
  const normalizedQuery = searchQuery.toLowerCase().trim();

  return flattenedPins.filter(pin => {
    if (statusFilter !== 'all') {
      const bookStatus = pin.book.readingStatus || 'unset';
      if (bookStatus !== statusFilter) {
        return false;
      }
    }

    const matchesSearch =
      !normalizedQuery ||
      pin.name.toLowerCase().includes(normalizedQuery) ||
      pin.countryName.toLowerCase().includes(normalizedQuery) ||
      pin.countryCode.toLowerCase() === normalizedQuery ||
      pin.macroRegion.toLowerCase().includes(normalizedQuery) ||
      Boolean(
        pin.sublocationNames?.some(sub =>
          sub.toLowerCase().includes(normalizedQuery),
        ),
      ) ||
      pin.book.title.toLowerCase().includes(normalizedQuery) ||
      (pin.book.author || '').toLowerCase().includes(normalizedQuery);

    const matchesGenre =
      selectedGenre === 'all' ||
      pin.book.primaryGenre?.toLowerCase() === selectedGenre.toLowerCase() ||
      (pin.book.subgenres &&
        pin.book.subgenres.some(
          sg => sg.toLowerCase() === selectedGenre.toLowerCase(),
        ));

    return matchesSearch && matchesGenre;
  });
}

export function extractGenresList(
  flattenedPins: FlattenedLocationPin[],
): string[] {
  const set = new Set<string>();
  for (const pin of flattenedPins) {
    if (pin.book.primaryGenre) {
      set.add(pin.book.primaryGenre);
    }
    if (Array.isArray(pin.book.subgenres)) {
      pin.book.subgenres.forEach(sg => set.add(sg));
    }
  }
  return Array.from(set).sort();
}

/**
 * Maps continuous vector atlas zoom (`1x..10x`) into discrete clustering thresholds
 * so pins cleanly split as you zoom in without jittering between frames.
 */
export function mapAtlasZoomToClusterLevel(atlasZoom: number): number {
  if (atlasZoom < 1.45) {
    return 2;
  }
  if (atlasZoom < 2.35) {
    return 4;
  }
  if (atlasZoom < 3.8) {
    return 6;
  }
  if (atlasZoom < 6.0) {
    return 8;
  }
  return 10;
}

export function computeScaleClusters(
  filteredPins: FlattenedLocationPin[],
  zoom: number,
  semanticLevel: MapSemanticLevel = 'detail',
): MapCluster[] {
  const threshold =
    zoom <= 2 ? 22 : zoom <= 4 ? 12 : zoom <= 6 ? 6 : zoom <= 8 ? 2 : 0.5;

  if (zoom >= 10) {
    return filteredPins.map((p, i) => ({
      id: `pin-${i}-${p.countryCode}-${p.name}`,
      center: {lat: p.lat, lng: p.lng},
      pins: [p],
      semanticLevel,
    }));
  }

  const clusters: MapCluster[] = [];

  for (const pin of filteredPins) {
    let added = false;
    for (const clust of clusters) {
      const sameCountryExact =
        semanticLevel === 'country' &&
        clust.pins[0]?.countryCode === pin.countryCode;
      const dLat = Math.abs(clust.center.lat - pin.lat);
      const dLng = Math.abs(clust.center.lng - pin.lng);

      if (sameCountryExact || (dLat < threshold && dLng < threshold)) {
        clust.pins.push(pin);
        clust.center.lat =
          (clust.center.lat * (clust.pins.length - 1) + pin.lat) /
          clust.pins.length;
        clust.center.lng =
          (clust.center.lng * (clust.pins.length - 1) + pin.lng) /
          clust.pins.length;
        added = true;
        break;
      }
    }
    if (!added) {
      clusters.push({
        id: `cluster-${clusters.length}-${pin.countryCode}-${pin.name}`,
        center: {lat: pin.lat, lng: pin.lng},
        pins: [pin],
        semanticLevel,
      });
    }
  }
  return clusters;
}

/**
 * Computes a responsive Web Mercator zoom level that frames the full world
 * comfortably inside the given viewport width (MapLibre uses 512px world width at z=0).
 */
export function computeWorldFitZoom(viewportWidth: number): number {
  const safeWidth = Math.max(320, viewportWidth);
  const raw = Math.log2(safeWidth / 500);
  return Math.max(0.25, Math.min(1.45, Number(raw.toFixed(2))));
}

/**
 * Computes Mercator zoom-aware pin clusters.
 * In `country` mode (`z < 4.2`), uses a tighter clustering radius so distinct countries
 * separate cleanly at World/Continental view while still preventing tiny neighboring nations
 * from overlapping. In `detail` mode (`z >= 4.2`), smoothly splits cities & regions all the
 * way down to street level while keeping same-city books grouped on a single clickable marker.
 */
export function computeMercatorClusters(
  filteredPins: FlattenedLocationPin[],
  mercatorZoom: number,
  semanticLevel: MapSemanticLevel = resolveSemanticLevelForZoom(mercatorZoom),
): MapCluster[] {
  const baseRadius = semanticLevel === 'country' ? 14 : 28;
  const threshold = Math.max(
    0.004,
    Math.min(
      semanticLevel === 'country' ? 14 : 26,
      baseRadius / Math.pow(2, Math.max(0, mercatorZoom - 0.8)),
    ),
  );

  const clusters: MapCluster[] = [];

  for (const pin of filteredPins) {
    let added = false;
    for (const clust of clusters) {
      const sameCountryPin =
        semanticLevel === 'country' &&
        clust.pins[0]?.countryCode === pin.countryCode;
      const dLat = Math.abs(clust.center.lat - pin.lat);
      const dLng = Math.abs(clust.center.lng - pin.lng);

      if (sameCountryPin || (dLat <= threshold && dLng <= threshold)) {
        clust.pins.push(pin);
        clust.center.lat =
          (clust.center.lat * (clust.pins.length - 1) + pin.lat) /
          clust.pins.length;
        clust.center.lng =
          (clust.center.lng * (clust.pins.length - 1) + pin.lng) /
          clust.pins.length;
        added = true;
        break;
      }
    }
    if (!added) {
      clusters.push({
        id: `mcluster-${semanticLevel}-${clusters.length}-${pin.countryCode}-${pin.name}`,
        center: {lat: pin.lat, lng: pin.lng},
        pins: [pin],
        semanticLevel,
      });
    }
  }
  return clusters;
}

/**
 * Picks an editorial Mercator fly-to zoom level appropriate for a pin's
 * administrative granularity:
 * - City -> `11.2` (city/neighborhood frame)
 * - State/Region -> `6.8` (regional frame)
 * - Country -> `5.2` (crosses `DETAIL_ZOOM_THRESHOLD` so cities/states bloom immediately)
 */
export function resolveFocusZoomForPins(
  pins: readonly FlattenedLocationPin[],
): number {
  if (pins.some(p => p.adminLevel === 'city')) {
    return 11.2;
  }
  if (pins.some(p => p.adminLevel === 'state' || p.adminLevel === 'region')) {
    return 6.8;
  }
  return 5.2;
}

/**
 * Formats an editorial display name for a single pin (e.g., "Delhi, India" for a city,
 * or "India" for a country pin).
 */
export function formatPinDisplayName(pin: FlattenedLocationPin): string {
  if (pin.adminLevel === 'country') {
    return pin.countryName;
  }
  if (pin.name.toLowerCase().includes(pin.countryName.toLowerCase())) {
    return pin.name;
  }
  return `${pin.name}, ${pin.countryName}`;
}

/**
 * Produces an editorial, human-readable title for any pin or multi-pin cluster
 * (e.g., "India", "Delhi, India", or "London, United Kingdom & 2 nearby").
 */
export function formatClusterTitle(cluster: MapCluster): string {
  if (cluster.pins.length === 0) {
    return 'Mapped Setting';
  }
  const counts = new Map<string, {displayName: string; count: number}>();
  for (const pin of cluster.pins) {
    const displayName = formatPinDisplayName(pin);
    const key = displayName.trim().toLowerCase();
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, {displayName: displayName.trim(), count: 1});
    }
  }
  const ranked = Array.from(counts.values()).sort(
    (a, b) => b.count - a.count || a.displayName.localeCompare(b.displayName),
  );
  const lead = ranked[0]?.displayName || 'Mapped Setting';
  const otherPlaces = ranked.length - 1;
  if (otherPlaces <= 0) {
    return lead;
  }
  return `${lead} & ${otherPlaces} nearby`;
}

/**
 * Aggregates top countries ranked by unique book count for the Atlas Insights panel.
 */
export function computeTopCountries(
  countryPins: FlattenedLocationPin[],
  limit = 6,
): LiteraryCapitalSummary[] {
  const byCountry = new Map<
    string,
    {
      countryCode: string;
      countryName: string;
      bookIds: Set<string>;
      pins: FlattenedLocationPin[];
      lat: number;
      lng: number;
    }
  >();

  for (const pin of countryPins) {
    const key = pin.countryCode;
    let entry = byCountry.get(key);
    if (!entry) {
      entry = {
        countryCode: pin.countryCode,
        countryName: pin.countryName,
        bookIds: new Set<string>(),
        pins: [],
        lat: pin.lat,
        lng: pin.lng,
      };
      byCountry.set(key, entry);
    }
    entry.bookIds.add(pin.book.id);
    entry.pins.push(pin);
  }

  return Array.from(byCountry.values())
    .map(entry => ({
      name: entry.countryName,
      countryCode: entry.countryCode,
      countryName: entry.countryName,
      adminLevel: 'country' as const,
      uniqueBookCount: entry.bookIds.size,
      pinCount: entry.pins.length,
      lat: entry.lat,
      lng: entry.lng,
      pins: entry.pins,
    }))
    .sort(
      (a, b) =>
        b.uniqueBookCount - a.uniqueBookCount || a.name.localeCompare(b.name),
    )
    .slice(0, limit);
}

/**
 * Aggregates top specific literary cities, states, and regions ranked by unique book count.
 * Prioritizes sublocations (`!isNationwide`), falling back to country entries if none exist.
 */
export function computeTopLiteraryCapitals(
  detailPins: FlattenedLocationPin[],
  limit = 6,
): LiteraryCapitalSummary[] {
  const specificPins = detailPins.filter(p => !p.isNationwide);
  const sourcePins = specificPins.length > 0 ? specificPins : detailPins;

  const byPlace = new Map<
    string,
    {
      name: string;
      countryCode: string;
      countryName: string;
      adminLevel: 'city' | 'state' | 'country' | 'region';
      bookIds: Set<string>;
      pins: FlattenedLocationPin[];
      latSum: number;
      lngSum: number;
    }
  >();

  for (const pin of sourcePins) {
    const displayName = formatPinDisplayName(pin);
    const key = `${pin.countryCode}:${pin.name.trim().toLowerCase()}`;
    let entry = byPlace.get(key);
    if (!entry) {
      entry = {
        name: displayName,
        countryCode: pin.countryCode,
        countryName: pin.countryName,
        adminLevel: pin.adminLevel,
        bookIds: new Set<string>(),
        pins: [],
        latSum: 0,
        lngSum: 0,
      };
      byPlace.set(key, entry);
    }
    entry.bookIds.add(pin.book.id);
    entry.pins.push(pin);
    entry.latSum += pin.lat;
    entry.lngSum += pin.lng;
  }

  return Array.from(byPlace.values())
    .map(entry => ({
      name: entry.name,
      countryCode: entry.countryCode,
      countryName: entry.countryName,
      adminLevel: entry.adminLevel,
      uniqueBookCount: entry.bookIds.size,
      pinCount: entry.pins.length,
      lat: entry.latSum / entry.pins.length,
      lng: entry.lngSum / entry.pins.length,
      pins: entry.pins,
    }))
    .sort(
      (a, b) =>
        b.uniqueBookCount - a.uniqueBookCount ||
        b.pinCount - a.pinCount ||
        a.name.localeCompare(b.name),
    )
    .slice(0, limit);
}

/**
 * Computes exact unique-book geographic distribution directly from each country's
 * canonical `macroRegion` (zero lat/lng bounding-box heuristics).
 */
export function computeRegionalCoverage(
  pins: FlattenedLocationPin[],
): RegionalCoverageEntry[] {
  const regionBooks = new Map<string, Set<string>>();

  for (const pin of pins) {
    const region = pin.macroRegion;
    let set = regionBooks.get(region);
    if (!set) {
      set = new Set<string>();
      regionBooks.set(region, set);
    }
    set.add(pin.book.id);
  }

  const totalAssignments = Array.from(regionBooks.values()).reduce(
    (acc, set) => acc + set.size,
    0,
  );
  if (totalAssignments === 0) {
    return [];
  }

  return Array.from(regionBooks.entries())
    .map(([region, set]) => ({
      region,
      uniqueBookCount: set.size,
      sharePct: Math.max(1, Math.round((set.size / totalAssignments) * 100)),
    }))
    .sort(
      (a, b) =>
        b.uniqueBookCount - a.uniqueBookCount ||
        a.region.localeCompare(b.region),
    );
}
