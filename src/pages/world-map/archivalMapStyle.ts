import type {
  ExpressionSpecification,
  HeatmapLayerSpecification,
  StyleSpecification,
} from 'maplibre-gl';

export const OPENFREEMAP_PLANET_TILEJSON =
  'https://tiles.openfreemap.org/planet';

export const OPENFREEMAP_GLYPHS_URL =
  'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

export const HEATMAP_SOURCE_ID = 'bookish-heatmap-pins';
export const HEATMAP_LAYER_ID = 'bookish-heatmap-layer';

interface ArchivalMapPalette {
  land: string;
  residential: string;
  park: string;
  wood: string;
  ice: string;
  water: string;
  waterOutline: string;
  waterway: string;
  building: string;
  buildingOutline: string;
  aeroway: string;
  roadMinor: string;
  roadMajorCasing: string;
  roadMajorInner: string;
  roadMotorwayCasing: string;
  roadMotorwayInner: string;
  rail: string;
  boundaryCountry: string;
  boundaryState: string;
  waterLabel: string;
  waterLabelHalo: string;
  countryLabel: string;
  stateLabel: string;
  cityLabel: string;
  townLabel: string;
  streetLabel: string;
  landLabelHalo: string;
}

const LIGHT_PALETTE: ArchivalMapPalette = {
  land: '#f6f2ea',
  residential: '#f0eadf',
  park: '#e8ece1',
  wood: '#e2e7da',
  ice: '#faf8f4',
  water: '#dbe6e3',
  waterOutline: '#c1d1cd',
  waterway: '#c4d5d1',
  building: '#ebe4d8',
  buildingOutline: '#ddd5c6',
  aeroway: '#e5ded2',
  roadMinor: '#e7e0d4',
  roadMajorCasing: '#d9d0c1',
  roadMajorInner: '#fdfbf7',
  roadMotorwayCasing: '#ccc1af',
  roadMotorwayInner: '#f4eee3',
  rail: '#ccc2b2',
  boundaryCountry: '#bfb4a2',
  boundaryState: '#d6cdbe',
  waterLabel: '#556e6a',
  waterLabelHalo: '#dbe6e3',
  countryLabel: '#575049',
  stateLabel: '#857c71',
  cityLabel: '#1c1917',
  townLabel: '#5d564e',
  streetLabel: '#78716c',
  landLabelHalo: '#f6f2ea',
};

const DARK_PALETTE: ArchivalMapPalette = {
  land: '#1c1916',
  residential: '#211d19',
  park: '#1b221d',
  wood: '#181f1a',
  ice: '#25221f',
  water: '#10181a',
  waterOutline: '#1f2e30',
  waterway: '#1d2d30',
  building: '#26221e',
  buildingOutline: '#312b26',
  aeroway: '#28231f',
  roadMinor: '#28231e',
  roadMajorCasing: '#151210',
  roadMajorInner: '#342e28',
  roadMotorwayCasing: '#13100e',
  roadMotorwayInner: '#433b33',
  rail: '#3b342c',
  boundaryCountry: '#4c443b',
  boundaryState: '#36302a',
  waterLabel: '#607d79',
  waterLabelHalo: '#10181a',
  countryLabel: '#a39a90',
  stateLabel: '#7d756b',
  cityLabel: '#f0ece3',
  townLabel: '#b5ada2',
  streetLabel: '#8f877d',
  landLabelHalo: '#1c1916',
};

const LATIN_NAME_FIELD: ExpressionSpecification = [
  'coalesce',
  ['get', 'name:en'],
  ['get', 'name:latin'],
  ['get', 'name'],
];

/**
 * Builds a complete MapLibre GL style specification tailored to book(ish)'s
 * Warm Archival Studio light and dark palettes over OpenFreeMap OpenMapTiles
 * vector tiles. Omits retail/commercial POI clutter so literary settings stand out
 * clearly from world overview down to city streets and neighborhoods.
 */
