import {describe, it, expect} from 'vitest';
import {
  buildArchivalHeatmapPaint,
  buildArchivalMapStyle,
  formatMapScaleLabel,
} from './archivalMapStyle';
import {
  extractCountryPins,
  extractDetailPins,
  extractLocationPins,
  filterLocationPins,
  extractGenresList,
  computeMercatorClusters,
  computeScaleClusters,
  computeTopCountries,
  computeTopLiteraryCapitals,
  computeRegionalCoverage,
  computeWorldFitZoom,
  DETAIL_ZOOM_THRESHOLD,
  formatClusterTitle,
  formatPinDisplayName,
  resolveFocusZoomForPins,
  resolveSemanticLevelForZoom,
} from './worldMapMath';
import {type Book, type GeoCountrySetting} from '../../types';

function makeGeoBook(
  id: string,
  title: string,
  author: string,
  primaryGenre: string,
  subgenres: string[],
  isNonEarth: boolean,
  countries: GeoCountrySetting[],
): Book {
  return {
    id,
    title,
    author,
    primaryGenre,
    subgenres,
    addedAt: 1000,
    geoMetadata: {
      isNonEarth,
      countries,
    },
  };
}

describe('worldMapMath hierarchical spatial engine', () => {
  const sampleBooks: Book[] = [
    makeGeoBook(
      'b1',
      'Norwegian Wood',
      'Haruki Murakami',
      'Literary Fiction',
      ['Coming of Age'],
      false,
      [
        {
          countryCode: 'JP',
          name: 'Japan',
          macroRegion: 'East & Southeast Asia',
          coordinates: {lat: 36.2048, lng: 138.2529},
          rationale: 'Set across Tokyo and Kyoto.',
          sublocations: [
            {
              name: 'Tokyo',
              adminLevel: 'city',
              rationale: 'University years',
              coordinates: {lat: 35.6762, lng: 139.6503},
            },
            {
              name: 'Kyoto',
              adminLevel: 'city',
              rationale: 'Sanatorium setting',
              coordinates: {lat: 35.0116, lng: 135.7681},
            },
          ],
        },
      ],
    ),
    makeGeoBook(
      'b2',
      'Dune',
      'Frank Herbert',
      'Science Fiction',
      ['Space Opera'],
      true,
      [],
    ),
    makeGeoBook(
      'b3',
      'The Dubliners',
      'James Joyce',
      'Literary Fiction',
      ['Short Stories'],
      false,
      [
        {
          countryCode: 'IE',
          name: 'Ireland',
          macroRegion: 'Europe',
          coordinates: {lat: 53.4129, lng: -8.2439},
          rationale: 'Set in Dublin.',
          sublocations: [
            {
              name: 'Dublin',
              adminLevel: 'city',
              rationale: 'City stories',
              coordinates: {lat: 53.3498, lng: -6.2603},
            },
          ],
        },
      ],
    ),
    makeGeoBook(
      'b4',
      'India After Gandhi',
      'Ramachandra Guha',
      'History',
      ['Modern History'],
      false,
      [
        {
          countryCode: 'IN',
          name: 'India',
          macroRegion: 'South & Central Asia',
          coordinates: {lat: 22.3511, lng: 78.6677},
          rationale: 'Nationwide modern Indian history.',
          sublocations: [],
        },
      ],
    ),
  ];

  it('extracts deduplicated Country pins at world zoom and City/Nationwide pins at detail zoom', () => {
    const countryPins = extractCountryPins(sampleBooks);
    expect(countryPins).toHaveLength(3);
    expect(countryPins.map(p => p.countryCode)).toEqual(['JP', 'IE', 'IN']);
    // Norwegian Wood has 2 cities in Japan but counts once at country level
    const japanPin = countryPins.find(p => p.countryCode === 'JP')!;
    expect(japanPin.sublocationNames).toEqual(['Tokyo', 'Kyoto']);
    expect(japanPin.isNationwide).toBe(false);

    const indiaCountryPin = countryPins.find(p => p.countryCode === 'IN')!;
    expect(indiaCountryPin.sublocationNames).toEqual([]);
    expect(indiaCountryPin.isNationwide).toBe(true);

    // Detail pins expand Japan -> Tokyo + Kyoto while keeping India nationwide visible!
    const detailPins = extractDetailPins(sampleBooks);
    expect(detailPins).toHaveLength(4);
    expect(detailPins.map(p => p.name)).toEqual([
      'Tokyo',
      'Kyoto',
      'Dublin',
      'India',
    ]);
    expect(detailPins[3].isNationwide).toBe(true);
    expect(extractLocationPins(sampleBooks)).toEqual(detailPins);
  });

  it('switches semantic level cleanly at DETAIL_ZOOM_THRESHOLD', () => {
    expect(resolveSemanticLevelForZoom(1.0)).toBe('country');
    expect(resolveSemanticLevelForZoom(DETAIL_ZOOM_THRESHOLD - 0.1)).toBe(
      'country',
    );
    expect(resolveSemanticLevelForZoom(DETAIL_ZOOM_THRESHOLD)).toBe('detail');
    expect(resolveSemanticLevelForZoom(11.2)).toBe('detail');
  });

  it('filters pins by sublocation, country, macroRegion, title, author, and genre across both layers', () => {
    const countryPins = extractCountryPins(sampleBooks);
    const detailPins = extractDetailPins(sampleBooks);

    // Searching "kyoto" matches BOTH Country View (Japan) and Detail View (Kyoto)
    expect(filterLocationPins(countryPins, 'kyoto', 'all')).toHaveLength(1);
    expect(filterLocationPins(countryPins, 'kyoto', 'all')[0].countryCode).toBe(
      'JP',
    );
    expect(filterLocationPins(detailPins, 'kyoto', 'all')).toHaveLength(1);
    expect(filterLocationPins(detailPins, 'murakami', 'all')).toHaveLength(2);
    expect(filterLocationPins(detailPins, 'dubliners', 'all')).toHaveLength(1);
    expect(
      filterLocationPins(countryPins, 'south & central asia', 'all'),
    ).toHaveLength(1);
    expect(filterLocationPins(detailPins, '', 'Coming of Age')).toHaveLength(2);
    expect(filterLocationPins(detailPins, '', 'Short Stories')).toHaveLength(1);
    expect(filterLocationPins(detailPins, '', 'Cyberpunk')).toHaveLength(0);
  });

  it('extracts sorted unique genres and subgenres from pins', () => {
    const pins = extractCountryPins(sampleBooks);
    expect(extractGenresList(pins)).toEqual([
      'Coming of Age',
      'History',
      'Literary Fiction',
      'Modern History',
      'Short Stories',
    ]);
  });

  it('computes deterministic macro-region coverage, top countries, and top cities/regions', () => {
    const countryPins = extractCountryPins(sampleBooks);
    const detailPins = extractDetailPins(sampleBooks);

    const topCountries = computeTopCountries(countryPins, 5);
    expect(topCountries).toHaveLength(3);
    expect(topCountries.map(c => c.name)).toEqual([
      'India',
      'Ireland',
      'Japan',
    ]);

    // Top Literary Capitals prefers specific cities over nationwide country entries
    const capitals = computeTopLiteraryCapitals(detailPins, 5);
    expect(capitals).toHaveLength(3);
    expect(capitals.map(c => c.name)).toEqual([
      'Dublin, Ireland',
      'Kyoto, Japan',
      'Tokyo, Japan',
    ]);

    // Regional coverage comes deterministically from macroRegion
    const regions = computeRegionalCoverage(countryPins);
    expect(regions.map(r => r.region)).toEqual(
      expect.arrayContaining([
        'East & Southeast Asia',
        'Europe',
        'South & Central Asia',
      ]),
    );
  });

  it('clusters nearby detail pins at low zoom and unclusters cleanly at high zoom', () => {
    const pins = extractDetailPins(sampleBooks.slice(0, 3));

    const lowZoomClusters = computeScaleClusters(pins, 2, 'detail');
    expect(lowZoomClusters).toHaveLength(2);
    const japanCluster = lowZoomClusters.find(c => c.pins.length === 2)!;
    expect(japanCluster).toBeDefined();
    expect(japanCluster.center.lat).toBeCloseTo((35.6762 + 35.0116) / 2, 4);
    expect(japanCluster.center.lng).toBeCloseTo((139.6503 + 135.7681) / 2, 4);

    const midHighClusters = computeScaleClusters(pins, 8, 'detail');
    expect(midHighClusters).toHaveLength(3);

    const maxZoomClusters = computeScaleClusters(pins, 10, 'detail');
    expect(maxZoomClusters).toHaveLength(3);
    expect(maxZoomClusters[0].id).toContain('pin-0-');

    expect(formatClusterTitle(japanCluster)).toContain('& 1 nearby');
    expect(formatClusterTitle(japanCluster)).not.toContain(
      'Geographical Cluster',
    );
  });

  it('clusters pins smoothly across Mercator world-to-city zoom while keeping colocated city books grouped', () => {
    const londonBook1 = makeGeoBook(
      'lon-1',
      'Mrs Dalloway',
      'Virginia Woolf',
      'Literary Fiction',
      [],
      false,
      [
        {
          countryCode: 'GB',
          name: 'United Kingdom',
          macroRegion: 'Europe',
          coordinates: {lat: 54.2361, lng: -2.5479},
          sublocations: [
            {
              name: 'London',
              adminLevel: 'city',
              rationale: 'Westminster walk',
              coordinates: {lat: 51.5072, lng: -0.1276},
            },
          ],
        },
      ],
    );
    const londonBook2 = makeGeoBook(
      'lon-2',
      'Neverwhere',
      'Neil Gaiman',
      'Fantasy',
      [],
      false,
      [
        {
          countryCode: 'GB',
          name: 'United Kingdom',
          macroRegion: 'Europe',
          coordinates: {lat: 54.2361, lng: -2.5479},
          sublocations: [
            {
              name: 'London',
              adminLevel: 'city',
              rationale: 'London Below',
              coordinates: {lat: 51.5072, lng: -0.1276},
            },
          ],
        },
      ],
    );
    const parisBook = makeGeoBook(
      'par-1',
      'A Moveable Feast',
      'Ernest Hemingway',
      'Memoir',
      [],
      false,
      [
        {
          countryCode: 'FR',
          name: 'France',
          macroRegion: 'Europe',
          coordinates: {lat: 46.6034, lng: 1.8883},
          sublocations: [
            {
              name: 'Paris',
              adminLevel: 'city',
              rationale: 'Left Bank cafés',
              coordinates: {lat: 48.8566, lng: 2.3522},
            },
          ],
        },
      ],
    );
    const countryPins = extractCountryPins([
      londonBook1,
      londonBook2,
      parisBook,
    ]);
    const detailPins = extractDetailPins([londonBook1, londonBook2, parisBook]);

    // At continental country view (z=3.0), UK and France are distinct country markers
    const continentalClusters = computeMercatorClusters(
      countryPins,
      3.0,
      'country',
    );
    expect(continentalClusters).toHaveLength(2);
    const ukCluster = continentalClusters.find(c => c.pins.length === 2)!;
    expect(formatClusterTitle(ukCluster)).toBe('United Kingdom');
    // Zooming into a country pin crosses DETAIL_ZOOM_THRESHOLD so cities bloom
    expect(resolveFocusZoomForPins(ukCluster.pins)).toBeGreaterThanOrEqual(
      DETAIL_ZOOM_THRESHOLD,
    );

    // At city view (z=11), London and Paris split cleanly while both London books remain grouped
    const cityClusters = computeMercatorClusters(detailPins, 11, 'detail');
    expect(cityClusters).toHaveLength(2);
    const londonCluster = cityClusters.find(c => c.pins.length === 2)!;
    expect(londonCluster).toBeDefined();
    expect(formatClusterTitle(londonCluster)).toBe('London, United Kingdom');
    expect(formatPinDisplayName(detailPins[0])).toBe('London, United Kingdom');

    expect(computeWorldFitZoom(1000)).toBeGreaterThan(0.8);
    expect(computeWorldFitZoom(360)).toBeGreaterThanOrEqual(0.25);
    expect(resolveFocusZoomForPins(detailPins)).toBeGreaterThanOrEqual(11);
  });

  it('generates distinct Light and Dark Warm Archival Studio MapLibre styles with semantic scale labels', () => {
    const lightStyle = buildArchivalMapStyle(false);
    const darkStyle = buildArchivalMapStyle(true);

    expect(lightStyle.version).toBe(8);
    expect(lightStyle.sources).toHaveProperty('openmaptiles');
    expect(lightStyle.layers.some(l => l.id === 'building')).toBe(true);
    expect(lightStyle.layers.some(l => l.id === 'road-minor')).toBe(true);
    expect(lightStyle.layers.some(l => l.id === 'label-neighborhood')).toBe(
      true,
    );

    const lightBg = lightStyle.layers.find(l => l.id === 'background');
    const darkBg = darkStyle.layers.find(l => l.id === 'background');
    expect(lightBg).not.toEqual(darkBg);

    expect(buildArchivalHeatmapPaint(false)).not.toEqual(
      buildArchivalHeatmapPaint(true),
    );
    expect(formatMapScaleLabel(1.2)).toBe('World · Countries');
    expect(formatMapScaleLabel(3.2)).toBe('Continent · Countries');
    expect(formatMapScaleLabel(5.5)).toBe('Region · Places');
    expect(formatMapScaleLabel(11.5)).toBe('City');
    expect(formatMapScaleLabel(14.2)).toBe('District');
  });
});
