import {describe, it, expect} from 'vitest';
import {CANONICAL_TIMELINE_ERAS} from '../../constants/temporalCatalog';
import {type Book} from '../../types';
import {classifyEpochFromYearAndLabel} from './eraArtCatalog';
import {buildAdaptiveValleyClusters} from './timelineMath';
import {computeZoomOutVisualScales} from './useValleyCamera';
import {
  buildValleyGeometry,
  computeValleyLod,
  sampleSplineAtProgress,
  sampleValleyHeight,
  type ValleyCoveAnchor,
} from './valleyGeometryBuilder';
import {
  createMat4,
  mat4Invert,
  mat4LookAt,
  mat4Multiply,
  mat4Ortho,
  mat4Perspective,
  projectWorldToScreen,
  rayIntersectsOrientedQuad,
  unprojectScreenRay,
} from './webgl2Math';

function inferTestMacroRegion(lat: number, lng: number) {
  if (lng < -30) {
    return lat >= 12
      ? ('North America' as const)
      : ('Latin America & Caribbean' as const);
  }
  if (lng >= 26 && lng <= 65 && lat >= 12 && lat <= 41) {
    return 'Middle East & North Africa' as const;
  }
  if (lng >= -25 && lng <= 45 && lat >= 35) {
    return 'Europe' as const;
  }
  if (lng >= 65 && lng <= 98 && lat >= 5 && lat <= 36) {
    return 'South & Central Asia' as const;
  }
  if (lng > 95) {
    return 'East & Southeast Asia' as const;
  }
  if (lat >= 12) {
    return 'Middle East & North Africa' as const;
  }
  return 'Sub-Saharan Africa' as const;
}

function makeHistoricalBook(
  id: string,
  title: string,
  startYear: number,
  endYear?: number,
  eraName?: string,
  coords?: {lat: number; lng: number; name: string},
): Book {
  return {
    id,
    title,
    author: 'Author',
    addedAt: 1000,
    temporalMetadata: {
      isNonHistorical: false,
      startYear,
      endYear: endYear ?? startYear,
      eraName,
    },
    ...(coords
      ? {
          geoMetadata: {
            isNonEarth: false,
            countries: [
              {
                countryCode: 'XX',
                name: coords.name,
                macroRegion: inferTestMacroRegion(coords.lat, coords.lng),
                coordinates: {lat: coords.lat, lng: coords.lng},
                sublocations: [
                  {
                    name: coords.name,
                    adminLevel: 'city',
                    coordinates: {lat: coords.lat, lng: coords.lng},
                  },
                ],
              },
            ],
          },
        }
      : {}),
  };
}