export function buildArchivalMapStyle(isDark: boolean): StyleSpecification {
  const p = isDark ? DARK_PALETTE : LIGHT_PALETTE;

  return {
    version: 8,
    name: isDark ? 'Bookish Archival Obsidian' : 'Bookish Archival Parchment',
    glyphs: OPENFREEMAP_GLYPHS_URL,
    sources: {
      openmaptiles: {
        type: 'vector',
        url: OPENFREEMAP_PLANET_TILEJSON,
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: {
          'background-color': p.land,
        },
      },
      {
        id: 'landuse-residential',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landuse',
        minzoom: 9,
        maxzoom: 16,
        filter: [
          'all',
          [
            'match',
            ['geometry-type'],
            ['Polygon', 'MultiPolygon'],
            true,
            false,
          ],
          ['==', ['get', 'class'], 'residential'],
        ],
        paint: {
          'fill-color': p.residential,
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0, 12, 0.7],
        },
      },
      {
        id: 'park',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'park',
        minzoom: 5,
        filter: [
          'match',
          ['geometry-type'],
          ['Polygon', 'MultiPolygon'],
          true,
          false,
        ],
        paint: {
          'fill-color': p.park,
          'fill-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            5,
            0.35,
            11,
            0.85,
          ],
        },
      },
      {
        id: 'landcover-wood',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        minzoom: 8,
        filter: [
          'all',
          [
            'match',
            ['geometry-type'],
            ['Polygon', 'MultiPolygon'],
            true,
            false,
          ],
          ['==', ['get', 'class'], 'wood'],
        ],
        paint: {
          'fill-color': p.wood,
          'fill-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            8,
            0.25,
            12,
            0.65,
          ],
        },
      },
      {
        id: 'landcover-ice',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        maxzoom: 8,
        filter: [
          'all',
          [
            'match',
            ['geometry-type'],
            ['Polygon', 'MultiPolygon'],
            true,
            false,
          ],
          ['match', ['get', 'subclass'], ['ice_shelf', 'glacier'], true, false],
        ],
        paint: {
          'fill-color': p.ice,
          'fill-opacity': 0.55,
        },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        filter: [
          'all',
          [
            'match',
            ['geometry-type'],
            ['Polygon', 'MultiPolygon'],
            true,
            false,
          ],
          ['!=', ['get', 'brunnel'], 'tunnel'],
        ],
        paint: {
          'fill-color': p.water,
          'fill-outline-color': p.waterOutline,
        },
      },
      {
        id: 'waterway',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'waterway',
        minzoom: 5,
        filter: [
          'match',
          ['geometry-type'],
          ['LineString', 'MultiLineString'],
          true,
          false,
        ],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': p.waterway,
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            5,
            0.4,
            10,
            1.1,
            14,
            2.6,
          ],
        },
      },
      {
        id: 'aeroway-area',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'aeroway',
        minzoom: 11,
        filter: [
          'all',
          [
            'match',
            ['geometry-type'],
            ['Polygon', 'MultiPolygon'],
            true,
            false,
          ],
          ['match', ['get', 'class'], ['runway', 'taxiway'], true, false],
        ],
        paint: {
          'fill-color': p.aeroway,
          'fill-opacity': 0.75,
        },
      },
      {
        id: 'building',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'building',
        minzoom: 12.5,
        paint: {
          'fill-color': p.building,
          'fill-outline-color': p.buildingOutline,
          'fill-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            12.5,
            0,
            14,
            0.78,
          ],
        },
      },
      {
        id: 'road-minor',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: [
          'all',
          [
            'match',
            ['geometry-type'],
            ['LineString', 'MultiLineString'],
            true,
            false,
          ],
          [
            'match',
            ['get', 'class'],
            ['minor', 'service', 'track'],
            true,
            false,
          ],
        ],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': p.roadMinor,
          'line-width': [
            'interpolate',
            ['exponential', 1.5],
            ['zoom'],
            11,
            0.45,
            14,
            2.2,
            16,
            4.5,
          ],
          'line-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            11,
            0,
            12.5,
            0.9,
          ],
        },
      },
      {
        id: 'rail',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 10.5,
        filter: [
          'all',
          [
            'match',
            ['geometry-type'],
            ['LineString', 'MultiLineString'],
            true,
            false,
          ],
          ['==', ['get', 'class'], 'rail'],
          ['!', ['has', 'service']],
        ],
        paint: {
          'line-color': p.rail,
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10.5,
            0.5,
            14,
            1.1,
          ],
          'line-dasharray': [3, 3],
          'line-opacity': 0.75,
        },
      },
      {
        id: 'road-major-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 8,
        filter: [
          'all',
          [
            'match',
            ['geometry-type'],
            ['LineString', 'MultiLineString'],
            true,
            false,
          ],
          [
            'match',
            ['get', 'class'],
            ['primary', 'secondary', 'tertiary', 'trunk'],
            true,
            false,
          ],
        ],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': p.roadMajorCasing,
          'line-width': [
            'interpolate',
            ['exponential', 1.4],
            ['zoom'],
            8,
            0.7,
            12,
            2.8,
            15,
            7,
          ],
          'line-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            8,
            0.35,
            11,
            0.9,
          ],
        },
      },
      {
        id: 'road-major-inner',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 10,
        filter: [
          'all',
          [
            'match',
            ['geometry-type'],
            ['LineString', 'MultiLineString'],
            true,
            false,
          ],
          [
            'match',
            ['get', 'class'],
            ['primary', 'secondary', 'tertiary', 'trunk'],
            true,
            false,
          ],
        ],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': p.roadMajorInner,
          'line-width': [
            'interpolate',
            ['exponential', 1.4],
            ['zoom'],
            10,
            0.9,
            12,
            1.8,
            15,
            5.2,
          ],
        },
      },
      {
        id: 'road-motorway-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 6,
        filter: [
          'all',
          [
            'match',
            ['geometry-type'],
            ['LineString', 'MultiLineString'],
            true,
            false,
          ],
          ['==', ['get', 'class'], 'motorway'],
        ],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': p.roadMotorwayCasing,
          'line-width': [
            'interpolate',
            ['exponential', 1.4],
            ['zoom'],
            6,
            0.7,
            10,
            2.2,
            14,
            6.2,
          ],
          'line-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            6,
            0.35,
            9,
            0.9,
          ],
        },
      },
      {
        id: 'road-motorway-inner',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 7,
        filter: [
          'all',
          [
            'match',
            ['geometry-type'],
            ['LineString', 'MultiLineString'],
            true,
            false,
          ],
          ['==', ['get', 'class'], 'motorway'],
        ],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': p.roadMotorwayInner,
          'line-width': [
            'interpolate',
            ['exponential', 1.4],
            ['zoom'],
            7,
            0.5,
            10,
            1.4,
            14,
            4.6,
          ],
        },
      },
      {
        id: 'boundary-state',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'boundary',
        minzoom: 3.5,
        filter: [
          'all',
          ['==', ['typeof', ['get', 'admin_level']], 'number'],
          ['>=', ['get', 'admin_level'], 3],
          ['<=', ['get', 'admin_level'], 6],
          ['!=', ['get', 'maritime'], 1],
          ['!=', ['get', 'disputed'], 1],
          ['!', ['has', 'claimed_by']],
        ],
        paint: {
          'line-color': p.boundaryState,
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.5, 9, 1.0],
          'line-dasharray': [4, 2.5],
          'line-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            3.5,
            0.35,
            6,
            0.85,
          ],
        },
      },
      {
        id: 'boundary-country',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'boundary',
        filter: [
          'all',
          ['==', ['get', 'admin_level'], 2],
          ['!=', ['get', 'maritime'], 1],
          ['!=', ['get', 'disputed'], 1],
          ['!', ['has', 'claimed_by']],
        ],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': p.boundaryCountry,
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            1,
            0.65,
            5,
            1.15,
            10,
            1.7,
          ],
        },
      },
      {
        id: 'boundary-disputed',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'boundary',
        filter: [
          'all',
          ['!=', ['get', 'maritime'], 1],
          ['==', ['get', 'disputed'], 1],
        ],
        paint: {
          'line-color': p.boundaryCountry,
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.6, 6, 1.1],
          'line-dasharray': [2.5, 2.5],
        },
      },
      {
        id: 'water-name-point',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'water_name',
        filter: [
          'match',
          ['geometry-type'],
          ['Point', 'MultiPoint'],
          true,
          false,
        ],
        layout: {
          'text-field': LATIN_NAME_FIELD,
          'text-font': ['Noto Sans Italic'],
          'text-letter-spacing': 0.16,
          'text-max-width': 7,
          'text-size': ['interpolate', ['linear'], ['zoom'], 1, 9.5, 6, 13],
        },
        paint: {
          'text-color': p.waterLabel,
          'text-halo-color': p.waterLabelHalo,
          'text-halo-width': 1.2,
          'text-opacity': 0.85,
        },
      },
      {
        id: 'waterway-label',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'waterway',
        minzoom: 11,
        filter: [
          'match',
          ['geometry-type'],
          ['LineString', 'MultiLineString'],
          true,
          false,
        ],
        layout: {
          'symbol-placement': 'line',
          'text-field': LATIN_NAME_FIELD,
          'text-font': ['Noto Sans Italic'],
          'text-letter-spacing': 0.08,
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 9.5, 15, 11.5],
        },
        paint: {
          'text-color': p.waterLabel,
          'text-halo-color': p.waterLabelHalo,
          'text-halo-width': 1.2,
        },
      },
      {
        id: 'road-name-major',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'transportation_name',
        minzoom: 12.2,
        filter: [
          'match',
          ['get', 'class'],
          ['primary', 'secondary', 'tertiary', 'trunk'],
          true,
          false,
        ],
        layout: {
          'symbol-placement': 'line',
          'text-field': LATIN_NAME_FIELD,
          'text-font': ['Noto Sans Regular'],
          'text-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            12.2,
            9.5,
            15,
            11.5,
          ],
        },
        paint: {
          'text-color': p.streetLabel,
          'text-halo-color': p.landLabelHalo,
          'text-halo-width': 1.4,
        },
      },
      {
        id: 'road-name-minor',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'transportation_name',
        minzoom: 14.5,
        filter: ['match', ['get', 'class'], ['minor', 'service'], true, false],
        layout: {
          'symbol-placement': 'line',
          'text-field': LATIN_NAME_FIELD,
          'text-font': ['Noto Sans Regular'],
          'text-size': 10,
        },
        paint: {
          'text-color': p.streetLabel,
          'text-halo-color': p.landLabelHalo,
          'text-halo-width': 1.3,
        },
      },
      {
        id: 'label-neighborhood',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        minzoom: 10.5,
        filter: [
          'match',
          ['get', 'class'],
          ['suburb', 'quarter', 'neighbourhood'],
          true,
          false,
        ],
        layout: {
          'text-field': LATIN_NAME_FIELD,
          'text-font': ['Noto Sans Regular'],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.08,
          'text-max-width': 8,
          'text-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10.5,
            9.5,
            14,
            11.5,
          ],
        },
        paint: {
          'text-color': p.townLabel,
          'text-halo-color': p.landLabelHalo,
          'text-halo-width': 1.4,
          'text-opacity': 0.85,
        },
      },
      {
        id: 'label-town',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        minzoom: 7,
        filter: ['match', ['get', 'class'], ['town', 'village'], true, false],
        layout: {
          'text-field': LATIN_NAME_FIELD,
          'text-font': ['Noto Sans Regular'],
          'text-max-width': 8,
          'text-size': ['interpolate', ['linear'], ['zoom'], 7, 9.5, 12, 12.5],
        },
        paint: {
          'text-color': p.townLabel,
          'text-halo-color': p.landLabelHalo,
          'text-halo-width': 1.4,
        },
      },
      {
        id: 'label-state',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        minzoom: 4.2,
        maxzoom: 8.5,
        filter: ['==', ['get', 'class'], 'state'],
        layout: {
          'text-field': LATIN_NAME_FIELD,
          'text-font': ['Noto Sans Regular'],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.1,
          'text-max-width': 7,
          'text-size': ['interpolate', ['linear'], ['zoom'], 4.2, 8.5, 7, 11],
        },
        paint: {
          'text-color': p.stateLabel,
          'text-halo-color': p.landLabelHalo,
          'text-halo-width': 1.3,
          'text-opacity': 0.85,
        },
      },
      {
        id: 'label-city',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        minzoom: 3.5,
        filter: [
          'all',
          ['==', ['get', 'class'], 'city'],
          ['!=', ['get', 'capital'], 2],
        ],
        layout: {
          'text-field': LATIN_NAME_FIELD,
          'text-font': ['Noto Sans Regular'],
          'text-max-width': 8,
          'text-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            3.5,
            10,
            7,
            12,
            12,
            15,
          ],
        },
        paint: {
          'text-color': p.cityLabel,
          'text-halo-color': p.landLabelHalo,
          'text-halo-width': 1.5,
        },
      },
      {
        id: 'label-city-capital',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        minzoom: 3,
        filter: [
          'all',
          ['==', ['get', 'class'], 'city'],
          ['==', ['get', 'capital'], 2],
        ],
        layout: {
          'text-field': LATIN_NAME_FIELD,
          'text-font': ['Noto Sans Bold'],
          'text-max-width': 8,
          'text-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            3,
            10.5,
            7,
            13,
            12,
            16,
          ],
        },
        paint: {
          'text-color': p.cityLabel,
          'text-halo-color': p.landLabelHalo,
          'text-halo-width': 1.6,
        },
      },
      {
        id: 'label-country-major',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        maxzoom: 8,
        filter: [
          'all',
          ['==', ['get', 'class'], 'country'],
          ['<=', ['get', 'rank'], 2],
        ],
        layout: {
          'text-field': LATIN_NAME_FIELD,
          'text-font': ['Noto Sans Bold'],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.14,
          'text-max-width': 7,
          'text-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            0.5,
            8.5,
            3,
            11.5,
            7,
            14.5,
          ],
        },
        paint: {
          'text-color': p.countryLabel,
          'text-halo-color': p.landLabelHalo,
          'text-halo-width': 1.5,
          'text-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            0.5,
            0.78,
            6.5,
            0.9,
            8,
            0.25,
          ],
        },
      },
      {
        id: 'label-country-minor',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        minzoom: 2.5,
        maxzoom: 8.5,
        filter: [
          'all',
          ['==', ['get', 'class'], 'country'],
          ['>=', ['get', 'rank'], 3],
        ],
        layout: {
          'text-field': LATIN_NAME_FIELD,
          'text-font': ['Noto Sans Regular'],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.11,
          'text-max-width': 7,
          'text-size': ['interpolate', ['linear'], ['zoom'], 2.5, 8.5, 6, 11.5],
        },
        paint: {
          'text-color': p.countryLabel,
          'text-halo-color': p.landLabelHalo,
          'text-halo-width': 1.4,
          'text-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            6.5,
            0.85,
            8.5,
            0.2,
          ],
        },
      },
    ],
  };
}

