import {type Book} from '../../types';
import type {
  FlattenedLocationPin,
  LiteraryCapitalSummary,
  MapCluster,
  RegionalCoverageEntry,
  WorldMapStatusFilter,
} from './types';

export const ATLAS_STAGE_WIDTH = 1000;
export const ATLAS_STAGE_HEIGHT = 500;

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

export function extractLocationPins(books: Book[]): FlattenedLocationPin[] {
  const list: FlattenedLocationPin[] = [];
  for (const b of books) {
    if (
      b.geoMetadata &&
      !b.geoMetadata.isNonEarth &&
      Array.isArray(b.geoMetadata.locations)
    ) {
      for (const loc of b.geoMetadata.locations) {
        if (
          loc.coordinates?.lat !== undefined &&
          loc.coordinates?.lng !== undefined
        ) {
          list.push({
            book: b,
            name: loc.name,
            adminLevel: loc.adminLevel ?? 'city',
            rationale: loc.rationale ?? '',
            lat: loc.coordinates.lat,
            lng: loc.coordinates.lng,
          });
        }
      }
    }
  }
  return list;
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
      const bookStatus = pin.book.readingStatus || 'unread';
      if (bookStatus !== statusFilter) {
        return false;
      }
    }

    const matchesSearch =
      !normalizedQuery ||
      pin.name.toLowerCase().includes(normalizedQuery) ||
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
): MapCluster[] {
  const threshold =
    zoom <= 2 ? 26 : zoom <= 4 ? 14 : zoom <= 6 ? 6 : zoom <= 8 ? 2 : 0.5;

  if (zoom >= 10) {
    return filteredPins.map((p, i) => ({
      id: `pin-${i}-${p.name}`,
      center: {lat: p.lat, lng: p.lng},
      pins: [p],
    }));
  }

  const clusters: MapCluster[] = [];

  for (const pin of filteredPins) {
    let added = false;
    for (const clust of clusters) {
      const dLat = Math.abs(clust.center.lat - pin.lat);
      const dLng = Math.abs(clust.center.lng - pin.lng);

      if (dLat < threshold && dLng < threshold) {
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
        id: `cluster-${clusters.length}-${pin.name}`,
        center: {lat: pin.lat, lng: pin.lng},
        pins: [pin],
      });
    }
  }
  return clusters;
}

/**
 * Produces an editorial, human-readable title for any pin or multi-pin cluster
 * (e.g., "London, UK" or "Tokyo, Japan & 2 nearby") — never "Geographical Cluster".
 */
export function formatClusterTitle(cluster: MapCluster): string {
  if (cluster.pins.length === 0) {
    return 'Mapped Setting';
  }
  const counts = new Map<string, {displayName: string; count: number}>();
  for (const pin of cluster.pins) {
    const key = pin.name.trim().toLowerCase();
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, {displayName: pin.name.trim(), count: 1});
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
 * Aggregates top literary settings ranked by unique book count for the Atlas Insights panel.
 */
export function computeTopLiteraryCapitals(
  pins: FlattenedLocationPin[],
  limit = 6,
): LiteraryCapitalSummary[] {
  const byPlace = new Map<
    string,
    {
      name: string;
      bookIds: Set<string>;
      pins: FlattenedLocationPin[];
      latSum: number;
      lngSum: number;
    }
  >();

  for (const pin of pins) {
    const key = pin.name.trim().toLowerCase();
    let entry = byPlace.get(key);
    if (!entry) {
      entry = {
        name: pin.name.trim(),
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

function classifyMacroRegion(lat: number, lng: number): string {
  if (lng < -30) {
    return lat >= 12 ? 'North America' : 'South America';
  }
  if (lng >= -30 && lng <= 52) {
    return lat >= 35 ? 'Europe' : 'Africa';
  }
  if (lng > 110 && lat < -10) {
    return 'Oceania';
  }
  return 'Asia';
}

/**
 * Computes unique-book geographic distribution across world macro-regions.
 */
export function computeRegionalCoverage(
  pins: FlattenedLocationPin[],
): RegionalCoverageEntry[] {
  const regionBooks = new Map<string, Set<string>>();

  for (const pin of pins) {
    const region = classifyMacroRegion(pin.lat, pin.lng);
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