describe('valleyGeometryBuilder vertical 2.5D Sculpted Paper Valley math', () => {
  it('handles empty, single-era, and multi-era collections without NaN or Infinity', () => {
    const empty = buildValleyGeometry([]);
    expect(empty.samples).toHaveLength(0);
    expect(empty.eraNodes).toHaveLength(0);
    expect(empty.bankArtSlots).toHaveLength(0);
    expect(empty.bookSlots).toHaveLength(0);
    expect(empty.landscapeProps).toHaveLength(0);
    expect(empty.spanBridges).toHaveLength(0);

    const singleCluster = buildAdaptiveValleyClusters(
      [makeHistoricalBook('b1', 'Meditations', 161, 180, 'Roman Empire')],
      'all',
    );
    const single = buildValleyGeometry(singleCluster, 'setting', 42);
    expect(single.samples.length).toBeGreaterThan(20);
    expect(single.eraNodes).toHaveLength(1);
    expect(single.bankArtSlots).toHaveLength(1);
    expect(single.bankArtSlots[0].imageUrl).toMatch(
      /^\/timeline-eras\/antiquity-europe-v[1-8]\.webp$/,
    );
    expect(single.bookSlots).toHaveLength(1);
    expect(single.landscapeProps.length).toBeGreaterThan(0);
    expect(Number.isFinite(single.totalArcLength)).toBe(true);
    expect(single.totalArcLength).toBeGreaterThan(10);
  });

  it('matches era x historical region artwork, assigns distinct morphing biomes, and avoids consecutive duplicate variants', () => {
    const books: Book[] = [
      makeHistoricalBook('b1', 'Iliad', -750, -730, 'Homeric Antiquity', {
        lat: 39.95,
        lng: 26.24,
        name: 'Troy, Aegean',
      }),
      makeHistoricalBook('b2', 'Tale of Genji', 1008, 1020, 'Heian Japan', {
        lat: 35.01,
        lng: 135.76,
        name: 'Kyoto, Japan',
      }),
      makeHistoricalBook('b3', 'Cairo Trilogy', 1919, 1944, 'Interwar Egypt', {
        lat: 30.04,
        lng: 31.23,
        name: 'Cairo, Egypt',
      }),
      makeHistoricalBook(
        'b4',
        'Midnights Children',
        1947,
        1975,
        'Postwar India',
        {lat: 19.07, lng: 72.87, name: 'Mumbai, India'},
      ),
      makeHistoricalBook(
        'b5',
        'The Overstory',
        2018,
        2024,
        'Contemporary Era',
        {lat: 47.6, lng: -122.33, name: 'Seattle, USA'},
      ),
    ];

    const clusters = buildAdaptiveValleyClusters(books, 'all');
    const valley = buildValleyGeometry(clusters, 'setting', 17);

    expect(valley.eraNodes.length).toBe(clusters.length);
    expect(valley.bankArtSlots.length).toBe(clusters.length);

    const kyotoNode = valley.eraNodes.find(n =>
      n.cluster.books.some(b => b.id === 'b2'),
    );
    expect(kyotoNode?.region).toBe('east_asia');
    expect(kyotoNode?.biomeId).toBe('karst_mist');
    expect(kyotoNode?.bankArt.imageUrl).toMatch(
      /^\/timeline-eras\/medieval-east_asia-v[1-3]\.webp$/,
    );

    const mumbaiNode = valley.eraNodes.find(n =>
      n.cluster.books.some(b => b.id === 'b4'),
    );
    expect(mumbaiNode?.region).toBe('south_asia');
    expect(mumbaiNode?.bankArt.imageUrl).toMatch(
      /^\/timeline-eras\/mid_twentieth-south_asia-v[1-2]\.webp$/,
    );

    const contemporaryNode = valley.eraNodes.find(n =>
      n.cluster.books.some(b => b.id === 'b5'),
    );
    expect(contemporaryNode?.region).toBe('americas');
    expect(contemporaryNode?.biomeId).toBe('verdant_delta');

    for (let i = 0; i < valley.eraNodes.length; i++) {
      const node = valley.eraNodes[i];
      expect(node.artSide).toBe(-node.bankSide);
      if (i > 0) {
        expect(node.z).toBeGreaterThan(valley.eraNodes[i - 1].z);
        expect(node.s).toBeGreaterThan(valley.eraNodes[i - 1].s);
        expect(node.bankArt.artKey).not.toBe(
          valley.eraNodes[i - 1].bankArt.artKey,
        );
      }
    }
  });

  it('carves riverbed below zero and raises sculpted West and East paper canyon walls flanking the vertical channel', () => {
    const clusters = buildAdaptiveValleyClusters(
      [
        makeHistoricalBook('b1', 'Republic', -380, -370, 'Classical Greece'),
        makeHistoricalBook('b2', 'Wolf Hall', 1529, 1535, 'Renaissance'),
        makeHistoricalBook('b3', '1984', 1949, 1950, 'Postwar Era'),
      ],
      'all',
    );
    const valley = buildValleyGeometry(clusters, 'setting', 5);
    const midSample = sampleSplineAtProgress(valley.samples, 0.5);
    const coves: ValleyCoveAnchor[] = [
      ...valley.eraNodes.map(n => ({
        x: n.x,
        z: n.z,
        radius: 5.4 + n.prominence * 1.4,
      })),
      ...valley.bankArtSlots.map(a => ({x: a.x, z: a.z, radius: 5.8})),
    ];

    const riverbed = sampleValleyHeight(
      midSample.x,
      midSample.z,
      valley.samples,
      coves,
    );
    const westRidge = sampleValleyHeight(
      midSample.x - 16,
      midSample.z,
      valley.samples,
      coves,
    );
    const eastRidge = sampleValleyHeight(
      midSample.x + 16,
      midSample.z,
      valley.samples,
      coves,
    );

    expect(riverbed.height).toBeLessThan(0);
    expect(westRidge.height).toBeGreaterThan(0.8);
    expect(eastRidge.height).toBeGreaterThan(0.8);
  });

  it('computes continuous 4-tier semantic LOD weights from Grand Panorama zoom-out to Close Inspection', () => {
    const panorama = computeValleyLod(0.38);
    expect(panorama.tier).toBe(0);
    expect(panorama.tierLabel).toBe('Grand Panorama');
    expect(panorama.coverLift).toBe(0);

    const vista = computeValleyLod(0.95);
    expect(vista.tier).toBe(1);
    expect(vista.tierLabel).toBe('Valley Vista');
    expect(vista.eraLabelOpacity).toBe(1);
    expect(vista.coverLift).toBe(0);

    const riverbank = computeValleyLod(1.75);
    expect(riverbank.tier).toBe(2);
    expect(riverbank.tierLabel).toBe('Riverbank');
    expect(riverbank.coverLift).toBeGreaterThan(0.5);
    expect(riverbank.coverOpacity).toBe(1);

    const close = computeValleyLod(2.9);
    expect(close.tier).toBe(3);
    expect(close.tierLabel).toBe('Close Inspection');
    expect(close.coverLift).toBe(1);
    expect(close.detailLabelOpacity).toBe(1);
  });

  it('strictly respects BCE chronology in epoch art classification, curates 5-book exhibition crescents, and projects/picks in raw WebGL2 math', () => {
    expect(classifyEpochFromYearAndLabel(-1750, 'Victorian & Gilded Age')).toBe(
      'antiquity',
    );
    expect(
      classifyEpochFromYearAndLabel(-7500, 'Hellenistic & Warring States Era'),
    ).toBe('antiquity');

    const denseBooks: Book[] = Array.from({length: 19}, (_, idx) =>
      makeHistoricalBook(
        `bronze-${idx}`,
        `Ancient Chronicle ${idx + 1}`,
        -2000 + idx * 10,
        -1500,
        'Victorian & Gilded Age',
        {lat: 32.54, lng: 44.42, name: 'Babylon, Iraq'},
      ),
    );

    const clusters = buildAdaptiveValleyClusters(denseBooks, 'all', 'setting');
    const valley = buildValleyGeometry(clusters, 'setting', 9);
    expect(valley.eraNodes).toHaveLength(1);
    expect(valley.eraNodes[0].cluster.label).toBe(
      'Bronze Age & Ancient Near East',
    );
    expect(valley.eraNodes[0].epoch).toBe('antiquity');
    expect(valley.eraNodes[0].bankArt.imageUrl).toMatch(
      /^\/timeline-eras\/antiquity-mena-v[1-4]\.webp$/,
    );
    expect(valley.eraNodes[0].bookSlots).toHaveLength(5);
    expect(valley.eraNodes[0].hiddenBookCount).toBe(14);
    expect(valley.landscapeProps.length).toBeGreaterThanOrEqual(20);

    // Verify chronological variant filtering prevents 1960s Space Age artwork on 1920s Jazz Age eras
    const gatsbyClusters = buildAdaptiveValleyClusters(
      [
        makeHistoricalBook(
          'gatsby-1922',
          'The Great Gatsby',
          1922,
          1922,
          'Jazz Age',
          {lat: 40.78, lng: -73.68, name: 'Long Island, New York'},
        ),
      ],
      'all',
      'setting',
    );
    for (const seed of [1, 7, 19, 42, 99]) {
      const gatsbyValley = buildValleyGeometry(gatsbyClusters, 'setting', seed);
      expect(gatsbyValley.eraNodes[0].bankArt.artKey).toBe(
        'mid_twentieth-americas-v1',
      );
    }

    // Verify orthographic zero-parallax projection & exact 2D book picking roundtrip
    const orthoProj = mat4Ortho(createMat4(), -16, 16, -10, 10, 1, 140);
    const orthoView = mat4LookAt(createMat4(), 0, 60, 0, 0, 0, 0, 0, 0, -1);
    const orthoVp = mat4Multiply(createMat4(), orthoProj, orthoView);
    const invOrthoVp = createMat4();
    expect(mat4Invert(invOrthoVp, orthoVp)).toBe(true);

    const orthoPt = projectWorldToScreen(4, 0.55, -2, orthoVp, 1280, 800);
    expect(orthoPt.visible).toBe(true);
    const orthoRay = unprojectScreenRay(
      orthoPt.screenX,
      orthoPt.screenY,
      1280,
      800,
      invOrthoVp,
    );
    const orthoHit = rayIntersectsOrientedQuad(
      orthoRay,
      {x: 4, y: 0.55, z: -2},
      {x: 1, y: 0, z: 0},
      {x: 0, y: 0, z: -1},
      0.72,
      1.08,
    );
    expect(orthoHit).not.toBeNull();
    expect(orthoHit).toBeGreaterThan(0);

    // Verify legacy perspective roundtrip remains mathematically sound
    const proj = mat4Perspective(
      createMat4(),
      (37 * Math.PI) / 180,
      16 / 9,
      0.4,
      300,
    );
    const view = mat4LookAt(createMat4(), 0, 12, 18, 0, 0, 0);
    const vp = mat4Multiply(createMat4(), proj, view);
    const invVp = createMat4();
    expect(mat4Invert(invVp, vp)).toBe(true);

    const projected = projectWorldToScreen(0, 1, 0, vp, 1280, 720);
    expect(projected.visible).toBe(true);
    const ray = unprojectScreenRay(
      projected.screenX,
      projected.screenY,
      1280,
      720,
      invVp,
    );
    const hitT = rayIntersectsOrientedQuad(
      ray,
      {x: 0, y: 1, z: 0},
      {x: 1, y: 0, z: 0},
      {x: 0, y: 1, z: 0},
      0.8,
      1.2,
    );
    expect(hitT).not.toBeNull();
    expect(hitT).toBeGreaterThan(0);
  });

  it('assigns globally unique, era-accurate artwork across all 36 canonical eras even in a 100% Europe-focused library', () => {
    const books: Book[] = CANONICAL_TIMELINE_ERAS.map((era, idx) => {
      const midYear = era.isOpenStart
        ? -14000
        : era.isOpenEnd
          ? 2042
          : Math.round((era.startYear + era.endYear) * 0.5);
      return makeHistoricalBook(
        `full-${era.id}-${idx}`,
        `Chronicle of ${era.label}`,
        midYear,
        midYear,
        era.label,
        {lat: 51.5, lng: -0.12, name: 'London, England'},
      );
    });

    const clusters = buildAdaptiveValleyClusters(books, 'all', 'setting');
    expect(clusters).toHaveLength(CANONICAL_TIMELINE_ERAS.length);

    for (const seed of [1, 13, 42, 77]) {
      const valley = buildValleyGeometry(clusters, 'setting', seed);
      const artKeys = valley.eraNodes.map(n => n.bankArt.artKey);
      expect(new Set(artKeys).size).toBe(CANONICAL_TIMELINE_ERAS.length);

      const wwiNode = valley.eraNodes.find(
        n => n.cluster.label === 'World War I & Revolution',
      );
      const wwiiNode = valley.eraNodes.find(
        n => n.cluster.label === 'World War II',
      );
      expect(wwiNode?.bankArt.artKey).toBe('mid_twentieth-europe-v4');
      expect(wwiiNode?.bankArt.artKey).toBe('mid_twentieth-europe-v1');
      expect(wwiNode?.bankArt.artKey).not.toBe(wwiiNode?.bankArt.artKey);
    }

    // Neolithic Near East picks Göbekli Tepe rather than Petra
    const neoClusters = buildAdaptiveValleyClusters(
      [
        makeHistoricalBook(
          'neo-levant',
          'After the Ice',
          -8500,
          -7500,
          'Neolithic & Early Settlements',
          {lat: 37.22, lng: 38.92, name: 'Gobekli Tepe, Levant'},
        ),
      ],
      'all',
      'setting',
    );
    const neoValley = buildValleyGeometry(neoClusters, 'setting', 7);
    expect(neoValley.eraNodes[0].bankArt.artKey).toBe('antiquity-mena-v4');

    // Subtle inverse-zoom compensation enlarges covers and art gently as user zooms out below 1.0
    const atDefault = computeZoomOutVisualScales(1.0);
    expect(atDefault.bookScale).toBe(1);
    expect(atDefault.artScale).toBe(1);
    const zoomedIn = computeZoomOutVisualScales(2.2);
    expect(zoomedIn.bookScale).toBe(1);
    expect(zoomedIn.artScale).toBe(1);
    const midOut = computeZoomOutVisualScales(0.55);
    const maxOut = computeZoomOutVisualScales(0.22);
    expect(midOut.bookScale).toBeGreaterThan(1.1);
    expect(midOut.artScale).toBeGreaterThan(midOut.bookScale);
    expect(maxOut.bookScale).toBeGreaterThan(midOut.bookScale);
    expect(maxOut.bookScale).toBeLessThanOrEqual(1.48);
    expect(maxOut.artScale).toBeLessThanOrEqual(1.65);
  });
});