/**
 * Returns the archival heatmap color ramp matching book(ish)'s mineral hydrography,
 * warm ochre, and curatorial terracotta palette for light or dark theme.
 */
export function buildArchivalHeatmapPaint(
  isDark: boolean,
): NonNullable<HeatmapLayerSpecification['paint']> {
  return {
    'heatmap-weight': 1,
    'heatmap-intensity': [
      'interpolate',
      ['linear'],
      ['zoom'],
      1,
      0.9,
      6,
      1.6,
      12,
      2.2,
    ],
    'heatmap-radius': [
      'interpolate',
      ['linear'],
      ['zoom'],
      1,
      26,
      5,
      36,
      10,
      46,
      14,
      56,
    ],
    'heatmap-opacity': 0.82,
    'heatmap-color': isDark
      ? [
          'interpolate',
          ['linear'],
          ['heatmap-density'],
          0,
          'rgba(16, 24, 26, 0)',
          0.2,
          'rgba(45, 212, 191, 0.35)',
          0.45,
          'rgba(245, 158, 11, 0.58)',
          0.72,
          'rgba(251, 146, 60, 0.8)',
          1,
          'rgba(254, 215, 170, 0.94)',
        ]
      : [
          'interpolate',
          ['linear'],
          ['heatmap-density'],
          0,
          'rgba(246, 242, 234, 0)',
          0.2,
          'rgba(17, 94, 89, 0.28)',
          0.45,
          'rgba(180, 83, 9, 0.48)',
          0.72,
          'rgba(194, 65, 12, 0.7)',
          1,
          'rgba(154, 52, 18, 0.9)',
        ],
  };
}

/**
 * Maps a continuous Mercator zoom level (`0.5..16`) into a concise, editorial
 * geographic scale label for the floating HUD readout.
 */
export function formatMapScaleLabel(zoom: number): string {
  if (zoom < 2.4) {
    return 'World · Countries';
  }
  if (zoom < 4.2) {
    return 'Continent · Countries';
  }
  if (zoom < 7.2) {
    return 'Region · Places';
  }
  if (zoom < 10.2) {
    return 'Metro · Cities';
  }
  if (zoom < 13.2) {
    return 'City';
  }
  return 'District';
}
